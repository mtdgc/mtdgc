import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";

import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { getGuestAccessToken, loadSupabaseClientIfSession } from "@/integrations/supabase/lazy-client";
import { formatMoney, orderStatusLabel, orderStatusTone, orderStatusToneClass, whatsappLink, whatsappOrderSupportMessage, SITE_URL } from "@/lib/format";
import { GIFT_CARD_PRICE_DISCLOSURE } from "@/lib/gift-card-pricing";
import { getOrderForViewer, getPaymentSettings } from "@/lib/orders.functions";
import { PaymentProofForm } from "@/components/payment-proof-form";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { OrderLoading } from "@/components/order-loading";
import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import { safeStorageGetEither } from "@/lib/safe-storage";
import { ORDER_RETRY_FAILED_STATUS, RETRYING_STATUS } from "@/lib/customer-safe-errors";
import { OrderNextStep } from "@/components/order-next-step";
import { OrderTimelineReceipt } from "@/components/order-timeline-receipt";
import { PayIdInstructions } from "@/components/payid-instructions";
import { NepalPaymentInstructions } from "@/components/copy-button";
import { MISSING_PAYMENT_DETAILS } from "@/lib/customer-copy";
import { payIdConfig } from "@/lib/payments";
import { getMarketJourneyMeta, inferOrderMarketJourney, type MarketJourney } from "@/lib/market-journeys";
import { normalizeOrderReference } from "@/lib/order-reference";
import {
  ORDER_UNLOCK_NOT_VERIFIED_MESSAGE,
  orderPageStatusAnnouncement,
  validateOrderUnlockContact,
  type OrderPageState,
} from "@/lib/order-unlock-form";
import { formatDateTimeOrFallback } from "@/lib/datetime";

export const Route = createFileRoute("/order/$orderNumber")({
  head: ({ params }) => ({
    meta: [
      { title: "Your order | MTDGC" },
      { name: "description", content: "View the status of your MTDGC order." },
      { property: "og:title", content: "Your order | MTDGC" },
      { property: "og:description", content: "View the status of your MTDGC order." },
      { name: "twitter:title", content: "Your order | MTDGC"  },
      { name: "twitter:description", content: "View the status of your MTDGC order."  },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: canonicalLinks(`${SITE_URL}/order/${encodeURIComponent(normalizeOrderReference(params.orderNumber))}`),
  }),
  component: OrderPage,
});

type Found = {
  orderNumber: string;
  status: string;
  currency?: string | null;
  marketJourney?: MarketJourney;
  recipientName?: string | null;
  recipientContact?: string | null;
  giftNote?: string | null;
  createdAt: string;
  totalMinor: number;
  items: { name: string; variantName: string; isGiftCard: boolean; quantity: number; unitPriceMinor: number; totalMinor: number }[];
  events?: { status: string; at: string }[];
};

function OrderPage() {
  const params = Route.useParams();
  // Accept pasted or lower-case references such as /order/mt123456 or /order/%23mt123456 and work with MT123456.
  const orderNumber = normalizeOrderReference(params.orderNumber);
  const fetchOrder = useServerFn(getOrderForViewer);
  const [order, setOrder] = useState<Found | null>(null);
  const [state, setState] = useState<OrderPageState>("loading");
  const [contact, setContact] = useState("");
  const [contactError, setContactError] = useState("");
  const [busy, setBusy] = useState(false);
  // True while the customer is retrying from the unavailable fallback. The fallback and its Retry button
  // stay mounted during the retry, so keyboard focus stays on the button instead of dropping to <body>.
  const [retrying, setRetrying] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const contactInput = useRef<HTMLInputElement>(null);
  const unavailableHeading = useRef<HTMLHeadingElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  // True once the customer has submitted the unlock form or pressed Try again; only then may the
  // unavailable fallback take focus, so the initial page load never steals focus.
  const userActed = useRef(false);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const unlockGuard = useRef(createSubmissionGuard());
  const retryGuard = useRef(createSubmissionGuard());
  // Request sequence for this order. Moving to another order number (or leaving the page) bumps it, so a
  // slow earlier response can never replace the order now in the address bar.
  const orderRequest = useRef(0);
  // Same idea for the Nepal payment details, so a slow earlier load cannot overwrite a newer Retry.
  const nepalRequest = useRef(0);
  // Nepal (NPR) QR or bank details, loaded only once a pending NPR order is visible, so a customer who
  // returns to the order page later still sees how to pay instead of being sent to support.
  const loadPaymentSettings = useServerFn(getPaymentSettings);
  const [nepalPay, setNepalPay] = useState<Awaited<ReturnType<typeof getPaymentSettings>> | { configured: false; unavailable: true } | null>(null);
  const needsNepalPaymentDetails = state === "found" && order?.status === "pending_payment" && order.currency !== "AUD";

  async function refreshNepalPay() {
    const id = ++nepalRequest.current;
    let result: Awaited<ReturnType<typeof getPaymentSettings>> | { configured: false; unavailable: true };
    try {
      result = await loadPaymentSettings();
    } catch {
      result = { configured: false, unavailable: true };
    }
    if (id !== nepalRequest.current) return;
    setNepalPay(result);
  }

  useEffect(() => {
    if (needsNepalPaymentDetails && nepalPay === null) void refreshNepalPay();
    // refreshNepalPay only calls stable setters and the server function.
  }, [needsNepalPaymentDetails]); // eslint-disable-line react-hooks/exhaustive-deps

  async function load(withContact?: string, request: number = orderRequest.current): Promise<OrderPageState> {
    // False once the page moved to another order number or unmounted while this request was running.
    const current = () => request === orderRequest.current;
    let next: OrderPageState;
    try {
      const key = `mtdgc-order-${orderNumber}`;
      const accessToken: string | undefined = safeStorageGetEither(key) ?? undefined;
      const bearer = await getGuestAccessToken();
      const res = await fetchOrder({ data: { orderNumber, accessToken, contact: withContact, bearer } });
      if (res.status === "found") { setOrder(res.order); next = "found"; }
      else if (res.status === "rate_limited") next = "limited";
      else if (res.status === "unavailable") next = "unavailable";
      else {
        // After a submitted contact that did not unlock the order, explain why the form is still shown.
        if (withContact && current()) setContactError(ORDER_UNLOCK_NOT_VERIFIED_MESSAGE);
        next = "locked";
      }
    } catch {
      // Network failures, rejected input or unexpected server errors fall back to the support state
      // instead of leaving the page stuck on "Loading your order" or raising an uncaught error.
      next = "unavailable";
    }
    // A stale response belongs to a previous order number; drop it instead of showing the wrong order.
    if (!current()) return next;
    setState(next);
    return next;
  }

  async function retryUnavailable() {
    if (retrying || !retryGuard.current.begin()) return;
    const request = orderRequest.current;
    setRetrying(true);
    try {
    setRetryStatus(RETRYING_STATUS);
    const next = await load(contact || undefined, request);
    if (request !== orderRequest.current) return;
    setRetrying(false);
    setRetryStatus(next === "unavailable" ? ORDER_RETRY_FAILED_STATUS : "");
    // A successful retry replaces the fallback, so move focus to the page heading instead of <body>.
    if (next !== "unavailable") window.setTimeout(() => pageHeading.current?.focus(), 0);
    } finally {
      retryGuard.current.end();
    }
  }

  useEffect(() => {
    const request = ++orderRequest.current;
    // The same page component is reused when only the order number in the URL changes, so start the new
    // order from a clean loading state instead of leaving the previous order (or its contact error) on screen.
    setOrder(null);
    setState("loading");
    setContactError("");
    setRetrying(false);
    setRetryStatus("");
    nepalRequest.current += 1;
    setNepalPay(null);
    void load(undefined, request);
    void (async () => {
      try {
        // Guests with only an order access token skip Supabase JS; signed-in owners still get their contact prefilled.
        const supabase = await loadSupabaseClientIfSession();
        if (!supabase) return;
        const { data } = await supabase.auth.getUser();
        if (!data.user) return;
        const { data: p } = await supabase.from("profiles").select("phone, delivery_email").eq("id", data.user.id).maybeSingle();
        const pre = p?.phone || p?.delivery_email || data.user.email || "";
        if (pre && request === orderRequest.current) setContact((c) => c || pre);
      } catch {
        // Prefill is optional; a failed profile read must not raise an unhandled rejection.
      }
    })();
    return () => {
      // Leaving the page, or switching order number, makes every response still in flight stale.
      orderRequest.current += 1;
      nepalRequest.current += 1;
    };
  }, [orderNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state === "unavailable" && userActed.current) {
      userActed.current = false;
      unavailableHeading.current?.focus();
    } else if (state === "locked" && contactError) {
      contactInput.current?.focus();
    }
  }, [state, contactError]);

  async function submitUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (busy || unlockGuard.current.pending()) return;
    const problem = validateOrderUnlockContact(contact);
    if (problem) {
      setContactError(problem);
      contactInput.current?.focus();
      return;
    }
    if (!unlockGuard.current.begin()) return;
    setContactError("");
    userActed.current = true;
    setBusy(true);
    try {
      await load(contact);
    } finally {
      unlockGuard.current.end();
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-2xl px-4 pb-28 pt-8 focus:outline-none">
        <h1 ref={pageHeading} tabIndex={-1} className="font-display text-2xl font-medium break-words focus:outline-none">{orderNumber ? `Order ${orderNumber}` : "Your order"}</h1>
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{orderPageStatusAnnouncement(state)}</p>
        {state === "loading" && <OrderLoading />}
        {(state === "locked" || state === "limited") && (
          <form
            className="mt-5 space-y-3 rounded-lg border border-input bg-card p-5"
            onSubmit={submitUnlock}
            noValidate
          >
            <p className="text-sm">Enter the mobile number or email you used when ordering to view this order.</p>
            {state === "limited" && <p className="text-sm text-destructive">Too many attempts. Please wait a few minutes and try again.</p>}
            <div className="space-y-1">
              <label htmlFor="order-contact" className="block font-display text-sm">Mobile number or email</label>
              <input
                ref={contactInput}
                id="order-contact"
                name="contact"
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  // Editing the field clears its error straight away; View order still validates.
                  if (contactError) setContactError("");
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={120}
                aria-invalid={contactError ? true : undefined}
                aria-describedby={contactError ? "order-contact-error" : undefined}
                className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm aria-[invalid=true]:border-destructive"
              />
              {/* Not role="alert": the invalid input takes focus and aria-describedby reads this error once, and the page-level polite status region announces state changes, so the error is never announced twice. */}
              {contactError && <p id="order-contact-error" className="text-sm text-destructive">{contactError}</p>}
            </div>
            <Button type="submit" className="min-h-11" disabled={busy}>{busy ? "Checking" : "View order"}</Button>
          </form>
        )}
        {state === "unavailable" && (
          <section aria-labelledby="order-unavailable-heading" className="mt-5 space-y-3 rounded-lg border border-input bg-card p-5 text-sm">
            <h2 ref={unavailableHeading} id="order-unavailable-heading" tabIndex={-1} className="font-display text-base font-medium focus:outline-none">Order details unavailable</h2>
            <p>We could not load this order right now. Please try again in a few minutes, or contact support with your order number.</p>
            <div className="flex flex-wrap gap-2 print:hidden">
              <FocusSafeRetryButton retrying={retrying} onRetry={() => { void retryUnavailable(); }} statusId="order-retry-status" label="Try again" />
              <Button asChild variant="outline" className="min-h-11"><Link to="/track-order" search={orderNumber ? { order: orderNumber } : {}}>{orderNumber ? "Track this order" : "Track an order"}</Link></Button>
              <Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button>
            </div>
            <RetryStatus id="order-retry-status" message={retryStatus} />
            {whatsappLink() && (
              <p className="text-sm text-muted-foreground print:hidden">
                <a
                  href={whatsappLink(whatsappOrderSupportMessage(orderNumber))!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  Message our support team on WhatsApp.
                </a>
              </p>
            )}
          </section>
        )}
        {state === "found" && order && (
          <section className="mt-5 rounded-lg border border-input bg-card p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-2 font-display">Status: <span data-order-status-badge data-status-tone={orderStatusTone(order.status)} className={"rounded-full border px-2.5 py-0.5 text-xs font-medium " + orderStatusToneClass(order.status)}>{orderStatusLabel(order.status)}</span></p>
              <span className="rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-foreground">
                {getMarketJourneyMeta(order.marketJourney ?? inferOrderMarketJourney({ currency: order.currency })).shortBadge}
              </span>
            </div>
            <OrderNextStep status={order.status} currency={order.currency} />
            <p className="mt-1 text-muted-foreground">Placed {formatDateTimeOrFallback(order.createdAt)}</p>
            {(order.marketJourney ?? inferOrderMarketJourney({ currency: order.currency })) === "au_to_np_gift" && (order.recipientName || order.recipientContact) && (
              <div className="mt-3 rounded-lg border border-border bg-background/60 p-3 text-xs">
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Nepal gift recipient</p>
                {order.recipientName && <p className="mt-1 break-words font-display text-sm font-medium text-foreground">{order.recipientName}</p>}
                {order.recipientContact && <p className="break-words text-muted-foreground">{order.recipientContact}</p>}
                {order.giftNote && <p className="mt-1 break-words italic text-foreground">"{order.giftNote}"</p>}
              </div>
            )}
            <ul className="mt-3 space-y-1">
              {order.items.map((i) => (
                <li key={i.name + "-" + i.variantName}>
                  <p>{i.quantity} × {i.name}</p>
                  <p className="text-xs text-muted-foreground">{i.isGiftCard ? "Face value: " + i.variantName : i.variantName}</p>
                  <p className="text-xs">{i.isGiftCard ? "MTDGC selling price: " + formatMoney(i.unitPriceMinor, order.currency) + " each · " : ""}Line total: {formatMoney(i.totalMinor, order.currency)}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 font-display">Total: {formatMoney(order.totalMinor, order.currency)}</p>
            {order.items.some((item) => item.isGiftCard) && <p className="mt-2 text-xs text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
            <OrderTimelineReceipt order={{ ...order, customerContact: contact || null }} />
            <Button asChild variant="outline" className="mt-4 min-h-11 print:hidden">
              <Link to="/track-order" search={{ order: order.orderNumber }}>Track this order</Link>
            </Button>
            {order.status === "pending_payment" && (() => {
              const payId = payIdConfig();
              if (order.currency === "AUD") {
                return (
                  <>
                    {payId.enabled ? (
                      <div className="mt-3 rounded-xl border border-border bg-background/40 p-4">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Pay {formatMoney(order.totalMinor, "AUD")} by PayID</p>
                        <PayIdInstructions payId={payId.payId} accountName={payId.accountName} totalMinor={order.totalMinor} orderNumber={order.orderNumber} />
                      </div>
                    ) : (
                      <p className="mt-3">PayID is coming soon and is not open yet. Do not pay: contact support with your order number.</p>
                    )}
                    <PaymentProofForm key={order.orderNumber} orderNumber={order.orderNumber} />
                  </>
                );
              }
              return (
                <>
                  <div className="mt-3 rounded-xl border border-border bg-background/40 p-4">
                    <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Pay {formatMoney(order.totalMinor, order.currency)} by QR or bank transfer</p>
                    {nepalPay === null ? (
                      <p role="status" className="mt-2 text-muted-foreground">Loading payment details.</p>
                    ) : nepalPay.configured ? (
                      <NepalPaymentInstructions details={nepalPay} amountLabel={formatMoney(order.totalMinor, order.currency)} />
                    ) : "unavailable" in nepalPay && nepalPay.unavailable ? (
                      <div className="mt-2 space-y-2">
                        <p role="status">Payment details could not be loaded right now. Do not pay yet: retry, or contact support with your order number and we will confirm how to pay.</p>
                        <Button type="button" variant="outline" className="min-h-11 print:hidden" onClick={() => { setNepalPay(null); void refreshNepalPay(); }}>Retry</Button>
                      </div>
                    ) : (
                      <p className="mt-2">{MISSING_PAYMENT_DETAILS}</p>
                    )}
                  </div>
                  <PaymentProofForm key={order.orderNumber} orderNumber={order.orderNumber} />
                </>
              );
            })()}
            <p className="mt-4 text-xs text-muted-foreground print:hidden">Questions? <Link to="/support" className="inline-flex min-h-11 items-center text-primary underline">Contact support</Link>.</p>
            {whatsappLink() && (
              <p className="text-sm text-muted-foreground print:hidden">
                Need help with this order?{" "}
                <a
                  href={whatsappLink(whatsappOrderSupportMessage(order.orderNumber))!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  Message our support team on WhatsApp.
                </a>
              </p>
            )}
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
