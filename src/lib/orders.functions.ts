import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { withDbTimeout } from "@/lib/db-timeout";
import { hasCheckoutPriceSnapshotChanges } from "@/lib/checkout-price-snapshot";
import { findUnsafeCustomerRequirement, isSafeCustomerRequirements, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import { generateOrderReference, normalizeOrderReference } from "@/lib/order-reference";
import { assertOrderDetailsConfirmed } from "@/lib/order-confirmation";
import { assertRequiredOrderDetails } from "@/lib/order-required-details";
import { AUD_CHECKOUT_CLOSED_MESSAGE, CHECKOUT_GENERIC_ERROR, MIXED_CURRENCY_MESSAGE } from "@/lib/checkout-error";
import { isExpectedPlaceOrderError } from "@/lib/unexpected-errors";
import { isUnpaidOrderExpired, UNPAID_ORDER_EXPIRY_HOURS } from "@/lib/checkout-region";
import {
  defaultJourneyForCurrency,
  formatGiftRecipientFallbackNote,
  inferOrderMarketJourney,
  isJourneyCurrencyCompatible,
  isMissingJourneyColumnError,
  JOURNEY_CURRENCY_MISMATCH_MESSAGE,
  MARKET_JOURNEYS,
  validateGiftRecipient,
} from "@/lib/market-journeys";
import { canCheckoutInCurrency } from "@/lib/payments";
import { evaluateOrderLookupRateLimit, isOrderPlacementLimited, resolveClientIp } from "@/lib/order-lookup-rate-limit";
import { buildOrderItemFieldsSnapshot, hasReservedOrderItemField } from "@/lib/pre-fulfilment";
import { customerContactFields, hasCustomerContact } from "@/lib/customer-contact-schema";
import { customerText, MAX_BEARER_TOKEN_LENGTH, parsePublicInput } from "@/lib/customer-text";
import {
  checkPaymentProofFile,
  hasBoundedOrderLineFields,
  isPlausibleOrderNumber,
  orderReferenceInput,
  MAX_ORDER_LINE_FIELDS,
} from "@/lib/order-input-validation";
import {
  buildPaymentProofAssociation,
  hasOrderAccessToken,
  hasOrderContactAccess,
  isAuthenticatedOrderOwner,
  normaliseContact,
  sha256Hex as sha256,
} from "@/lib/order-access";

export { normaliseContact };

const lineSchema = z.object({
  sku: customerText(80).pipe(z.string().min(1)),
  quantity: z.number().int().min(1).max(10),
  fields: z.record(z.string().max(80), customerText(200)).default({}),
  // Snapshot names are compared verbatim with catalogue names, so they are only trimmed and bounded, never cleaned.
  expectedProductName: z.string().trim().min(1).max(120).optional(),
  expectedVariantName: z.string().trim().min(1).max(120).optional(),
  // Compared with catalogue prices (admin cap 100000000 minor units); larger values can never match.
  expectedPriceMinor: z.number().int().positive().max(100000000).optional(),
}).refine(
  (line) => !findUnsafeCustomerRequirement(Object.keys(line.fields)),
  { message: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE },
).refine(
  (line) => hasBoundedOrderLineFields(line.fields),
  { message: `Add at most ${MAX_ORDER_LINE_FIELDS} details per item.` },
).refine(
  (line) => !hasReservedOrderItemField(line.fields),
  { message: "Reserved order metadata cannot be supplied as a customer detail" },
).refine((line) => {
  const snapshotValues = [line.expectedProductName, line.expectedVariantName, line.expectedPriceMinor];
  const supplied = snapshotValues.filter((value) => value !== undefined).length;
  return supplied === 0 || supplied === snapshotValues.length;
}, { message: "Checkout price snapshot must be complete." });

const orderSchema = customerContactFields
  .extend({
    note: customerText(500, { multiline: true }).optional(),
    marketJourney: z.enum(MARKET_JOURNEYS).optional(),
    recipientName: customerText(80).optional(),
    recipientContact: customerText(120).optional(),
    giftNote: customerText(240, { multiline: true }).optional(),
    bearer: z.string().max(MAX_BEARER_TOKEN_LENGTH).optional(),
    detailsConfirmed: z.boolean().optional().default(false),
    lines: z.array(lineSchema).min(1).max(20),
  })
  .refine(hasCustomerContact, "Add a mobile number or an email");

type OrderItemSummarySource = {
  product_name: string;
  variant_name: string;
  quantity: number;
  unit_price_minor: number;
  line_total_minor: number;
  products?: unknown;
};

function summariseOrderItem(item: OrderItemSummarySource) {
  const product = item.products as { categories?: { slug?: string } | null } | null;
  const isGiftCard = product?.categories?.slug === "gift-cards";
  return {
    name: item.product_name,
    variantName: item.variant_name,
    isGiftCard,
    quantity: item.quantity,
    unitPriceMinor: item.unit_price_minor,
    totalMinor: item.line_total_minor,
  };
}

export const placeOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => parsePublicInput(() => orderSchema.parse(data)))
  .handler(async ({ data }) => {
    try {
      return await saveOrder(data);
    } catch (caught) {
      // Customer-facing outcomes (stock, currency, throttle, detail checks, the confirmation prompt) keep
      // their known messages. Anything else, such as missing server configuration or a database or network
      // failure, becomes a safe structured result so raw exception text never reaches the browser.
      if (isExpectedPlaceOrderError(caught)) throw caught;
      console.error("[orders] order placement unavailable");
      return { status: "unavailable" as const, message: CHECKOUT_GENERIC_ERROR };
    }
  });

async function saveOrder(data: z.infer<typeof orderSchema>) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    {
      // Best-effort per-IP throttle against order spam; fails open so checkout never blocks on it.
      const { getRequestHeader } = await import("@tanstack/react-start/server");
      const placeHash = await sha256(`place:${resolveClientIp((name) => getRequestHeader(name))}`);
      // Best-effort read: if it times out, the throttle fails open like any other read error.
      const { count, error: countError } = await withDbTimeout((signal) => supabaseAdmin
        .from("order_lookup_attempts")
        .select("id", { count: "exact", head: true })
        .eq("ip_hash", placeHash)
        .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString())
        .abortSignal(signal)).catch(() => ({ count: null, error: { message: "timeout" } }));
      if (isOrderPlacementLimited(count, countError)) {
        throw new Error("Too many orders from this connection. Please wait 10 minutes and try again.");
      }
      await supabaseAdmin.from("order_lookup_attempts").insert({ ip_hash: placeHash });
    }
    let resolvedUserId: string | null = null;
    if (data.bearer) {
      // auth.getUser does not accept an abort signal; the race still bounds the wait.
      // A failed or slow check leaves the order as a guest order, as before.
      const resolved = await withDbTimeout(() => supabaseAdmin.auth.getUser(data.bearer)).catch(() => null);
      resolvedUserId = resolved?.data.user?.id ?? null;
    }
    const skus = data.lines.map((l) => l.sku);
    const { data: variants, error } = await withDbTimeout((signal) => supabaseAdmin
      .from("product_variants")
      .select("id, sku, name, price_minor, currency, status, product_id, products(id, name, image_url, currency, is_published, status, region, requirements, categories(slug))")
      .in("sku", skus)
      .abortSignal(signal));
    if (error) throw new Error("Could not load products");

    const resolvedLines = data.lines.map((line) => {
      const v = variants?.find((x) => x.sku === line.sku);
      const p = v?.products as {
        id: string;
        name: string;
        image_url: string | null;
        currency: string;
        is_published: boolean;
        status: string;
        region: string;
        requirements: unknown;
        categories: { slug: string } | null;
      } | null | undefined;
      const ok = v && p?.is_published && ["available", "low_stock"].includes(v.status) && ["available", "low_stock"].includes(p.status) && Number.isSafeInteger(v.price_minor) && v.price_minor > 0;
      if (!ok || !v || !p) throw new Error(`An item in your cart is no longer available (${line.sku}).`);
      if (v.currency !== p.currency || (v.currency !== "NPR" && v.currency !== "AUD")) throw new Error("This item's price currency is not supported by checkout.");
      const requirements = p.requirements;
      if (!isSafeCustomerRequirements(requirements)) throw new Error(UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE);
      assertRequiredOrderDetails(requirements, line.fields);
      return {
        currency: v.currency,
        orderItem: {
          product_id: p.id,
          variant_id: v.id,
          sku: v.sku,
          product_name: p.name,
          variant_name: v.name,
          quantity: line.quantity,
          unit_price_minor: v.price_minor,
          line_total_minor: v.price_minor * line.quantity,
          fields: buildOrderItemFieldsSnapshot(line.fields, p.region, p.requirements),
        },
        checkoutLine: {
          sku: v.sku,
          productName: p.name,
          variantName: v.name,
          priceMinor: v.price_minor,
          quantity: line.quantity,
          image: p.image_url,
          categorySlug: p.categories?.slug,
        },
      };
    });
    const orderCurrencies = new Set(resolvedLines.map((line) => line.currency));
    if (orderCurrencies.size > 1) throw new Error(MIXED_CURRENCY_MESSAGE);
    const orderCurrency = resolvedLines[0]?.currency ?? "NPR";
    // AUD orders open only once an AUD payment method (PayID) is configured; NPR is unchanged.
    if (!canCheckoutInCurrency(orderCurrency)) throw new Error(AUD_CHECKOUT_CLOSED_MESSAGE);
    const marketJourney = data.marketJourney ?? defaultJourneyForCurrency(orderCurrency);
    if (!isJourneyCurrencyCompatible(marketJourney, orderCurrency)) {
      throw new Error(JOURNEY_CURRENCY_MISMATCH_MESSAGE);
    }
    const giftValidation = validateGiftRecipient(marketJourney, {
      recipientName: data.recipientName,
      recipientContact: data.recipientContact,
      giftNote: data.giftNote,
    });
    if (!giftValidation.ok) {
      throw new Error(giftValidation.error);
    }
    const giftRecipient = giftValidation.normalized;
    const items = resolvedLines.map((line) => line.orderItem);
    const checkoutLines = resolvedLines.map((line) => line.checkoutLine);
    const subtotal = items.reduce((s, i) => s + i.line_total_minor, 0);

    if (hasCheckoutPriceSnapshotChanges(data.lines, checkoutLines)) {
      return { status: "cart_changed" as const, totalMinor: subtotal, lines: checkoutLines };
    }
    // Resolve the category from the selected SKU; never trust a client-supplied category.
    assertOrderDetailsConfirmed(
      resolvedLines.map((line) => line.checkoutLine.categorySlug),
      data.detailsConfirmed,
    );
    const email = data.email || null;
    const contactKey = normaliseContact(data.phone || data.email || "");
    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const accessToken = [...tokenBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    const accessTokenHash = await sha256(accessToken);
    let orderNumber = "";
    let order: { id: string } | null = null;
    for (let attempt = 0; attempt < 5 && !order; attempt += 1) {
      orderNumber = generateOrderReference();
      const verificationHash = await sha256(orderNumber + contactKey);
      const baseInsert = {
        order_number: orderNumber,
        status: "pending_payment" as const,
        currency: orderCurrency,
        access_token_hash: accessTokenHash,
        guest_email: email,
        guest_phone: data.phone || null,
        user_id: resolvedUserId,
        verification_hash: verificationHash,
        subtotal_minor: subtotal,
        total_minor: subtotal,
        customer_details: { name: data.name, phone: data.phone || null, email, note: data.note ?? "" },
      };
      const { data: row, error: orderError } = await supabaseAdmin
        .from("orders")
        .insert({
          ...baseInsert,
          market_journey: marketJourney,
          recipient_name: giftRecipient.recipientName,
          recipient_contact: giftRecipient.recipientContact,
          gift_note: giftRecipient.giftNote,
        })
        .select("id")
        .single();
      if (row) {
        order = row;
      } else if (orderError && isMissingJourneyColumnError(orderError)) {
        const fallbackNote = marketJourney === "au_to_np_gift"
          ? formatGiftRecipientFallbackNote(data.note ?? "", giftRecipient)
          : (data.note ?? "");
        const { data: fallbackRow, error: fallbackError } = await supabaseAdmin
          .from("orders")
          .insert({
            ...baseInsert,
            customer_details: { name: data.name, phone: data.phone || null, email, note: fallbackNote },
          })
          .select("id")
          .single();
        if (fallbackRow) order = fallbackRow;
        else if (fallbackError?.code !== "23505") throw new Error("Could not save order");
      } else if (orderError?.code !== "23505") {
        throw new Error("Could not save order");
      }
    }
    if (!order) throw new Error("Could not save order");
    await supabaseAdmin.from("order_status_events").insert({ order_id: order.id, status: "pending_payment", note: "Order placed" });
    const { error: itemsError } = await supabaseAdmin
      .from("order_items")
      .insert(items.map((i) => ({ ...i, order_id: order.id })));
    if (itemsError) {
      // Remove the half-saved order so admins never see a paid-looking order without lines.
      await supabaseAdmin.from("orders").delete().eq("id", order.id).eq("status", "pending_payment");
      throw new Error("Could not save order lines");
    }
    return {
      status: "created" as const,
      orderNumber,
      accessToken,
      totalMinor: subtotal,
      currency: orderCurrency,
      marketJourney,
      recipientName: giftRecipient.recipientName,
      recipientContact: giftRecipient.recipientContact,
      giftNote: giftRecipient.giftNote,
      lines: checkoutLines,
    };
  }

export const lookupOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parsePublicInput(() => z.object({
      orderNumber: orderReferenceInput,
      contact: customerText(120).pipe(z.string().min(3)),
      bearer: z.string().max(MAX_BEARER_TOKEN_LENGTH).optional(),
    }).parse(data)),
  )
  .handler(async ({ data }) => {
    try {
      return await findOrderForLookup(data);
    } catch {
      // Missing server configuration or a database/network failure returns a safe status instead of raw error text.
      console.error("[orders] order lookup unavailable");
      return { status: "unavailable" as const, message: ORDER_LOOKUP_UNAVAILABLE_MESSAGE };
    }
  });

/** Safe customer-facing message when order tracking cannot reach its data right now. */
export const ORDER_LOOKUP_UNAVAILABLE_MESSAGE =
  "We could not check your order right now. Please try again shortly or contact us through the support page.";

async function findOrderForLookup(data: { orderNumber: string; contact: string; bearer?: string | undefined }) {
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const ip = resolveClientIp((name) => getRequestHeader(name));
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ipHash = await sha256(`lookup:${ip.trim()}`);
    const now = Date.now();
    await supabaseAdmin.from("order_lookup_attempts").delete().lt("created_at", new Date(now - 86400000).toISOString());
    // Read-only queries are bounded so a hung database returns the safe "unavailable" status quickly.
    const { count, error: countError } = await withDbTimeout((signal) => supabaseAdmin
      .from("order_lookup_attempts")
      .select("id", { count: "exact", head: true })
      .eq("ip_hash", ipHash)
      .gte("created_at", new Date(now - 10 * 60 * 1000).toISOString())
      .abortSignal(signal));
    const rateLimit = evaluateOrderLookupRateLimit(count, countError);
    if (rateLimit === "limited") {
      return { status: "rate_limited" as const, message: "Too many attempts. Please wait a few minutes and try again." };
    }
    if (rateLimit === "unavailable") {
      return { status: "rate_limited" as const, message: "Order tracking is temporarily unavailable. Please try again shortly." };
    }
    const { error: attemptError } = await supabaseAdmin.from("order_lookup_attempts").insert({ ip_hash: ipHash });
    if (evaluateOrderLookupRateLimit(count, null, attemptError) !== "allowed") {
      return { status: "rate_limited" as const, message: "Order tracking is temporarily unavailable. Please try again shortly." };
    }

    const orderNumber = normalizeOrderReference(data.orderNumber);
    if (!isPlausibleOrderNumber(orderNumber)) return { status: "not_found" as const };
    const baseLookupSelect = "id, user_id, status, currency, created_at, total_minor, verification_hash, guest_email, order_items(product_name, variant_name, quantity, unit_price_minor, line_total_minor, products(categories(slug))), order_status_events(status, created_at)";
    const lookupResult = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select(`market_journey, recipient_name, ${baseLookupSelect}`)
      .eq("order_number", orderNumber)
      .abortSignal(signal)
      .maybeSingle());
    let order: (Omit<NonNullable<typeof lookupResult.data>, "market_journey" | "recipient_name"> & { market_journey?: string | null; recipient_name?: string | null }) | null = lookupResult.data;
    let orderError = lookupResult.error;
    if (orderError && isMissingJourneyColumnError(orderError)) {
      // Before the market journey migration, track without journey and gift recipient details.
      const fallback = await withDbTimeout((signal) => supabaseAdmin
        .from("orders")
        .select(baseLookupSelect)
        .eq("order_number", orderNumber)
        .abortSignal(signal)
        .maybeSingle());
      order = fallback.data;
      orderError = fallback.error;
    }
    // A failed query is not "not found": tell the customer tracking is unavailable instead of denying the order.
    if (orderError) throw new Error("order lookup query failed");
    if (!order) return { status: "not_found" as const };

    let allowed = false;
    if (order.user_id && data.bearer) {
      // auth.getUser does not accept an abort signal; the race still bounds the wait.
      const { data: user } = await withDbTimeout(() => supabaseAdmin.auth.getUser(data.bearer));
      allowed = isAuthenticatedOrderOwner(order, user.user?.id);
    } else if (!order.user_id) {
      allowed = await hasOrderContactAccess(order, orderNumber, data.contact);
    }
    if (!allowed) return { status: "not_found" as const };
    return {
      status: "found" as const,
      order: {
        orderNumber,
        status: order.status,
        currency: order.currency,
        marketJourney: inferOrderMarketJourney(order),
        // Only the recipient name is returned for gift orders; the recipient contact and gift note stay private to the order page.
        recipientName: inferOrderMarketJourney(order) === "au_to_np_gift" ? (order.recipient_name ?? null) : null,
        createdAt: order.created_at,
        totalMinor: order.total_minor,
        items: (order.order_items ?? []).map((i) => summariseOrderItem(i)),
        events: (order.order_status_events ?? []).map((e) => ({ status: e.status, at: e.created_at })),
      },
    };
  }

const safeOrderListErrors = createMiddleware({ type: "function" }).server(async ({ next }) => {
  try {
    return await next();
  } catch (caught) {
    if (caught instanceof Response) throw caught;
    console.error("[orders] order list unavailable");
    throw new Error("We could not load your orders.");
  }
});

export const listMyOrders = createServerFn({ method: "GET" })
  .middleware([safeOrderListErrors, requireSupabaseAuth])
  .handler(async ({ context }) => {
    const baseListSelect = "id, order_number, status, currency, total_minor, created_at, order_items(product_name, variant_name, quantity, unit_price_minor, line_total_minor, products(categories(slug)))";
    // One bounded read: if the market journey columns are not there yet, the same callback retries without them.
    const { data, error } = await withDbTimeout(async (signal) => {
      const listResult = await context.supabase
        .from("orders")
        .select(`market_journey, recipient_name, ${baseListSelect}`)
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .abortSignal(signal);
      if (listResult.error && isMissingJourneyColumnError(listResult.error)) {
        const fallback = await context.supabase
          .from("orders")
          .select(baseListSelect)
          .eq("user_id", context.userId)
          .order("created_at", { ascending: false })
          .abortSignal(signal);
        return { data: fallback.data as typeof listResult.data, error: fallback.error };
      }
      return listResult;
    });
    if (error) throw new Error("We could not load your orders.");
    const orders = data ?? [];
    // Ownership stays enforced by RLS on the customer client above. Signed-in customers cannot read
    // order_status_events directly (its only read policy is admin-only), so the timeline is loaded with
    // the server admin client, strictly limited to the order ids that customer read returned.
    const ownedOrderIds = orders.map((o) => o.id).filter((id): id is string => typeof id === "string" && id.length > 0);
    const eventsByOrder = new Map<string, { status: string; created_at: string }[]>();
    if (ownedOrderIds.length > 0) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const eventsResult = await withDbTimeout((signal) => supabaseAdmin
          .from("order_status_events")
          .select("order_id, status, created_at")
          .in("order_id", ownedOrderIds)
          .order("created_at", { ascending: true })
          .abortSignal(signal));
        if (!eventsResult.error) {
          for (const event of eventsResult.data ?? []) {
            if (!ownedOrderIds.includes(event.order_id)) continue;
            const list = eventsByOrder.get(event.order_id) ?? [];
            list.push({ status: event.status, created_at: event.created_at });
            eventsByOrder.set(event.order_id, list);
          }
        }
      } catch {
        // A failed timeline read must not fail the order list; the timeline falls back to no step times.
        eventsByOrder.clear();
      }
    }
    return orders.map((o) => {
      const marketJourney = inferOrderMarketJourney(o);
      return {
      id: o.id,
      orderNumber: o.order_number,
      status: o.status as string,
      currency: o.currency,
      marketJourney,
      // Only the recipient name is returned, and only for gift orders.
      recipientName: marketJourney === "au_to_np_gift" ? (o.recipient_name ?? null) : null,
      totalMinor: o.total_minor,
      createdAt: o.created_at,
      items: (o.order_items ?? []).map((i) => summariseOrderItem(i)),
      events: (eventsByOrder.get(o.id) ?? []).map((e) => ({ status: e.status, at: e.created_at })),
      };
    });
  });

export const getOrderForViewer = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parsePublicInput(() => z
      .object({
        orderNumber: orderReferenceInput,
        accessToken: customerText(128).optional(),
        contact: customerText(120).optional(),
        bearer: z.string().max(MAX_BEARER_TOKEN_LENGTH).optional(),
      })
      .parse(data)),
  )
  .handler(async ({ data }) => {
    const orderNumber = normalizeOrderReference(data.orderNumber);
    if (!isPlausibleOrderNumber(orderNumber)) return { status: "locked" as const };
    try {
      return await loadOrderForViewer(data, orderNumber);
    } catch {
      // Missing server configuration or a database/network failure must never surface raw error text
      // (such as environment variable names) to the browser; the order page shows its support fallback.
      console.error("[orders] order view unavailable");
      return { status: "unavailable" as const };
    }
  });

async function loadOrderForViewer(
  data: { accessToken?: string | undefined; contact?: string | undefined; bearer?: string | undefined },
  orderNumber: string,
) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const baseViewerSelect = "id, user_id, status, currency, created_at, total_minor, verification_hash, access_token_hash, guest_email, order_items(product_name, variant_name, quantity, unit_price_minor, line_total_minor, products(categories(slug))), order_status_events(status, created_at)";
    const viewerResult = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select(`market_journey, recipient_name, recipient_contact, gift_note, ${baseViewerSelect}`)
      .eq("order_number", orderNumber)
      .abortSignal(signal)
      .maybeSingle());
    let order: {
      id: string;
      user_id: string | null;
      status: string;
      currency: string;
      created_at: string;
      total_minor: number;
      verification_hash: string;
      access_token_hash: string | null;
      guest_email: string | null;
      market_journey?: string | null;
      recipient_name?: string | null;
      recipient_contact?: string | null;
      gift_note?: string | null;
      order_items?: OrderItemSummarySource[] | null;
      order_status_events?: { status: string; created_at: string }[] | null;
    } | null = viewerResult.data;
    if (viewerResult.error && isMissingJourneyColumnError(viewerResult.error)) {
      const fallback = await withDbTimeout((signal) => supabaseAdmin
        .from("orders")
        .select(baseViewerSelect)
        .eq("order_number", orderNumber)
        .abortSignal(signal)
        .maybeSingle());
      order = fallback.data;
      if (fallback.error) throw new Error("order view query failed");
    } else if (viewerResult.error) {
      // A failed query is not a locked order: surface the support fallback instead of the unlock form.
      throw new Error("order view query failed");
    }
    let allowed = order ? await hasOrderAccessToken(order, data.accessToken) : false;
    if (order && !allowed && data.bearer && order.user_id) {
      const { data: u } = await withDbTimeout(() => supabaseAdmin.auth.getUser(data.bearer));
      allowed = isAuthenticatedOrderOwner(order, u.user?.id);
    }
    if (!allowed && data.contact) {
      const { getRequestHeader } = await import("@tanstack/react-start/server");
      const ip = resolveClientIp((name) => getRequestHeader(name));
      const ipHash = await sha256(`lookup:${ip.trim()}`);
      const { count, error: countError } = await withDbTimeout((signal) => supabaseAdmin
        .from("order_lookup_attempts")
        .select("id", { count: "exact", head: true })
        .eq("ip_hash", ipHash)
        .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString())
        .abortSignal(signal));
      if (evaluateOrderLookupRateLimit(count, countError) !== "allowed") {
        return { status: "rate_limited" as const };
      }
      const { error: attemptError } = await supabaseAdmin.from("order_lookup_attempts").insert({ ip_hash: ipHash });
      if (evaluateOrderLookupRateLimit(count, null, attemptError) !== "allowed") {
        return { status: "rate_limited" as const };
      }
      if (order) allowed = await hasOrderContactAccess(order, orderNumber, data.contact);
    }
    if (!order || !allowed) return { status: "locked" as const };
    const marketJourney = inferOrderMarketJourney(order);
    return {
      status: "found" as const,
      order: {
        orderNumber,
        status: order.status as string,
        currency: order.currency,
        marketJourney,
        recipientName: marketJourney === "au_to_np_gift" ? (order.recipient_name ?? null) : null,
        recipientContact: marketJourney === "au_to_np_gift" ? (order.recipient_contact ?? null) : null,
        giftNote: marketJourney === "au_to_np_gift" ? (order.gift_note ?? null) : null,
        createdAt: order.created_at,
        totalMinor: order.total_minor,
        items: (order.order_items ?? []).map((i) => summariseOrderItem(i)),
        events: (order.order_status_events ?? []).map((e) => ({ status: e.status, at: e.created_at })),
      },
    };
}

export const getPaymentSettings = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await loadPaymentSettings();
  } catch {
    // Missing server configuration or a storage/network failure is a transient load failure, reported as
    // unavailable so checkout can offer a retry instead of implying payment details are not set up.
    console.error("[orders] payment settings unavailable");
    return { configured: false as const, unavailable: true as const };
  }
});

async function loadPaymentSettings() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await withDbTimeout((signal) => supabaseAdmin.from("payment_settings").select("qr_image_path, bank_name, account_name, account_number, instructions, fonepay_enabled").abortSignal(signal).maybeSingle());
  if (error) throw new Error("payment settings query failed");
  if (!data) return { configured: false as const };
  let qrUrl: string | null = null;
  const qrImagePath = data?.qr_image_path;
  if (qrImagePath) {
    // Storage signing does not accept an abort signal; the race still bounds the wait.
    const { data: signed } = await withDbTimeout(() => supabaseAdmin.storage.from("payment-qr").createSignedUrl(qrImagePath, 3600));
    qrUrl = signed?.signedUrl ?? null;
  }
  const out = { qrUrl, bankName: data.bank_name, accountName: data.account_name, accountNumber: data.account_number, instructions: data.instructions, fonepay: data.fonepay_enabled };
  return { configured: Boolean(qrUrl || (data.bank_name && data.account_number)), ...out };
}

export const submitPaymentProof = createServerFn({ method: "POST" })
  .validator((data: unknown) => parsePublicInput(() => {
    if (!(data instanceof FormData)) throw new Error("Invalid form");
    const file = data.get("file");
    if (!(file instanceof File)) throw new Error("Please attach your payment screenshot.");
    const parsed = z
      .object({
        orderNumber: orderReferenceInput,
        transactionRef: customerText(64).pipe(z.string().min(4, "Enter the transaction reference (4 to 64 characters).")),
        accessToken: customerText(128).optional(),
        contact: customerText(120).optional(),
        bearer: z.string().max(MAX_BEARER_TOKEN_LENGTH).optional(),
      })
      .parse({
        orderNumber: data.get("orderNumber"),
        transactionRef: data.get("transactionRef"),
        accessToken: data.get("accessToken") || undefined,
        contact: data.get("contact") || undefined,
        bearer: data.get("bearer") || undefined,
      });
    return { ...parsed, file };
  }))
  .handler(async ({ data }) => {
    const orderNumber = normalizeOrderReference(data.orderNumber);
    if (!isPlausibleOrderNumber(orderNumber)) return { ok: false as const, error: "We could not open this order." };
    try {
      return await savePaymentProof(data, orderNumber);
    } catch {
      // Missing server configuration or a database/storage/network failure returns a safe message, never raw error text.
      console.error("[orders] payment proof submission unavailable");
      return { ok: false as const, error: PAYMENT_PROOF_UNAVAILABLE_MESSAGE };
    }
  });

/** Safe customer-facing message when a payment proof cannot be processed right now. */
export const PAYMENT_PROOF_UNAVAILABLE_MESSAGE =
  "We could not send your payment proof right now. Please try again shortly or contact support with your order number.";

async function savePaymentProof(
  data: { transactionRef: string; accessToken?: string | undefined; contact?: string | undefined; bearer?: string | undefined; file: File },
  orderNumber: string,
) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error: orderError } = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select("id, user_id, status, total_minor, updated_at, verification_hash, access_token_hash, guest_email")
      .eq("order_number", orderNumber)
      .abortSignal(signal)
      .maybeSingle());
    if (orderError) throw new Error("payment proof order query failed");
    let allowed = order ? await hasOrderAccessToken(order, data.accessToken) : false;
    if (order && !allowed && data.bearer && order.user_id) {
      const { data: u } = await withDbTimeout(() => supabaseAdmin.auth.getUser(data.bearer));
      allowed = isAuthenticatedOrderOwner(order, u.user?.id);
    }
    if (order && !allowed && data.contact) {
      const { getRequestHeader } = await import("@tanstack/react-start/server");
      const ip = resolveClientIp((name) => getRequestHeader(name));
      const ipHash = await sha256(`lookup:${ip.trim()}`);
      const { count, error: countError } = await withDbTimeout((signal) => supabaseAdmin
        .from("order_lookup_attempts")
        .select("id", { count: "exact", head: true })
        .eq("ip_hash", ipHash)
        .gte("created_at", new Date(Date.now() - 600000).toISOString())
        .abortSignal(signal));
      const rateLimit = evaluateOrderLookupRateLimit(count, countError);
      if (rateLimit === "limited") {
        return { ok: false as const, error: "Too many attempts. Please wait 10 minutes and try again." };
      }
      if (rateLimit === "unavailable") {
        return { ok: false as const, error: "Order verification is temporarily unavailable. Please try again shortly." };
      }
      const { error: attemptError } = await supabaseAdmin.from("order_lookup_attempts").insert({ ip_hash: ipHash });
      if (evaluateOrderLookupRateLimit(count, null, attemptError) !== "allowed") {
        return { ok: false as const, error: "Order verification is temporarily unavailable. Please try again shortly." };
      }
      allowed = await hasOrderContactAccess(order, orderNumber, data.contact);
    }
    if (!order || !allowed) return { ok: false as const, error: "We could not open this order." };
    if (order.status !== "pending_payment") return { ok: false as const, error: "This order is not waiting for payment." };
    if (isUnpaidOrderExpired(order.updated_at)) {
      return { ok: false as const, error: `This order expired because it was not paid within ${UNPAID_ORDER_EXPIRY_HOURS} hours. Please place a new order.` };
    }

    const { data: latest, error: latestError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("resubmit_requested").eq("order_id", order.id).order("created_at", { ascending: false }).limit(1).abortSignal(signal).maybeSingle());
    // A failed read is not "no proof yet": never accept a second proof because the check itself failed.
    if (latestError) throw new Error("payment proof lookup failed");
    if (latest && !latest.resubmit_requested) return { ok: false as const, error: "We already have a payment proof for this order." };

    const file = data.file;
    const fileCheck = checkPaymentProofFile(file);
    if (!fileCheck.ok) return { ok: false as const, error: fileCheck.error };
    const buffer = new Uint8Array(await file.arrayBuffer());
    // Check the real file signature before decoding: declared MIME types and extensions can be spoofed.
    const { checkPaymentProofMagicBytes } = await import("@/lib/payment-proof-policy");
    const magic = checkPaymentProofMagicBytes(buffer, file.type);
    if (!magic.ok) return { ok: false as const, error: magic.error };
    const { normalizePaymentProofImage } = await import("@/lib/payment-proof-image");
    // Use the verified type, so browsers that omit the file type still decode against the real container.
    const normalized = await normalizePaymentProofImage(buffer, magic.mime);
    if (!normalized.ok) return { ok: false as const, error: normalized.error };

    const rand = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const association = buildPaymentProofAssociation(order, rand, normalized.extension, data.transactionRef);
    const up = await supabaseAdmin.storage.from("payment-proofs").upload(association.storagePath, normalized.data, { contentType: normalized.contentType });
    if (up.error) return { ok: false as const, error: "Upload failed. Please try again." };

    const { data: moved } = await supabaseAdmin.from("orders").update({ status: "payment_submitted", updated_at: new Date().toISOString() }).eq("id", association.proof.order_id).eq("status", "pending_payment").select("id");
    if (!moved?.length) {
      await supabaseAdmin.storage.from("payment-proofs").remove([association.storagePath]);
      return { ok: false as const, error: "This order is not waiting for payment." };
    }
    const { error: proofInsertError } = await supabaseAdmin.from("payment_proofs").insert({ ...association.proof, storage_path: association.storagePath });
    if (proofInsertError) {
      // The order already moved to payment_submitted; never report success without a saved proof record.
      console.error("[orders] payment proof record could not be saved");
      await supabaseAdmin.storage.from("payment-proofs").remove([association.storagePath]);
      // Put the order back to pending_payment so the customer can retry instead of being stuck in
      // "payment submitted" with no proof for admins to verify.
      const { error: revertError } = await supabaseAdmin.from("orders").update({ status: "pending_payment", updated_at: order.updated_at }).eq("id", order.id).eq("status", "payment_submitted");
      if (revertError) console.error("[orders] payment proof order could not be reopened");
      return { ok: false as const, error: "We could not save your payment proof. Please try again or contact support with your order number." };
    }
    await supabaseAdmin.from("order_status_events").insert({ order_id: order.id, status: "payment_submitted", note: "Payment proof submitted by customer" });
    return { ok: true as const };
  }
