import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ADMIN_REQUEST_UNAVAILABLE_MESSAGE, safeAdminServerErrors } from "@/lib/safe-server-errors";
import { withDbTimeout } from "@/lib/db-timeout";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import {
  formatSafeImportError,
  isSafeHttpUrl,
  MAX_DISPUTE_REFUND_AMOUNT,
  validateQrImageFile,
} from "@/lib/server-input-validation";
import { isAdminRoleConfirmed } from "@/lib/admin-access";
import { earliestTimestamp } from "@/lib/datetime";
import { checkQrImageMagicBytes } from "@/lib/payment-proof-policy";
import { customerText, nullableCustomerText } from "@/lib/customer-text";
import { buildImportPlan, CSV_COLUMNS, MAX_IMPORT_BATCH_ROWS, type CsvColumn, type CurrentCatalog, type CurrentProduct, type ParsedRow } from "@/lib/catalog-csv";
import { planDuplicate } from "@/lib/product-duplicate";
import { LISTING_CURRENCIES, LISTING_CURRENCY_ERROR, alignedVariantCurrency, normalizeListingCurrency } from "@/lib/product-admin-form";
import { DUPLICATE_REFERENCE_ERROR, PAYMENT_GATE_ERROR, hasDuplicatePaymentReference, hasVerifiedOrderPayment } from "@/lib/payment-verification";
import { assertValidOrderTransition, isSameOrderStatus } from "@/lib/order-transitions";
import {
  ADMIN_AUDIT_ENTITY_TYPES,
  getAuditActorEmail,
  isMissingAuditTableError,
  recordAdminAuditLog,
  sanitizeAuditSearchTerm,
  type AdminAuditLogRow,
} from "@/lib/admin-audit";
import {
  ECONOMICS_CURRENCIES,
  SUPPLIER_REGION_FOCUSES,
  SUPPLIER_STATUSES,
  isMissingEconomicsTableError,
  validateSupplierInput,
  validateUnitEconomicsInput,
} from "@/lib/unit-economics";
import {
  DISPUTE_CURRENCIES,
  DISPUTE_STATUSES,
  DISPUTE_TYPES,
  canTransitionDisputeStatus,
  isMissingDisputesTableError,
  isResolvedDisputeStatus,
  validateDisputeInput,
  type DisputeCurrency,
  type DisputeStatus,
  type DisputeType,
} from "@/lib/order-tracking";

type Ctx = { supabase: SupabaseClient<Database>; userId: string; claims?: Record<string, unknown> };

async function loadAuditAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function assertAdmin(context: Ctx) {
  // Bounded read: a hung role check fails fast with the safe admin envelope instead of holding the function open.
  const { data, error } = await withDbTimeout((signal) =>
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }).abortSignal(signal),
  );
  if (!isAdminRoleConfirmed(data, error)) throw new Error("Admin access required");
}

const productStatus = z.enum(["available", "low_stock", "coming_soon", "out_of_stock", "temporarily_unavailable", "archived"]);
const orderStatus = z.enum(["paid", "verified", "rejected", "processing", "delivered", "cancelled", "refunded"]);
const slug = z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes");

// Catalog text is stored and shown to customers, so it is bounded and stripped of unsafe invisible characters
// (controls, zero-width space, bidi overrides) like other admin text. Minimum lengths apply to the cleaned text.
const adminText = (max: number, min = 0, options: { multiline?: boolean } = {}) => {
  const cleaned = customerText(max, options);
  return min > 0 ? cleaned.pipe(z.string().min(min)) : cleaned;
};
const adminNullableText = (max: number, options: { multiline?: boolean } = {}) => customerText(max, options).nullable();
/** Largest value a Postgres integer column accepts. */
const MAX_PG_INTEGER = 2_147_483_647;

export const updateOrderStatus = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), status: orderStatus, note: customerText(500, { multiline: true }).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    // Read the current status once; the payment gate below reuses this row.
    const { data: order, error: orderError } = await withDbTimeout((signal) => context.supabase.from("orders").select("id, total_minor, status").eq("id", data.id).abortSignal(signal).maybeSingle());
    if (orderError) throw new Error("Could not update the order");
    if (!order) throw new Error("Order not found or access denied");
    // Same-status request: nothing changes, so no order write and no duplicate history event.
    if (isSameOrderStatus(order.status, data.status)) return { ok: true, unchanged: true };
    // Enforce the order-state transition graph before any write.
    assertValidOrderTransition(order.status, data.status);
    if (["verified", "processing", "delivered"].includes(data.status)) {
      const { data: proofs, error: proofError } = await withDbTimeout((signal) => context.supabase.from("payment_proofs").select("order_id, status, amount_minor, reviewed_at, reviewed_by").eq("order_id", data.id).abortSignal(signal));
      if (proofError || !hasVerifiedOrderPayment(order.id, order.total_minor, proofs ?? []) || !["verified", "processing", "delivered"].includes(order.status)) throw new Error(PAYMENT_GATE_ERROR);
    }
    // Conditional on the status we validated, so a concurrent change is not overwritten.
    const { data: changed, error } = await context.supabase.from("orders").update({ status: data.status, updated_at: new Date().toISOString() }).eq("id", data.id).eq("status", order.status).select("id");
    if (error) throw new Error("Could not update the order");
    if (!changed?.length) throw new Error("This order changed or could not be updated. Refresh and try again.");
    await context.supabase.from("order_status_events").insert({ order_id: data.id, status: data.status, note: data.note ?? null, created_by: context.userId });
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "order.status_update",
      entityType: "order",
      entityId: data.id,
      summary: `Updated order status from ${order.status} to ${data.status}`,
      metadata: {
        previousStatus: order.status,
        nextStatus: data.status,
        hasNote: Boolean(data.note),
        noteLength: data.note?.length ?? 0,
      },
    });
    return { ok: true };
  });

export const addOrderNote = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), status: orderStatus, note: customerText(500, { multiline: true }).pipe(z.string().min(1)) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { error } = await context.supabase.from("order_status_events").insert({ order_id: data.id, status: data.status, note: data.note, created_by: context.userId });
    if (error) throw new Error("Could not save the note");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "order.note_add",
      entityType: "order",
      entityId: data.id,
      summary: `Added admin note to order (status: ${data.status})`,
      metadata: { status: data.status, noteLength: data.note.length },
    });
    return { ok: true };
  });

export const getAdminOrderDashboard = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((input: unknown) => z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(0)]) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const rows: import("@/lib/order-dashboard").DashboardOrder[] = [];
    const since = data.days ? new Date(Date.now() - data.days * 86400000).toISOString() : null;
    for (let offset = 0; ; offset += 500) {
      const { data: page, error } = await withDbTimeout((signal) => {
        let query = context.supabase.from("orders").select("id, order_number, status, total_minor, created_at, order_status_events(status, created_at), payment_proofs(status, reviewed_at), order_items(fields)").order("created_at", { ascending: false }).order("id").range(offset, offset + 499).abortSignal(signal);
        if (since) query = query.gte("created_at", since);
        return query;
      });
      if (error || !page) throw new Error("Could not load the order dashboard. Counts and metrics are unavailable.");
      rows.push(...page.map((order) => ({
        id: order.id, order_number: order.order_number, status: order.status, total_minor: order.total_minor, created_at: order.created_at,
        events: order.order_status_events ?? [],
        verifiedAt: earliestTimestamp((order.payment_proofs ?? []).filter((proof) => proof.status === "verified" && proof.reviewed_at).map((proof) => proof.reviewed_at).filter((at): at is string => at !== null)),
        // Flag only actual saved player/zone/server fields, never infer risk from a product name.
        topUp: (order.order_items ?? []).some((item) => item.fields && typeof item.fields === "object" && !Array.isArray(item.fields) && Object.keys(item.fields).some((key) => /player|user.?id|zone|server|tag/i.test(key) && !key.startsWith("_"))),
      })));
      if (page.length < 500) return rows;
    }
  });

export const approveReview = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { error } = await context.supabase.from("reviews").update({ is_approved: true }).eq("id", data.id);
    if (error) throw new Error("Could not approve the review");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "review.approve",
      entityType: "review",
      entityId: data.id,
      summary: "Approved customer review",
      metadata: { reviewId: data.id },
    });
    return { ok: true };
  });

/** Shown per row when a CSV import would touch a product priced in AUD. */
const CSV_AUD_PRODUCT_SKIP_MESSAGE = "This product is priced in AUD. The CSV uses NPR prices, so it was skipped. Edit AUD prices in the product editor.";

const listingCurrency = z.enum(LISTING_CURRENCIES, { message: LISTING_CURRENCY_ERROR });

const productSchema = z.object({
  id: z.string().uuid().optional(),
  name: adminText(120, 2),
  slug,
  brand: adminText(80, 1),
  summary: adminText(300, 1),
  description: adminText(4000, 1, { multiline: true }),
  category_id: z.string().uuid().nullable(),
  region: adminText(40, 1),
  platform: adminNullableText(60),
  delivery_method: adminText(120, 1),
  delivery_time: adminText(120, 1),
  requirements: z.array(adminText(60, 1)).max(8).refine(
    (requirements) => !findUnsafeCustomerRequirement(requirements),
    { message: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE },
  ),
  image_url: z.string().trim().url().max(500).refine(isSafeHttpUrl, { message: "Image URL must start with https:// or http://" }).nullable(),
  seo_title: adminText(70, 1),
  seo_description: adminText(170, 1),
  status: productStatus,
  is_published: z.boolean(),
  // Optional so older clients that omit them leave saved values untouched.
  redemption_instructions: adminNullableText(2000, { multiline: true }).optional(),
  refund_eligibility: adminText(300, 1).optional(),
  tags: z.array(adminText(40, 1)).max(12).optional(),
  // Listing currency: NPR (default) or AUD. Omitted keeps the saved value on update and means NPR on create.
  currency: listingCurrency.optional(),
});

export const saveProduct = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => productSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { id, redemption_instructions, refund_eligibility, tags, currency, ...base } = data;
    // New products default to NPR; an update that omits currency leaves the saved currency untouched.
    const nextCurrency = currency ?? (id ? undefined : "NPR");
    // Only write the optional fields when the editor sent them.
    const row = {
      ...base,
      ...(redemption_instructions !== undefined ? { redemption_instructions } : {}),
      ...(refund_eligibility !== undefined ? { refund_eligibility } : {}),
      ...(tags !== undefined ? { tags } : {}),
      ...(nextCurrency !== undefined ? { currency: nextCurrency } : {}),
    };
    // Read the saved currency before writing so the audit log can record a currency change (from and to).
    let previousCurrency: string | null = null;
    if (id) {
      const { data: existing } = await withDbTimeout((signal) => context.supabase.from("products").select("currency").eq("id", id).abortSignal(signal).maybeSingle());
      previousCurrency = existing ? (normalizeListingCurrency(existing.currency) ?? String(existing.currency ?? "")) || null : null;
    }
    const q = id
      ? context.supabase.from("products").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id).select("id").single()
      : context.supabase.from("products").insert(row).select("id").single();
    const { data: saved, error } = await q;
    if (error) throw new Error(error.code === "23505" ? "That slug is already used" : "Could not save the product");
    let currencySyncFailed = false;
    if (nextCurrency !== undefined) {
      // Keep every option in the product's currency: checkout and purchasable options require a match.
      const { error: syncError } = await context.supabase.from("product_variants").update({ currency: nextCurrency }).eq("product_id", saved.id as string).neq("currency", nextCurrency);
      currencySyncFailed = Boolean(syncError);
    }
    const currencyChanged = Boolean(id && nextCurrency !== undefined && previousCurrency !== null && previousCurrency !== nextCurrency);
    // The product row is already written, so record the change even when the option currency sync failed.
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: id ? "product.update" : "product.create",
      entityType: "product",
      entityId: saved.id as string,
      summary: `${id ? "Updated" : "Created"} product "${data.name}" (${data.slug})${currencyChanged ? ` (currency ${previousCurrency} to ${nextCurrency})` : ""}${currencySyncFailed ? " (option currency sync failed)" : ""}`,
      metadata: {
        slug: data.slug,
        name: data.name,
        brand: data.brand,
        status: data.status,
        isPublished: data.is_published,
        region: data.region,
        ...(nextCurrency !== undefined ? { currency: nextCurrency } : {}),
        ...(id ? { previousCurrency, currencyChanged } : {}),
        ...(currencySyncFailed ? { currencySyncFailed: true } : {}),
        changedFields: Object.keys(row),
      },
    });
    if (currencySyncFailed) throw new Error(id ? "The product was saved, but its options could not be switched to the new currency. Save the product again." : "The product was created, but its currency could not be confirmed. Open it and save again.");
    return { id: saved.id as string };
  });

export const archiveProduct = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { error } = await context.supabase.from("products").update({ status: "archived", is_published: false }).eq("id", data.id);
    if (error) throw new Error("Could not archive the product");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "product.archive",
      entityType: "product",
      entityId: data.id,
      summary: `Archived product ${data.id}`,
      metadata: { status: "archived", isPublished: false },
    });
    return { ok: true };
  });

const variantSchema = z.object({
  id: z.string().uuid().optional(),
  product_id: z.string().uuid(),
  sku: adminText(80, 2),
  name: adminText(80, 1),
  price_minor: z.number().int().min(0).max(100000000),
  stock_quantity: z.number().int().min(0).max(MAX_PG_INTEGER).nullable(),
  status: productStatus,
  is_default: z.boolean(),
  sort_order: z.number().int().min(0).max(1000),
  // Optional: when sent it must match the product's currency. Omitted options inherit the product currency.
  currency: listingCurrency.optional(),
});

export const saveVariant = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => variantSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { id, currency: requestedCurrency, ...row } = data;
    const { data: parent, error: parentError } = await withDbTimeout((signal) => context.supabase.from("products").select("currency").eq("id", data.product_id).abortSignal(signal).maybeSingle());
    if (parentError || !parent) throw new Error("Could not save the option");
    const productCurrency = normalizeListingCurrency(parent.currency);
    if (!productCurrency) throw new Error("This product uses a currency other than NPR or AUD. Choose NPR or AUD on the product first.");
    const currency = alignedVariantCurrency(productCurrency, requestedCurrency);
    if (!currency) throw new Error("Option currency must match the product currency. Change the product currency instead.");
    // Options always take their product's currency, so a new option under an AUD product is priced in AUD.
    const { error } = id
      ? await context.supabase.from("product_variants").update({ ...row, currency }).eq("id", id)
      : await context.supabase.from("product_variants").insert({ ...row, currency });
    if (error) throw new Error(error.code === "23505" ? "That SKU is already used" : "Could not save the option");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: id ? "variant.update" : "variant.create",
      entityType: "variant",
      entityId: id ?? data.sku,
      summary: `${id ? "Updated" : "Created"} product option "${data.name}" (${data.sku})`,
      metadata: {
        productId: data.product_id,
        sku: data.sku,
        name: data.name,
        priceMinor: data.price_minor,
        currency,
        stockQuantity: data.stock_quantity,
        status: data.status,
        isDefault: data.is_default,
      },
    });
    return { ok: true };
  });

export const archiveVariant = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { error } = await context.supabase.from("product_variants").update({ status: "archived" }).eq("id", data.id);
    if (error) throw new Error("Could not archive the option");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "variant.archive",
      entityType: "variant",
      entityId: data.id,
      summary: `Archived product option ${data.id}`,
      metadata: { status: "archived" },
    });
    return { ok: true };
  });

const categorySchema = z.object({ id: z.string().uuid().optional(), name: adminText(80, 2), slug, description: adminText(600, 0, { multiline: true }), sort_order: z.number().int().min(0).max(1000), is_published: z.boolean() });

export const saveCategory = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) =>
    categorySchema.parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { id, ...row } = data;
    const { error } = id
      ? await context.supabase.from("categories").update(row).eq("id", id)
      : await context.supabase.from("categories").insert(row);
    if (error) throw new Error(error.code === "23505" ? "That slug is already used" : "Could not save the category");
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: id ? "category.update" : "category.create",
      entityType: "category",
      entityId: id ?? data.slug,
      summary: `${id ? "Updated" : "Created"} category "${data.name}" (${data.slug})`,
      metadata: {
        slug: data.slug,
        name: data.name,
        sortOrder: data.sort_order,
        isPublished: data.is_published,
      },
    });
    return { ok: true };
  });

// Payment settings text is shown to customers, so it is bounded and stripped of unsafe invisible characters.
const optText = (max: number, options: { multiline?: boolean } = {}) => customerText(max, options).transform((v) => (v ? v : null));

export const getAdminPaymentSettings = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    const { data, error } = await withDbTimeout((signal) => context.supabase.from("payment_settings").select("*").abortSignal(signal).maybeSingle());
    // A failed read must not look like payment settings that were never saved.
    if (error) throw new Error(ADMIN_REQUEST_UNAVAILABLE_MESSAGE);
    return data as null | { qr_image_path: string | null; bank_name: string | null; account_name: string | null; account_number: string | null; instructions: string | null; fonepay_enabled: boolean };
  });

export const savePaymentSettings = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) =>
    z.object({ bank_name: optText(80), account_name: optText(80), account_number: optText(40), instructions: optText(500, { multiline: true }), fonepay_enabled: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("payment_settings").upsert({ id: true, ...data, updated_at: new Date().toISOString(), updated_by: context.userId });
    if (error) throw new Error("Could not save payment settings");
    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "payment_settings.update",
      entityType: "payment_settings",
      entityId: "default",
      summary: `Updated payment settings (Fonepay ${data.fonepay_enabled ? "enabled" : "disabled"})`,
      metadata: {
        fonepayEnabled: data.fonepay_enabled,
        bankName: data.bank_name,
        hasAccountName: Boolean(data.account_name),
        hasAccountNumber: Boolean(data.account_number),
        hasInstructions: Boolean(data.instructions),
      },
    });
    return { ok: true };
  });

export const uploadPaymentQr = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => {
    if (!(d instanceof FormData)) throw new Error("Invalid upload");
    const file = d.get("file");
    if (!(file instanceof File)) throw new Error("Choose an image");
    const check = validateQrImageFile(file);
    if (!check.ok) throw new Error(check.error);
    return { file };
  })
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    // Verify the real file signature and store the verified type and extension, never the browser-declared ones.
    const verified = checkQrImageMagicBytes(bytes, data.file.type);
    if (!verified.ok) {
      throw new Error("The uploaded file does not look like a valid PNG, JPG, or WEBP image");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ext = verified.extension;
    const path = `qr-${Date.now()}.${ext}`;
    const { error } = await supabaseAdmin.storage.from("payment-qr").upload(path, bytes, { contentType: verified.mime });
    if (error) throw new Error("Could not upload the QR image");
    const { error: e2 } = await supabaseAdmin.from("payment_settings").upsert({ id: true, qr_image_path: path, updated_at: new Date().toISOString(), updated_by: context.userId });
    if (e2) throw new Error("Could not save the QR image");
    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "payment_settings.qr_upload",
      entityType: "payment_settings",
      entityId: "default",
      summary: `Uploaded new payment QR image (${ext.toUpperCase()})`,
      metadata: { contentType: verified.mime, sizeBytes: data.file.size, extension: ext },
    });
    return { ok: true };
  });

type SubmittedProofRow = Pick<Database["public"]["Tables"]["payment_proofs"]["Row"], "id" | "order_id" | "transaction_ref" | "amount_minor" | "created_at" | "status">;

export const listPaymentsToVerify = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: orders, error } = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select("id, order_number, currency, total_minor, updated_at")
      .eq("status", "payment_submitted")
      .order("updated_at", { ascending: true })
      .abortSignal(signal));
    if (error) throw new Error("Could not load payments to verify");
    const ids = (orders ?? []).map((o) => o.id);
    let proofs: SubmittedProofRow[] = [];
    if (ids.length) {
      const { data: proofRows, error: proofsError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("id, order_id, transaction_ref, amount_minor, created_at, status").in("order_id", ids).eq("status", "submitted").abortSignal(signal));
      // A failed read is not "no proof submitted": never list waiting orders as if their screenshots were missing.
      if (proofsError || !proofRows) throw new Error("Could not load payments to verify");
      proofs = proofRows;
    }
    const references: { order_id: string; transaction_ref: string }[] = [];
    for (let offset = 0; ids.length; offset += 500) {
      const { data: page, error: referenceError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("order_id, transaction_ref").order("id").range(offset, offset + 499).abortSignal(signal));
      if (referenceError || !page) throw new Error("Could not check transaction references. Verification is unavailable.");
      references.push(...page);
      if (page.length < 500) break;
    }
    return (orders ?? []).map((o) => {
      const proof = proofs.filter((p) => p.order_id === o.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
      return { ...o, proof: proof ? { id: proof.id, transaction_ref: proof.transaction_ref, created_at: proof.created_at, duplicateReference: hasDuplicatePaymentReference(o.id, proof.transaction_ref, references) } : null };
    });
  });

export const getPaymentProofUrl = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ proofId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: proof, error: proofError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("storage_path").eq("id", data.proofId).abortSignal(signal).maybeSingle());
    // A failed read is not a missing proof.
    if (proofError) throw new Error("Could not open the screenshot");
    if (!proof) throw new Error("Proof not found");
    const proofStoragePath = proof.storage_path;
    // Storage signing does not accept an abort signal; the race still bounds the wait.
    const { data: signed, error } = await withDbTimeout(() => supabaseAdmin.storage.from("payment-proofs").createSignedUrl(proofStoragePath, 300));
    if (error || !signed) throw new Error("Could not open the screenshot");
    return { url: signed.signedUrl };
  });

const reviewSchema = z.object({
  proofId: z.string().uuid(),
  decision: z.enum(["verify", "reject"]),
  note: customerText(500, { multiline: true }).optional(),
  askNewProof: z.boolean().optional(),
});

export const reviewPayment = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => reviewSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    if (data.decision === "reject" && !data.note) throw new Error("Add a note explaining the rejection");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: proof, error: proofReadError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("id, order_id, status, transaction_ref").eq("id", data.proofId).abortSignal(signal).maybeSingle());
    // A failed read is not a reviewed proof.
    if (proofReadError) throw new Error("Could not load payments to verify");
    if (!proof || proof.status !== "submitted") throw new Error("This proof has already been reviewed");
    const verified = data.decision === "verify";
    if (verified) {
      // Check all pages, including rejected proofs. Do not treat a rejected reference as reusable.
      // This blocks existing duplicates; concurrent insert protection still requires the held database constraint.
      for (let offset = 0; ; offset += 500) {
        const { data: references, error: referenceError } = await withDbTimeout((signal) => supabaseAdmin.from("payment_proofs").select("order_id, transaction_ref").order("id").range(offset, offset + 499).abortSignal(signal));
        if (referenceError || !references) throw new Error("Could not check transaction references. Payment was not verified.");
        if (hasDuplicatePaymentReference(proof.order_id, proof.transaction_ref, references)) throw new Error(DUPLICATE_REFERENCE_ERROR);
        if (references.length < 500) break;
      }
    }
    const orderStatus = verified ? "verified" : data.askNewProof ? "pending_payment" : "rejected";
    const { data: moved, error } = await supabaseAdmin
      .from("orders")
      .update({ status: orderStatus, updated_at: new Date().toISOString() })
      .eq("id", proof.order_id)
      .eq("status", "payment_submitted")
      .select("id");
    if (error) throw new Error("Could not update the order");
    if (!moved?.length) throw new Error("This order is no longer waiting for verification");
    const { error: proofUpdateError } = await supabaseAdmin.from("payment_proofs").update({
      status: verified ? "verified" : "rejected",
      resubmit_requested: !verified && !!data.askNewProof,
      review_note: data.note ?? null,
      reviewed_by: context.userId,
      reviewed_at: new Date().toISOString(),
    }).eq("id", proof.id);
    if (proofUpdateError) {
      // The order already moved, so record the partial decision before reporting the failure.
      await recordAdminAuditLog(supabaseAdmin, {
        actorUserId: context.userId,
        actorEmail: getAuditActorEmail((context as Ctx).claims),
        action: verified ? "payment.verify" : "payment.reject",
        entityType: "payment",
        entityId: proof.id,
        summary: `${verified ? "Verified" : "Rejected"} payment proof for order ${proof.order_id} (proof record not saved)`,
        metadata: {
          orderId: proof.order_id,
          proofId: proof.id,
          decision: data.decision,
          nextOrderStatus: orderStatus,
          askNewProof: Boolean(!verified && data.askNewProof),
          hasNote: Boolean(data.note),
          proofReviewSaved: false,
        },
      });
      throw new Error("Could not save the payment review. Fulfilment remains blocked until the proof is verified.");
    }
    if (!verified && data.askNewProof) {
      await supabaseAdmin.from("order_status_events").insert({ order_id: proof.order_id, status: "rejected", note: data.note ?? null, created_by: context.userId });
    }
    await supabaseAdmin.from("order_status_events").insert({ order_id: proof.order_id, status: orderStatus, note: data.note ?? null, created_by: context.userId });
    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: verified ? "payment.verify" : "payment.reject",
      entityType: "payment",
      entityId: proof.id,
      summary: verified
        ? `Verified payment proof for order ${proof.order_id}`
        : `Rejected payment proof for order ${proof.order_id}`,
      metadata: {
        orderId: proof.order_id,
        proofId: proof.id,
        decision: data.decision,
        nextOrderStatus: orderStatus,
        askNewProof: Boolean(!verified && data.askNewProof),
        hasNote: Boolean(data.note),
      },
    });
    return { ok: true, status: orderStatus };
  });

// ---------- Catalog bulk actions and CSV import ----------

const CATALOG_SELECT =
  "id, slug, name, brand, summary, description, category_id, region, platform, delivery_method, delivery_time, requirements, redemption_instructions, refund_eligibility, tags, image_url, seo_title, seo_description, status, is_published, currency, product_variants(id, sku, name, price_minor, currency, stock_quantity, status, is_default, sort_order)";

async function loadAdminCatalog(supabase: SupabaseClient<Database>): Promise<CurrentCatalog> {
  const products: CurrentProduct[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await withDbTimeout((signal) => supabase.from("products").select(CATALOG_SELECT).order("slug").range(offset, offset + 499).abortSignal(signal));
    if (error || !data) throw new Error("Could not load the catalog");
    products.push(...(data as unknown as (Omit<CurrentProduct, "requirements"> & { requirements: unknown })[]).map((p) => ({
      ...p, requirements: Array.isArray(p.requirements) ? p.requirements.filter((r): r is string => typeof r === "string") : [],
    })));
    if (data.length < 500) break;
  }
  const { data: categories, error } = await withDbTimeout((signal) => supabase.from("categories").select("id, slug, name").order("sort_order").abortSignal(signal));
  if (error) throw new Error("Could not load the categories");
  return { products, categories: categories ?? [] };
}

export const getCatalogExport = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    return loadAdminCatalog(context.supabase);
  });

export const bulkSetProductStatus = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  // The admin screen sends bigger selections in chunks of 200 (BULK_STATUS_BATCH in product-bulk-list.tsx).
  .validator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(200), status: productStatus }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const patch = { status: data.status, updated_at: new Date().toISOString(), ...(data.status === "archived" ? { is_published: false } : {}) };
    const { data: changed, error } = await context.supabase.from("products").update(patch).in("id", data.ids).select("id");
    if (error) throw new Error("Could not change the status");
    const updatedCount = changed?.length ?? 0;
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "product.bulk_status",
      entityType: "product",
      entityId: `batch:${data.status}`,
      summary: `Bulk updated ${updatedCount} of ${data.ids.length} products to "${data.status}"`,
      metadata: {
        status: data.status,
        requestedCount: data.ids.length,
        updatedCount,
        productIds: data.ids,
      },
    });
    return { updated: updatedCount, requested: data.ids.length };
  });

async function allValues(supabase: SupabaseClient<Database>, table: "products" | "product_variants", column: "slug" | "sku"): Promise<Set<string>> {
  const out = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await withDbTimeout((signal) => supabase.from(table).select(column).range(offset, offset + 999).abortSignal(signal));
    if (error || !data) throw new Error("Could not check existing names");
    for (const row of data as unknown as Record<string, string>[]) out.add(row[column]!);
    if (data.length < 1000) return out;
  }
}

export const duplicateProducts = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const takenSlugs = await allValues(context.supabase, "products", "slug");
    const takenSkus = await allValues(context.supabase, "product_variants", "sku");
    const results: { id: string; name: string; ok: boolean; slug?: string; options?: number; message?: string }[] = [];
    for (const id of data.ids) {
      const { data: product, error: productError } = await withDbTimeout((signal) => context.supabase.from("products").select("*").eq("id", id).abortSignal(signal).maybeSingle());
      // A failed read is not a missing product.
      if (productError) { results.push({ id, name: id, ok: false, message: "Could not read the product" }); continue; }
      if (!product) { results.push({ id, name: id, ok: false, message: "Product not found" }); continue; }
      const { data: variants, error: variantError } = await withDbTimeout((signal) => context.supabase.from("product_variants").select("*").eq("product_id", id).abortSignal(signal));
      if (variantError) { results.push({ id, name: product.name, ok: false, message: "Could not read its options" }); continue; }
      const plan = planDuplicate(product, variants ?? [], takenSlugs, takenSkus);
      const { data: created, error } = await context.supabase.from("products").insert(plan.productInsert).select("id").single();
      if (error || !created) { results.push({ id, name: product.name, ok: false, message: "Could not create the copy" }); continue; }
      if (plan.variantInserts.length) {
        const { error: insertError } = await context.supabase.from("product_variants").insert(plan.variantInserts.map((v) => ({ ...v, product_id: created.id })));
        if (insertError) {
          // Do not leave a half-made copy behind: remove the draft product that has no options.
          const { error: cleanupError } = await context.supabase.from("products").delete().eq("id", created.id);
          results.push({ id, name: product.name, ok: false, message: cleanupError ? `The copy was created as a draft (/${plan.productInsert.slug}), but its options could not be copied` : "Its options could not be copied, so no copy was kept. Try again." });
          continue;
        }
      }
      results.push({ id, name: product.name, ok: true, slug: plan.productInsert.slug, options: plan.variantInserts.length });
    }
    const succeededCount = results.filter((r) => r.ok).length;
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "product.bulk_duplicate",
      entityType: "product",
      entityId: "batch:duplicate",
      summary: `Duplicated ${succeededCount} of ${data.ids.length} selected products`,
      metadata: {
        requestedCount: data.ids.length,
        succeededCount,
        failedCount: data.ids.length - succeededCount,
        createdSlugs: results.filter((r) => r.ok && r.slug).map((r) => r.slug!),
      },
    });
    return results;
  });

const importRowsSchema = z.object({
  headers: z.array(z.enum(CSV_COLUMNS as [CsvColumn, ...CsvColumn[]])).max(CSV_COLUMNS.length),
  rows: z.array(z.object({
    rowNumber: z.number().int().min(1).max(100000),
    values: z.record(z.string().max(80), z.string().max(5000)),
  })).min(1).max(MAX_IMPORT_BATCH_ROWS),
});

export type ImportRowResult = { rowNumber: number; product: string; outcome: "created" | "updated" | "unchanged" | "skipped" | "failed"; message?: string };

export const applyCatalogImport = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => importRowsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const known = new Set<string>(CSV_COLUMNS);
    const rows: ParsedRow[] = data.rows.map((r) => ({
      rowNumber: r.rowNumber,
      values: Object.fromEntries(Object.entries(r.values).filter(([k]) => known.has(k))) as ParsedRow["values"],
    }));
    // Rebuild the plan from current data so validation never relies on the browser.
    const currentCatalog = await loadAdminCatalog(context.supabase);
    const catalogCurrencyById = new Map(currentCatalog.products.map((c) => [c.id, c.currency ?? "NPR"]));
    const plan = buildImportPlan({ headers: data.headers, rows }, currentCatalog);
    const results: ImportRowResult[] = [];
    for (const message of plan.fileErrors) {
      const rowNumber = Number(/^Row (\d+)/.exec(message)?.[1] ?? 0);
      results.push({ rowNumber, product: "", outcome: "skipped", message });
    }
    for (const p of plan.products) {
      if (p.errors.length) {
        for (const rowNumber of p.rowNumbers) {
          const own = p.errors.find((e) => e.rowNumber === rowNumber);
          results.push({ rowNumber, product: p.key, outcome: "skipped", message: own?.message ?? `Skipped: ${p.errors[0]!.message}` });
        }
        continue;
      }
      let productId = p.id;
      // The CSV format is NPR-only (price_npr). Never rewrite an AUD-priced product or its options from it.
      const existingCurrency = productId ? catalogCurrencyById.get(productId) : undefined;
      if (existingCurrency !== undefined && existingCurrency !== "NPR") {
        for (const rowNumber of p.rowNumbers) results.push({ rowNumber, product: p.key, outcome: "skipped", message: CSV_AUD_PRODUCT_SKIP_MESSAGE });
        continue;
      }
      try {
        if (!productId) {
          const row = productSchema.parse(p.payload);
          const { id: _ignored, ...insert } = row;
          const { data: created, error } = await context.supabase.from("products").insert(insert as never).select("id").single();
          if (error || !created) throw new Error(error?.code === "23505" ? "That web address is already used" : "Could not create the product");
          productId = created.id as string;
        } else if (p.changes.length) {
          const row = productSchema.parse(p.payload);
          const { id: _ignored, ...update } = row;
          const { error } = await context.supabase.from("products").update({ ...(update as object), updated_at: new Date().toISOString() } as never).eq("id", productId);
          if (error) throw new Error(error.code === "23505" ? "That web address is already used" : "Could not update the product");
        }
      } catch (err) {
        const message = formatSafeImportError(err, "Could not save the product");
        for (const rowNumber of p.rowNumbers) results.push({ rowNumber, product: p.key, outcome: "failed", message });
        continue;
      }
      const optionRows = new Set(p.options.map((o) => o.rowNumber));
      const productOutcome = p.action === "create" ? "created" : p.changes.length ? "updated" : "unchanged";
      for (const rowNumber of p.rowNumbers.filter((n) => !optionRows.has(n))) results.push({ rowNumber, product: p.key, outcome: productOutcome });
      for (const o of p.options) {
        if (o.action === "unchanged") { results.push({ rowNumber: o.rowNumber, product: p.key, outcome: productOutcome === "unchanged" ? "unchanged" : productOutcome }); continue; }
        try {
          const row = variantSchema.parse({ ...(o.id ? { id: o.id } : {}), product_id: productId, ...o.payload });
          const { id, currency: _csvCurrency, ...values } = row;
          // CSV prices are NPR (price_npr). Products priced in AUD are skipped above, so NPR options stay aligned.
          const { error } = id
            ? await context.supabase.from("product_variants").update({ ...values, currency: "NPR" }).eq("id", id)
            : await context.supabase.from("product_variants").insert({ ...values, currency: "NPR" });
          if (error) throw new Error(error.code === "23505" ? `Option code ${o.payload.sku} is already used` : "Could not save the option");
          results.push({ rowNumber: o.rowNumber, product: p.key, outcome: o.action === "create" ? "created" : "updated" });
        } catch (err) {
          results.push({ rowNumber: o.rowNumber, product: p.key, outcome: "failed", message: formatSafeImportError(err, "Could not save the option") });
        }
      }
    }
    const sorted = results.sort((a, b) => a.rowNumber - b.rowNumber);
    const counts = { created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
    for (const item of sorted) counts[item.outcome] += 1;
    await recordAdminAuditLog(loadAuditAdminClient, {
      actorUserId: context.userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "catalog.csv_import",
      entityType: "catalog",
      entityId: "batch:csv-import",
      summary: `Imported catalog CSV (${counts.created} created, ${counts.updated} updated, ${counts.skipped} skipped, ${counts.failed} failed)`,
      metadata: {
        totalRows: data.rows.length,
        headers: data.headers,
        ...counts,
      },
    });
    return sorted;
  });

const listAuditLogsSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(10000).default(0),
  entityType: z.enum(ADMIN_AUDIT_ENTITY_TYPES).optional(),
  action: customerText(80).optional(),
  query: customerText(120).optional(),
});

export const listAdminAuditLogs = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => listAuditLogsSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let query = supabaseAdmin
      .from("admin_audit_logs")
      .select("id, created_at, actor_user_id, actor_email, action, entity_type, entity_id, summary, metadata", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);

    if (data.entityType) query = query.eq("entity_type", data.entityType);
    if (data.action) query = query.eq("action", data.action);
    if (data.query) {
      const term = sanitizeAuditSearchTerm(data.query);
      if (!term) {
        // Punctuation-only search: nothing is searchable, so return no rows rather than every row.
        return { entries: [] as AdminAuditLogRow[], total: 0, tableReady: true };
      }
      if (term) {
        query = query.or(
          `summary.ilike.%${term}%,actor_email.ilike.%${term}%,action.ilike.%${term}%,entity_id.ilike.%${term}%`,
        );
      }
    }

    const auditQuery = query;
    const { data: rows, count, error } = await withDbTimeout((signal) => auditQuery.abortSignal(signal));
    if (error) {
      if (isMissingAuditTableError(error)) {
        return { entries: [] as AdminAuditLogRow[], total: 0, tableReady: false };
      }
      throw new Error("Could not load admin audit logs");
    }

    return {
      entries: (rows ?? []) as AdminAuditLogRow[],
      total: count ?? 0,
      tableReady: true,
    };
  });

export type SupplierRow = Database["public"]["Tables"]["suppliers"]["Row"];
export type VariantUnitEconomicsRow = Database["public"]["Tables"]["variant_unit_economics"]["Row"];

export interface EconomicsVariantItem {
  id: string;
  sku: string;
  name: string;
  price_minor: number;
  currency: string;
  status: Database["public"]["Enums"]["product_status"];
  stock_quantity: number | null;
  product_id: string;
  product_name: string;
  product_slug: string;
  product_status: Database["public"]["Enums"]["product_status"];
  product_published: boolean;
}

export const listSuppliersAndEconomics = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [suppliersRes, economicsRes, variantsRes] = await withDbTimeout((signal) => Promise.all([
      supabaseAdmin
        .from("suppliers")
        .select("id, name, status, contact_channel, region_focus, settlement_currency, lead_time_note, requires_customer_credentials, notes, created_at, updated_at")
        .order("status", { ascending: true })
        .order("name", { ascending: true })
        .abortSignal(signal),
      supabaseAdmin
        .from("variant_unit_economics")
        .select("id, variant_id, supplier_id, supplier_sku, cost_amount, cost_currency, fx_rate_to_npr, fx_buffer_pct, payment_fee_pct, fixed_fee_npr, notes, created_at, updated_at")
        .order("updated_at", { ascending: false })
        .abortSignal(signal),
      supabaseAdmin
        .from("product_variants")
        .select("id, sku, name, price_minor, currency, status, stock_quantity, product_id, products(name, slug, status, is_published)")
        .order("sku", { ascending: true })
        .abortSignal(signal),
    ]));

    const rawVariants = (variantsRes.data ?? []) as Array<{
      id: string;
      sku: string;
      name: string;
      price_minor: number;
      currency: string;
      status: Database["public"]["Enums"]["product_status"];
      stock_quantity: number | null;
      product_id: string;
      products: {
        name: string;
        slug: string;
        status: Database["public"]["Enums"]["product_status"];
        is_published: boolean;
      } | null;
    }>;

    const variants: EconomicsVariantItem[] = rawVariants.map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      price_minor: row.price_minor,
      currency: row.currency,
      status: row.status,
      stock_quantity: row.stock_quantity,
      product_id: row.product_id,
      product_name: row.products?.name ?? "Unknown product",
      product_slug: row.products?.slug ?? "",
      product_status: row.products?.status ?? "available",
      product_published: row.products?.is_published ?? false,
    }));

    if (
      (suppliersRes.error && isMissingEconomicsTableError(suppliersRes.error)) ||
      (economicsRes.error && isMissingEconomicsTableError(economicsRes.error))
    ) {
      return {
        suppliers: [] as SupplierRow[],
        economics: [] as VariantUnitEconomicsRow[],
        variants,
        tableReady: false,
      };
    }

    if (suppliersRes.error) throw new Error("Could not load supplier register");
    if (economicsRes.error) throw new Error("Could not load variant unit economics");
    if (variantsRes.error) throw new Error("Could not load catalog variants");

    return {
      suppliers: (suppliersRes.data ?? []) as SupplierRow[],
      economics: (economicsRes.data ?? []) as VariantUnitEconomicsRow[],
      variants,
      tableReady: true,
    };
  });

const saveSupplierSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: customerText(120).pipe(z.string().min(2)),
  status: z.enum(SUPPLIER_STATUSES).default("active"),
  contactChannel: nullableCustomerText(200),
  regionFocus: z.enum(SUPPLIER_REGION_FOCUSES).default("both"),
  settlementCurrency: z.enum(ECONOMICS_CURRENCIES).default("NPR"),
  leadTimeNote: nullableCustomerText(200, { multiline: true }),
  requiresCustomerCredentials: z.boolean().default(false),
  notes: nullableCustomerText(1000, { multiline: true }),
});

export const saveSupplier = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => saveSupplierSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const validated = validateSupplierInput(data);
    if (!validated.ok) throw new Error(validated.error);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const isUpdate = Boolean(validated.data.id);
    const now = new Date().toISOString();

    const payload = {
      name: validated.data.name,
      status: validated.data.status,
      contact_channel: validated.data.contact_channel,
      region_focus: validated.data.region_focus,
      settlement_currency: validated.data.settlement_currency,
      lead_time_note: validated.data.lead_time_note,
      requires_customer_credentials: false as const,
      notes: validated.data.notes,
      updated_at: now,
    };

    const query = isUpdate
      ? supabaseAdmin
          .from("suppliers")
          .update(payload)
          .eq("id", validated.data.id!)
          .select("id, name, status, contact_channel, region_focus, settlement_currency, lead_time_note, requires_customer_credentials, notes, created_at, updated_at")
          .single()
      : supabaseAdmin
          .from("suppliers")
          .insert(payload)
          .select("id, name, status, contact_channel, region_focus, settlement_currency, lead_time_note, requires_customer_credentials, notes, created_at, updated_at")
          .single();

    const { data: saved, error } = await query;
    if (error) {
      if (isMissingEconomicsTableError(error)) {
        throw new Error("Supplier register table is not yet migrated on this database.");
      }
      throw new Error("Could not save supplier");
    }

    const verb = isUpdate ? "Updated" : "Created";
    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: (context as Ctx).userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: isUpdate ? "supplier.update" : "supplier.create",
      entityType: "supplier",
      entityId: saved.id,
      summary: verb + " supplier " + saved.name + " (" + saved.status + ")",
      metadata: {
        status: saved.status,
        region_focus: saved.region_focus,
        settlement_currency: saved.settlement_currency,
      },
    });

    return saved as SupplierRow;
  });

export const archiveSupplier = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: archived, error } = await supabaseAdmin
      .from("suppliers")
      .update({ status: "archived", updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .select("id, name, status")
      .single();

    if (error) {
      if (isMissingEconomicsTableError(error)) {
        throw new Error("Supplier register table is not yet migrated on this database.");
      }
      throw new Error("Could not archive supplier");
    }

    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: (context as Ctx).userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "supplier.archive",
      entityType: "supplier",
      entityId: archived.id,
      summary: "Archived supplier " + archived.name,
      metadata: { status: archived.status },
    });

    return { ok: true, id: archived.id };
  });

const saveUnitEconomicsSchema = z.object({
  variantId: z.string().uuid(),
  supplierId: z.string().uuid().optional().nullable(),
  supplierSku: nullableCustomerText(80),
  costAmount: z.number().finite().min(0).max(100_000_000),
  costCurrency: z.enum(ECONOMICS_CURRENCIES).default("NPR"),
  fxRateToNpr: z.number().finite().positive().max(100_000).default(1),
  fxBufferPct: z.number().finite().min(0).max(50).default(2),
  paymentFeePct: z.number().finite().min(0).max(50).default(0),
  fixedFeeNpr: z.number().finite().min(0).max(10_000_000).default(0),
  notes: nullableCustomerText(500, { multiline: true }),
});

export const saveVariantUnitEconomics = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((d: unknown) => saveUnitEconomicsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const validated = validateUnitEconomicsInput(data);
    if (!validated.ok) throw new Error(validated.error);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const payload = {
      ...validated.data,
      updated_at: new Date().toISOString(),
    };

    const { data: saved, error } = await supabaseAdmin
      .from("variant_unit_economics")
      .upsert(payload, { onConflict: "variant_id" })
      .select("id, variant_id, supplier_id, supplier_sku, cost_amount, cost_currency, fx_rate_to_npr, fx_buffer_pct, payment_fee_pct, fixed_fee_npr, notes, created_at, updated_at")
      .single();

    if (error) {
      if (isMissingEconomicsTableError(error)) {
        throw new Error("Unit economics table is not yet migrated on this database.");
      }
      throw new Error("Could not save variant unit economics");
    }

    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: (context as Ctx).userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "unit_economics.update",
      entityType: "unit_economics",
      entityId: saved.variant_id,
      summary: "Updated unit economics for variant " + saved.variant_id + " (" + saved.cost_amount + " " + saved.cost_currency + ")",
      metadata: {
        supplier_id: saved.supplier_id,
        cost_amount: saved.cost_amount,
        cost_currency: saved.cost_currency,
        fx_rate_to_npr: saved.fx_rate_to_npr,
        fx_buffer_pct: saved.fx_buffer_pct,
        payment_fee_pct: saved.payment_fee_pct,
        fixed_fee_npr: saved.fixed_fee_npr,
      },
    });

    return saved as VariantUnitEconomicsRow;
  });

export interface OrderDisputeRow {
  id: string;
  order_id: string;
  order_number: string | null;
  order_status: string | null;
  order_currency: string | null;
  order_total_minor: number | null;
  dispute_type: DisputeType;
  status: DisputeStatus;
  reason: string;
  resolution_note: string | null;
  refund_reference: string | null;
  refund_amount: number | null;
  refund_currency: DisputeCurrency | null;
  opened_by_user_id: string | null;
  resolved_by_user_id: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DisputeOrderOption {
  id: string;
  order_number: string;
  status: string;
  currency: string;
  total_minor: number;
  created_at: string;
}

export const listOrderDisputes = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        status: z.enum(DISPUTE_STATUSES).optional(),
      })
      .optional()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: orderRows, error: ordersError } = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select("id, order_number, status, currency, total_minor, created_at")
      .order("created_at", { ascending: false })
      .limit(200)
      .abortSignal(signal));
    if (ordersError) {
      throw new Error("Could not load orders for disputes");
    }
    const orders: DisputeOrderOption[] = (orderRows ?? []).map((row) => ({
      id: row.id,
      order_number: row.order_number,
      status: row.status as string,
      currency: row.currency,
      total_minor: row.total_minor,
      created_at: row.created_at,
    }));
    const orderById = new Map(orders.map((order) => [order.id, order]));

    let query = supabaseAdmin
      .from("order_disputes")
      .select("id, order_id, dispute_type, status, reason, resolution_note, refund_reference, refund_amount, refund_currency, opened_by_user_id, resolved_by_user_id, resolved_at, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (data?.status) {
      query = query.eq("status", data.status);
    }

    const disputeQuery = query;
    const { data: disputeRows, error: disputeError } = await withDbTimeout((signal) => disputeQuery.abortSignal(signal));
    if (disputeError) {
      if (isMissingDisputesTableError(disputeError)) {
        return {
          tableReady: false,
          disputes: [] as OrderDisputeRow[],
          orders,
        };
      }
      throw new Error("Could not load order disputes");
    }

    const disputes: OrderDisputeRow[] = (disputeRows ?? []).map((row) => {
      const linked = orderById.get(row.order_id);
      return {
        id: row.id,
        order_id: row.order_id,
        order_number: linked?.order_number ?? null,
        order_status: linked?.status ?? null,
        order_currency: linked?.currency ?? null,
        order_total_minor: linked?.total_minor ?? null,
        dispute_type: row.dispute_type as DisputeType,
        status: row.status as DisputeStatus,
        reason: row.reason,
        resolution_note: row.resolution_note,
        refund_reference: row.refund_reference,
        refund_amount: row.refund_amount !== null ? Number(row.refund_amount) : null,
        refund_currency: (row.refund_currency as DisputeCurrency | null) ?? null,
        opened_by_user_id: row.opened_by_user_id,
        resolved_by_user_id: row.resolved_by_user_id,
        resolved_at: row.resolved_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });

    return {
      tableReady: true,
      disputes,
      orders,
    };
  });

export const createOrderDispute = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        order_id: z.string().uuid(),
        dispute_type: z.enum(DISPUTE_TYPES),
        reason: customerText(1000, { multiline: true }).pipe(z.string().min(5)),
        refund_amount: z.number().finite().min(0).max(MAX_DISPUTE_REFUND_AMOUNT).nullable().optional(),
        refund_currency: z.enum(DISPUTE_CURRENCIES).nullable().optional(),
        refund_reference: nullableCustomerText(120),
        resolution_note: nullableCustomerText(1000, { multiline: true }),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const validated = validateDisputeInput({
      disputeType: data.dispute_type,
      reason: data.reason,
      status: "open",
      resolutionNote: data.resolution_note ?? null,
      refundReference: data.refund_reference ?? null,
      refundAmount: data.refund_amount ?? null,
      refundCurrency: data.refund_currency ?? null,
    });
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error: orderError } = await withDbTimeout((signal) => supabaseAdmin
      .from("orders")
      .select("id, order_number, status, currency, total_minor")
      .eq("id", data.order_id)
      .abortSignal(signal)
      .maybeSingle());
    if (orderError) throw new Error("Could not verify linked order");
    if (!order) throw new Error("Order not found");

    const now = new Date().toISOString();
    const { data: saved, error } = await supabaseAdmin
      .from("order_disputes")
      .insert({
        order_id: order.id,
        dispute_type: validated.value.disputeType,
        status: "open",
        reason: validated.value.reason,
        resolution_note: validated.value.resolutionNote,
        refund_reference: validated.value.refundReference,
        refund_amount: validated.value.refundAmount,
        refund_currency: validated.value.refundCurrency,
        opened_by_user_id: (context as Ctx).userId,
        created_at: now,
        updated_at: now,
      })
      .select("id, order_id, dispute_type, status, reason, resolution_note, refund_reference, refund_amount, refund_currency, opened_by_user_id, resolved_by_user_id, resolved_at, created_at, updated_at")
      .single();

    if (error) {
      if (isMissingDisputesTableError(error)) {
        throw new Error("Order disputes table is not yet migrated on this database.");
      }
      throw new Error("Could not create order dispute");
    }

    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: (context as Ctx).userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "dispute.create",
      entityType: "dispute",
      entityId: saved.id,
      summary: "Opened " + saved.dispute_type + " dispute for order " + order.order_number,
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        dispute_type: saved.dispute_type,
        status: saved.status,
        refund_amount: saved.refund_amount,
        refund_currency: saved.refund_currency,
      },
    });

    return {
      ...saved,
      order_number: order.order_number,
      order_status: order.status as string,
      order_currency: order.currency,
      order_total_minor: order.total_minor,
      dispute_type: saved.dispute_type as DisputeType,
      status: saved.status as DisputeStatus,
      refund_amount: saved.refund_amount !== null ? Number(saved.refund_amount) : null,
      refund_currency: (saved.refund_currency as DisputeCurrency | null) ?? null,
    } as OrderDisputeRow;
  });

export const updateOrderDispute = createServerFn({ method: "POST" })
  .middleware([safeAdminServerErrors, requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(DISPUTE_STATUSES),
        resolution_note: nullableCustomerText(1000, { multiline: true }),
        refund_reference: nullableCustomerText(120),
        refund_amount: z.number().finite().min(0).max(MAX_DISPUTE_REFUND_AMOUNT).nullable().optional(),
        refund_currency: z.enum(DISPUTE_CURRENCIES).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: existing, error: fetchError } = await withDbTimeout((signal) => supabaseAdmin
      .from("order_disputes")
      .select("id, order_id, dispute_type, status, reason, resolution_note, refund_reference, refund_amount, refund_currency, resolved_by_user_id, resolved_at")
      .eq("id", data.id)
      .abortSignal(signal)
      .maybeSingle());

    if (fetchError) {
      if (isMissingDisputesTableError(fetchError)) {
        throw new Error("Order disputes table is not yet migrated on this database.");
      }
      throw new Error("Could not load dispute");
    }
    if (!existing) {
      throw new Error("Dispute not found");
    }

    if (!canTransitionDisputeStatus(existing.status, data.status)) {
      throw new Error("Cannot change dispute status from " + existing.status + " to " + data.status + ".");
    }

    const validated = validateDisputeInput({
      disputeType: existing.dispute_type,
      reason: existing.reason,
      status: data.status,
      resolutionNote: data.resolution_note !== undefined ? data.resolution_note : existing.resolution_note,
      refundReference: data.refund_reference !== undefined ? data.refund_reference : existing.refund_reference,
      refundAmount: data.refund_amount !== undefined ? data.refund_amount : (existing.refund_amount !== null ? Number(existing.refund_amount) : null),
      refundCurrency: data.refund_currency !== undefined ? data.refund_currency : existing.refund_currency,
    });
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const now = new Date().toISOString();
    const resolved = isResolvedDisputeStatus(validated.value.status);
    const { data: saved, error: updateError } = await supabaseAdmin
      .from("order_disputes")
      .update({
        status: validated.value.status,
        resolution_note: validated.value.resolutionNote,
        refund_reference: validated.value.refundReference,
        refund_amount: validated.value.refundAmount,
        refund_currency: validated.value.refundCurrency,
        resolved_by_user_id: resolved ? (context as Ctx).userId : null,
        resolved_at: resolved ? (existing.resolved_at ?? now) : null,
        updated_at: now,
      })
      .eq("id", existing.id)
      .select("id, order_id, dispute_type, status, reason, resolution_note, refund_reference, refund_amount, refund_currency, opened_by_user_id, resolved_by_user_id, resolved_at, created_at, updated_at")
      .single();

    if (updateError) {
      if (isMissingDisputesTableError(updateError)) {
        throw new Error("Order disputes table is not yet migrated on this database.");
      }
      throw new Error("Could not update order dispute");
    }

    await recordAdminAuditLog(supabaseAdmin, {
      actorUserId: (context as Ctx).userId,
      actorEmail: getAuditActorEmail((context as Ctx).claims),
      action: "dispute.update",
      entityType: "dispute",
      entityId: saved.id,
      summary: "Updated dispute " + saved.id + " status from " + existing.status + " to " + saved.status,
      metadata: {
        order_id: saved.order_id,
        previous_status: existing.status,
        next_status: saved.status,
        refund_amount: saved.refund_amount,
        refund_currency: saved.refund_currency,
        has_refund_reference: Boolean(saved.refund_reference),
        has_resolution_note: Boolean(saved.resolution_note),
      },
    });

    return {
      ...saved,
      order_number: null,
      order_status: null,
      order_currency: null,
      order_total_minor: null,
      dispute_type: saved.dispute_type as DisputeType,
      status: saved.status as DisputeStatus,
      refund_amount: saved.refund_amount !== null ? Number(saved.refund_amount) : null,
      refund_currency: (saved.refund_currency as DisputeCurrency | null) ?? null,
    } as OrderDisputeRow;
  });
