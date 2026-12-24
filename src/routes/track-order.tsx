import { getGuestAccessToken, loadSupabaseClientIfSession } from "@/integrations/supabase/lazy-client";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { PackageSearch } from "lucide-react";
import { OrderLoading } from "@/components/order-loading";
import { OrderNextStep } from "@/components/order-next-step";
import { OrderTimelineReceipt } from "@/components/order-timeline-receipt";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { ORDER_NOTICE, ORDER_STEPS, orderStepIndex, orderStatusLabel, orderStatusTone, orderStatusToneClass, stepTime, formatMoney, SITE_URL, WHATSAPP_DISPLAY, whatsappLink, whatsappOrderSupportMessage } from "@/lib/format";
import { GIFT_CARD_PRICE_DISCLOSURE } from "@/lib/gift-card-pricing";
import { lookupOrder } from "@/lib/orders.functions";
import { reportOrderFlowError } from "@/lib/error-reporting";
import { isSupportedOrderReference, normalizeOrderReference } from "@/lib/order-reference";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";

import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";
import { inferOrderMarketJourney, type MarketJourney } from "@/lib/market-journeys";
import { ORDER_RECEIPT_SUMMARY, ORDER_TRACKING_TIMELINE, REFUND_NO_CREDENTIALS } from "@/lib/trust-copy";
import { formatDateOrFallback } from "@/lib/datetime";

export const Route = createFileRoute("/track-order")({
  validateSearch: (search: Record<string, unknown>): { order?: string } =>
    typeof search["order"] === "string" ? { order: search["order"] } : {},
  head: () => ({
    meta: [
      { title: "Track your MTDGC order | MTDGC" },
      {
        name: "description",
        content:
          "Check where your MTDGC order is. Send your order number with the email or phone number used on the order and we confirm the status.",
      },
      { property: "og:title", content: "Track your MTDGC order | MTDGC" },
      { property: "og:description", content:
          "Check where your MTDGC order is. Send your order number with the email or phone number used on the order and we confirm the status.",
      },
      { name: "twitter:title", content: "Track your MTDGC order | MTDGC" },
      { name: "twitter:description", content: "Check where your MTDGC order is. Send your order number with the email or phone number used on the order and we confirm the status." },
      { property: "og:url", content: `${SITE_URL}/track-order` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: canonicalLinks(`${SITE_URL}/track-order`),
    scripts: [
      pageLd("WebPage", "MTDGC Track order", "/track-order", "Track order from MTDGC, the digital marketplace for Nepal and Australia."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Track order", path: "/track-order" }]),
    ],
  }),
  component: TrackOrderPage,
});


type TrackField = "order" | "contact";
type TrackErrors = Partial<Record<TrackField, string>>;

type Found = { orderNumber: string; status: string; currency?: string | null; marketJourney?: MarketJourney; recipientName?: string | null; createdAt: string; totalMinor: number; items: { name: string; variantName: string; isGiftCard: boolean; quantity: number; unitPriceMinor: number; totalMinor: number }[]; events: { status: string; at: string }[] };

function TrackOrderPage() {
  const { order: initialOrder } = Route.useSearch();
  const [orderNumber, setOrderNumber] = useState(initialOrder ?? "");
  const [contact, setContact] = useState("");
  const [errors, setErrors] = useState<TrackErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [loading, setLoading] = useState(false);
  const orderRef = useRef<HTMLInputElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const lookupGuard = useRef(createSubmissionGuard());
  // Lookup sequence. Changing ?order= in the URL bumps it, so a lookup started for the previous order
  // number cannot show its result (or its error) under the new one.
  const lookupRequest = useRef(0);
  useEffect(() => {
    lookupRequest.current += 1;
    // Release the submit lock held by a lookup for the previous ?order=, so the button never stays stuck.
    lookupGuard.current.end();
    setOrderNumber(initialOrder ?? "");
    setFound(null);
    setErrors({});
    setFormError(null);
    setLoading(false);
    return () => {
      lookupRequest.current += 1;
    };
  }, [initialOrder]);
  const lookup = useServerFn(lookupOrder);

  // Editing a field clears its own inline error straight away; the other field keeps its error until edited.
  const clearFieldError = (field: TrackField) => {
    setFormError(null);
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading || lookupGuard.current.pending()) return;
    const order = normalizeOrderReference(orderNumber);
    const who = contact.trim();
    setFound(null);
    setFormError(null);
    const next: TrackErrors = {};
    if (!order) next.order = "Please enter your order number.";
    else if (!isSupportedOrderReference(order)) {
      next.order = "That order number does not look right. New MTDGC references start with MT followed by 32 hexadecimal characters. Older references are still accepted.";
    }
    if (!who) next.contact = "Please enter the email or phone number used on the order.";
    else {
      const digits = who.replace(/\D/g, "");
      const looksEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who);
      if (!looksEmail && (digits.length < 7 || digits.length > 15)) {
        next.contact = "Please enter a valid email address or a phone number of 7 to 15 digits.";
      }
    }
    setErrors(next);
    if (next.order || next.contact) {
      (next.order ? orderRef : contactRef).current?.focus();
      return;
    }
    // Show the cleaned order number (no spaces or leading #) so the customer sees what was checked.
    if (!lookupGuard.current.begin()) return;
    if (order !== orderNumber) setOrderNumber(order);
    const request = lookupRequest.current;
    // False once ?order= changed (or the page was left) while this lookup was running.
    const current = () => request === lookupRequest.current;
    setLoading(true);
    try {
      const bearer = await getGuestAccessToken();
      const result = await lookup({ data: { orderNumber: order, contact: who, bearer } });
      if (!current()) return;
      if (result.status === "found") setFound(result.order);
      else if (result.status === "rate_limited" || result.status === "unavailable") setFormError(result.message);
      else setFormError("We could not find an order with that number and contact. Please confirm both and try again, or contact us through the support page.");
    } catch (caught) {
      reportOrderFlowError("order_lookup", caught);
      if (current()) setFormError(customerFailureMessage(caught, "We could not check your order right now. Please try again shortly or contact us through the support page."));
    } finally {
      // A stale lookup must not release the lock or clear "Checking" for a newer lookup.
      if (current()) {
        lookupGuard.current.end();
        setLoading(false);
      }
    }
  };
  const current = found ? orderStepIndex(found.status) : -1;

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-4xl px-4 pb-28 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Track order" }]} />
        <PageHero
          variant="icon"
          icon={PackageSearch}
          eyebrow="Order status"
          title="Track your order"
          intro={<>
            Every MTDGC order gets a readable order number. Enter it with the email or phone number used on the order to
            see its current status. If you have an account, your orders also appear in your{" "}
            <Link to="/account" className="inline-flex min-h-11 items-center text-primary">account dashboard</Link>.
          </>}
        />
        <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">
          Where to find your order number: it is shown on the order confirmation screen right after you place an
          order. If you were signed in, it is also in your account.
        </p>

        <form onSubmit={submit} className="mt-6 grid gap-3 md:max-w-xl print:hidden" noValidate>
          <div>
            <label htmlFor="tracking-order-number" className="block">
              <span className="font-display text-xs text-muted-foreground">Order number</span>
              <input
                ref={orderRef}
                id="tracking-order-number"
                maxLength={48}
                aria-invalid={errors.order ? true : undefined}
                aria-describedby={errors.order ? "tracking-order-error" : formError ? "tracking-error" : undefined}
                value={orderNumber}
                onChange={(event) => {
                  setOrderNumber(event.target.value);
                  clearFieldError("order");
                }}
                onBlur={() => {
                  const clean = normalizeOrderReference(orderNumber);
                  if (clean && clean !== orderNumber) setOrderNumber(clean);
                }}
                placeholder="MT + 32 hex characters"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {errors.order && <p id="tracking-order-error" className="mt-1 text-sm text-destructive">{errors.order}</p>}
          </div>
          <div>
            <label htmlFor="tracking-contact" className="block">
              <span className="font-display text-xs text-muted-foreground">Email or phone number used on the order</span>
              <input
                ref={contactRef}
                id="tracking-contact"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={errors.contact ? true : undefined}
                aria-describedby={["tracking-contact-hint", errors.contact ? "tracking-contact-error" : "", formError ? "tracking-error" : ""].filter(Boolean).join(" ")}
                value={contact}
                onChange={(event) => {
                  setContact(event.target.value);
                  clearFieldError("contact");
                }}
                className="mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {errors.contact && <p id="tracking-contact-error" className="mt-1 text-sm text-destructive">{errors.contact}</p>}
          </div>
          <p id="tracking-contact-hint" className="text-sm text-muted-foreground">Enter the order number and either the email or the phone number you gave at checkout. Orders placed while signed in open from your account.</p>
          {(errors.order || errors.contact) && (
            <p role="alert" className="sr-only">Please check the highlighted fields.</p>
          )}
          {formError && <p id="tracking-error" role="alert" className="text-sm text-destructive">{formError}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={loading}>{loading ? "Checking" : "Check my order"}</Button>
            <Button asChild variant="outline"><Link to="/support">Contact support</Link></Button>
          </div>
          {whatsappLink() && (
            <p className="text-sm text-muted-foreground">
              Need help with this order?{" "}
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
        </form>

        {loading && <div className="md:max-w-xl"><OrderLoading label="Checking your order" /></div>}
        {found && (
          <section role="status" className="mt-8 rounded-lg border border-input bg-card p-4 md:max-w-xl">
            <h2 className="font-display text-lg font-medium">Order {found.orderNumber}</h2>
            <p className="text-xs text-muted-foreground">
              Placed {formatDateOrFallback(found.createdAt)} · {formatMoney(found.totalMinor, found.currency)} · Status: <span data-order-status-badge data-status-tone={orderStatusTone(found.status)} className={"inline-block rounded-full border px-2 py-0.5 font-display text-[11px] " + orderStatusToneClass(found.status)}>{orderStatusLabel(found.status)}</span>
            </p>
            <OrderNextStep status={found.status} currency={found.currency} />
            {(found.marketJourney ?? inferOrderMarketJourney({ currency: found.currency })) === "au_to_np_gift" && found.recipientName && (
              <div className="mt-3 rounded-lg border border-border bg-background/60 p-3 text-xs">
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Nepal gift recipient</p>
                <p className="mt-1 break-words font-display text-sm font-medium text-foreground">{found.recipientName}</p>
              </div>
            )}
            <ul className="mt-2 text-sm">
              {found.items.map((i) => (
                <li key={i.name + "-" + i.variantName}>
                  <p>{i.quantity} × {i.name}</p>
                  <p className="text-xs text-muted-foreground">{i.isGiftCard ? "Face value: " + i.variantName : i.variantName}</p>
                  {i.isGiftCard && <p className="text-xs text-muted-foreground">MTDGC selling price: {formatMoney(i.unitPriceMinor, found.currency)} each · Line total: {formatMoney(i.totalMinor, found.currency)}</p>}
                </li>
              ))}
            </ul>
            {found.items.some((item) => item.isGiftCard) && <p className="mt-2 text-xs text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
            <OrderTimelineReceipt order={{ ...found, customerContact: contact || null }} />
          </section>
        )}

        <section className="mt-12">
          <h2 className="font-display text-lg font-medium">{found ? "Where your order is" : "What each status means"}</h2>
          <ol className="mt-4 space-y-4">
            {found && ORDER_NOTICE[found.status] && <p className="text-sm">{ORDER_NOTICE[found.status]}</p>}
            {ORDER_STEPS.map(({ title, body }, index) => (
              <li key={title} className="flex gap-3" aria-current={index === current ? "step" : undefined}>
                <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full font-display text-xs ${index === current ? "bg-primary text-primary-foreground ring-2 ring-primary ring-offset-2" : index < current ? "bg-foreground text-background" : current >= 0 ? "bg-secondary text-muted-foreground" : "bg-foreground text-background"}`}>
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-display text-sm font-medium">{title}</h3>
                  <p className="mt-0.5 text-sm text-muted-foreground">{body}</p>
                  {found && index <= current && stepTime(index, found.events) && (
                    <p className="mt-0.5 font-display text-xs">{stepTime(index, found.events)}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm text-muted-foreground">
            Orders can also be cancelled, failed or refunded. If that happens we tell you why and what happens next.
          </p>
        </section>

        <section className="mt-10 print:hidden" aria-labelledby="timeline-receipt-help">
          <h2 id="timeline-receipt-help" className="font-display text-lg font-medium">Timeline and receipt</h2>
          <p className="mt-2 text-sm text-foreground/80">{ORDER_TRACKING_TIMELINE}</p>
          <p className="mt-2 text-sm text-foreground/80">{ORDER_RECEIPT_SUMMARY}</p>
        </section>

        <section className="mt-10 print:hidden" aria-labelledby="refund-help">
          <h2 id="refund-help" className="font-display text-lg font-medium">Refunds and order problems</h2>
          <p className="mt-2 text-sm text-foreground/80">
            To ask for a refund or report a problem, <Link to="/support" className="text-primary underline">contact support</Link> or
            message us on WhatsApp at {WHATSAPP_DISPLAY} with your order number and a short description of what went
            wrong. Our team reviews the request against the <Link to="/policies/refunds" className="text-primary underline">refund policy</Link> and
            the payment and delivery records for that order, then tells you the outcome.
          </p>
          <p className="mt-2 text-sm text-foreground/80">{REFUND_NO_CREDENTIALS}</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
