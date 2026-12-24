import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { contactKind } from "@/lib/product-help";
import { orderDetailInputAttrs } from "@/lib/order-detail-input";
import { validateCheckoutContact } from "@/lib/customer-contact";
import { GIFT_CARD_PRICE_DISCLOSURE, isGiftCardCategory } from "@/lib/gift-card-pricing";

import { getGuestAccessToken, loadSupabaseClientIfSession } from "@/integrations/supabase/lazy-client";
import { getPaymentSettings, placeOrder } from "@/lib/orders.functions";
import { CHECKOUT_SLOW_ORDER_MESSAGE, checkoutErrorMessage } from "@/lib/checkout-error";
import { UI_WRITE_TIMEOUT_MS } from "@/lib/ui-timeout";
import { restoreCheckoutContact } from "@/lib/checkout-contact-restore";
import { safeStorageGetJson, safeStorageRemove, safeStorageSet } from "@/lib/safe-storage";
import { clearEditedCheckoutFieldError, revalidateCheckoutFieldOnBlur } from "@/lib/checkout-field-errors";
import { reportOrderFlowError } from "@/lib/error-reporting";
import { PaymentProofForm } from "@/components/payment-proof-form";
import { SafeImage } from "@/components/safe-image";
import { TopupWarning } from "@/components/topup-warning";
import { isTopup, validateProductIdentifier } from "@/lib/topup-details";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useCart, type CartLine } from "@/lib/cart";
import {
  ORDER_DETAILS_CONFIRMATION_REQUIRED_MESSAGE,
  requiresOrderDetailsConfirmation,
} from "@/lib/order-confirmation";
import { formatMoney, SITE_URL } from "@/lib/format";
import { cartCurrency, lineCurrency, UNPAID_ORDER_EXPIRY_NOTICE } from "@/lib/checkout-region";
import { MixedCartRecovery } from "@/components/mixed-cart-recovery";
import {
  defaultJourneyForCurrency,
  getMarketJourneyMeta,
  GIFT_RECIPIENT_SAFETY_NOTE,
  MARKET_JOURNEY_LIST,
  validateGiftRecipient,
  type MarketJourney,
} from "@/lib/market-journeys";
import { MIXED_CURRENCY_MESSAGE } from "@/lib/checkout-error";
import { CUSTOMER_CREDENTIAL_WARNING } from "@/lib/supplier-safety";
import { MISSING_PAYMENT_DETAILS } from "@/lib/customer-copy";
import { enabledProviders, isPayIdEnabled, payIdConfig, providersFor, type PaymentCurrency } from "@/lib/payments";
import { checkoutMetaDescription } from "@/lib/meta-descriptions";
import { Check, ChevronDown, Lock, QrCode, ShieldCheck, Wallet } from "lucide-react";
import { PayIdInstructions } from "@/components/payid-instructions";
import { NepalPaymentInstructions } from "@/components/copy-button";

export const Route = createFileRoute("/checkout")({
  head: () => ({
    meta: [
      { title: "Checkout | MTDGC" },
      { name: "description", content: checkoutMetaDescription(isPayIdEnabled()) },
      { property: "og:title", content: "Checkout | MTDGC" },
      { property: "og:description", content: checkoutMetaDescription(isPayIdEnabled()) },
      { name: "twitter:title", content: "Checkout | MTDGC"  },
      { name: "twitter:description", content: checkoutMetaDescription(isPayIdEnabled())  },
      { property: "og:url", content: `${SITE_URL}/checkout` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: canonicalLinks(`${SITE_URL}/checkout`),
  }),
  component: CheckoutPage,
});

const STEPS = ["Your details", "Payment", "Review"] as const;
const inputCls = "mt-1 h-11 w-full rounded-lg border bg-background/60 px-3 font-display text-[15px] outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20";

type Errors = Record<string, string>;
type CheckoutLine = Pick<CartLine, "sku" | "productName" | "variantName" | "priceMinor" | "image" | "categorySlug" | "quantity" | "currency">;

const CONTACT_KEY = "mtdgc-checkout-contact";

// Declared at module scope so React keeps the same component type between renders.
// Declaring these inside CheckoutPage remounted every step on each keystroke, dropping input focus.
function Panel({ n, title, children, id }: { n: number; title: string; children: React.ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-border bg-card p-4 md:p-5">
      <h2 id={id} tabIndex={-1} className="flex items-center outline-none focus-visible:ring-2 focus-visible:ring-primary/40 gap-2.5 font-display text-[16px] font-semibold md:text-lg">
        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary/50 bg-primary/10 font-mono text-xs font-bold text-primary">{n}</span>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Done({ n, title, onEdit, children }: { n: number; title: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border bg-card/60 p-4">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary font-mono text-xs font-bold text-primary-foreground"><Check className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <p className="font-mono text-xs uppercase tracking-[0.08em] text-muted-foreground">Step {n} · {title}</p>
        <div className="mt-1 text-sm text-foreground/85">{children}</div>
      </div>
      <button type="button" onClick={onEdit} className="-my-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 text-xs text-primary underline-offset-2 hover:underline">Edit</button>
    </div>
  );
}

function CheckoutPage() {
  const { lines, subtotalMinor, updateFields, updateSnapshot, clear, hydrated } = useCart();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientContact, setRecipientContact] = useState("");
  const [giftNote, setGiftNote] = useState("");
  const [editContact, setEditContact] = useState(false);
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Errors>({});
  const [sending, setSending] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [placed, setPlaced] = useState<{
    orderNumber: string;
    totalMinor: number;
    currency: PaymentCurrency;
    marketJourney: MarketJourney;
    recipientName: string | null;
    recipientContact: string | null;
    giftNote: string | null;
    lines: CheckoutLine[];
  } | null>(null);
  const [chosenJourney, setChosenJourney] = useState<MarketJourney | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const submissionGuard = useRef(createSubmissionGuard());
  // Fields that failed Continue/Submit (or a blur check) at least once; only these get gentle blur re-validation.
  const failedOnce = useRef(new Set<string>());
  const placeOrderFn = useServerFn(placeOrder);
  const loadPay = useServerFn(getPaymentSettings);
  const [pay, setPay] = useState<Awaited<ReturnType<typeof getPaymentSettings>> | null>(null);
  const [payRetrying, setPayRetrying] = useState(false);
  const payRequest = useRef(0);
  const [payRetryStatus, setPayRetryStatus] = useState("");
  const payRetryFocusPending = useRef(false);
  // A failed request (network or rejected call) counts as a transient load failure, not as "not set up".
  const refreshPay = useCallback(async (byUser = false) => {
    const id = ++payRequest.current;
    if (byUser) {
      setPayRetryStatus("");
    }
    setPayRetrying(true);
    let result: Awaited<ReturnType<typeof getPaymentSettings>> | { configured: false; unavailable: true };
    try {
      result = await loadPay();
    } catch {
      result = { configured: false, unavailable: true };
    }
    if (id === payRequest.current) {
      setPay(result);
      if (byUser) {
        const stillUnavailable = "unavailable" in result && result.unavailable;
        if (stillUnavailable) setPayRetryStatus(PAYMENT_RETRY_FAILED_STATUS);
        else payRetryFocusPending.current = true;
      }
      setPayRetrying(false);
    }
    // loadPay is stable for the life of the page; listing it would refetch on every render.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void refreshPay(); }, [refreshPay]);
  const payUnavailable = Boolean(pay && "unavailable" in pay && pay.unavailable);
  // After a user-initiated Retry that loaded payment details, move focus to the payment section heading.
  useEffect(() => {
    if (!payRetryFocusPending.current || payRetrying || payUnavailable || !pay) return;
    payRetryFocusPending.current = false;
    const heading = document.getElementById("h-payment-details") ?? document.getElementById("h-payment");
    heading?.focus();
  }, [pay, payRetrying, payUnavailable]);

  useEffect(() => {
    // Only string fields are restored; a damaged saved entry is skipped instead of crashing checkout.
    const saved = restoreCheckoutContact(safeStorageGetJson<unknown>("session", CONTACT_KEY, {}));
    if (saved.name) setName(saved.name);
    if (saved.phone) setPhone(saved.phone);
    if (saved.email) setEmail(saved.email);
    if (saved.note) setNote(saved.note);
    if (saved.journey) setChosenJourney(saved.journey);
    if (saved.recipientName) setRecipientName(saved.recipientName);
    if (saved.recipientContact) setRecipientContact(saved.recipientContact);
    if (saved.giftNote) setGiftNote(saved.giftNote);
    restored.current = true;
    // Signed-out shoppers skip Supabase JS; signed-in shoppers still get their details prefilled.
    void loadSupabaseClientIfSession().then(async (supabase) => {
      if (!supabase) return;
      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (!user) return;
      const { data: profile } = await supabase.from("profiles").select("display_name, phone, delivery_email").eq("id", user.id).maybeSingle();
      setName((v) => v || profile?.display_name || "");
      setPhone((v) => v || profile?.phone || "");
      setEmail((v) => v || profile?.delivery_email || user.email || "");
    }).catch(() => {
      // Prefill is optional; a failed client load or profile read must not raise an unhandled rejection.
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const all = lines.flatMap((l) => Object.entries(l.fields ?? {}));
    const em = all.find(([k, v]) => contactKind(k) === "email" && v.trim())?.[1];
    const ph = all.find(([k, v]) => contactKind(k) === "phone" && v.trim())?.[1];
    if (em) setEmail((v) => v || em);
    if (ph) setPhone((v) => v || ph);
  }, [hydrated]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!restored.current || placed) return;
    safeStorageSet(
      "session",
      CONTACT_KEY,
      JSON.stringify({ name, phone, email, note, journey: chosenJourney ?? undefined, recipientName, recipientContact, giftNote }),
    );
  }, [name, phone, email, note, chosenJourney, recipientName, recipientContact, giftNote, placed]);

  const focusFirst = (errs: Errors) => {
    const first = Object.keys(errs)[0];
    if (first) window.setTimeout(() => document.getElementById(first)?.focus(), 0);
  };

  const validateContact = (): Errors => {
    const contactErrors = validateCheckoutContact({ name, phone, email });
    return {
      ...(contactErrors.name ? { "co-name": contactErrors.name } : {}),
      ...(contactErrors.phone ? { "co-phone": contactErrors.phone } : {}),
      ...(contactErrors.email ? { "co-email": contactErrors.email } : {}),
    };
  };

  const fieldId = (sku: string, key: string) => `co-f-${sku}-${key}`.replace(/\W+/g, "-");

  const validateDelivery = (): Errors => {
    const e: Errors = {};
    for (const line of lines) {
      for (const [key, value] of Object.entries(line.fields ?? {})) {
        const error = validateProductIdentifier(key, value);
        if (error) e[fieldId(line.sku, key)] = error;
      }
    }
    return e;
  };

  const contactReady = Boolean(name.trim() && (phone.trim() || email.trim())) && Object.keys(validateContact()).length === 0;
  const showContactSummary = contactReady && !editContact;

  const cartCur = cartCurrency(lines);
  const cartPayCurrency: PaymentCurrency = cartCur === "mixed" ? "NPR" : cartCur;
  const selectedJourney: MarketJourney = chosenJourney ?? defaultJourneyForCurrency(cartPayCurrency);
  const selectedJourneyMeta = getMarketJourneyMeta(selectedJourney);
  const selectedCurrency: PaymentCurrency = selectedJourneyMeta.currency;
  const validateGift = (): Errors => {
    const result = validateGiftRecipient(selectedJourney, { recipientName, recipientContact, giftNote });
    if (result.ok) return {};
    const id =
      result.field === "recipientName" ? "co-recipient-name"
      : result.field === "recipientContact" ? "co-recipient-contact"
      : "co-gift-note";
    return { [id]: result.error };
  };
  const payId = payIdConfig();
  const regionBlock: string | null = placed ? null
    : cartCur === "mixed" ? MIXED_CURRENCY_MESSAGE
    : selectedCurrency !== cartCur
      ? cartCur === "NPR"
        ? payId.enabled
          ? "Your cart has Nepal items priced in NPR. Switch to Nepal to pay in NPR, or order Australian items separately."
          : "Your cart has Nepal items priced in NPR. Australian products (AUD) are coming soon. Switch to Nepal to pay in NPR."
        : "Your cart has Australian items priced in AUD. Switch to Australia to pay in AUD."
      : selectedCurrency === "AUD" && !payId.enabled
        ? "PayID coming soon. Australian (AUD) orders open as soon as PayID is live."
        : null;

  const next = () => {
    if (regionBlock) {
      setPlaceError(regionBlock);
      document.getElementById("co-region")?.focus();
      return;
    }
    setPlaceError(null);
    const e = step === 0 ? { ...validateContact(), ...validateGift(), ...validateDelivery() } : {};
    for (const id of Object.keys(e)) failedOnce.current.add(id);
    setErrors(e);
    if (Object.keys(e).length) return focusFirst(e);
    setStep((s) => Math.min(s + 1, 2));
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    formRef.current?.focus({ preventScroll: true });
  };

  const submitOrder = async (detailsConfirmed = false) => {
    if (sending || submissionGuard.current.pending()) return;
    const e = { ...validateContact(), ...validateGift(), ...validateDelivery() };
    if (Object.keys(e).length) {
      for (const id of Object.keys(e)) failedOnce.current.add(id);
      setErrors(e);
      setStep(0);
      return focusFirst(e);
    }
    if (!submissionGuard.current.begin()) return;
    setSending(true);
    setPlaceError(null);
    try {
      const bearer = await getGuestAccessToken();
      // Bound the visible wait without cancelling the order write: if saving is slow, explain it and keep
      // the submit lock held until the request settles, so a retry cannot place the same order twice.
      const slowTimer = window.setTimeout(() => setPlaceError(CHECKOUT_SLOW_ORDER_MESSAGE), UI_WRITE_TIMEOUT_MS);
      let result: Awaited<ReturnType<typeof placeOrderFn>>;
      try {
        result = await placeOrderFn({
          data: {
            name: name.trim(),
            phone: phone.trim(),
            email: email.trim(),
            note: note.trim(),
            marketJourney: selectedJourney,
            recipientName: selectedJourney === "au_to_np_gift" ? recipientName.trim() : undefined,
            recipientContact: selectedJourney === "au_to_np_gift" ? recipientContact.trim() : undefined,
            giftNote: selectedJourney === "au_to_np_gift" ? giftNote.trim() : undefined,
            bearer,
            detailsConfirmed,
            lines: lines.map((l) => ({
              sku: l.sku,
              quantity: l.quantity,
              fields: l.fields ?? {},
              expectedProductName: l.productName,
              expectedVariantName: l.variantName,
              expectedPriceMinor: l.priceMinor,
            })),
          },
        });
      } finally {
        window.clearTimeout(slowTimer);
      }
      if (result.status === "cart_changed") {
        for (const line of result.lines) {
          updateSnapshot(line.sku, {
            productName: line.productName,
            variantName: line.variantName,
            priceMinor: line.priceMinor,
            image: line.image,
            categorySlug: line.categorySlug,
          });
        }
        setPlaceError("A product name, option or price changed since this cart was saved. We updated the summary with the current catalogue details. Review the new prices and place the order again.");
        return;
      }
      if (result.status === "unavailable") {
        // The server could not save the order (for example a temporary outage); show only the safe message it returned.
        setPlaceError(checkoutErrorMessage(result.message));
        return;
      }
      const tokenKey = `mtdgc-order-${result.orderNumber.toUpperCase()}`;
      safeStorageSet("local", tokenKey, result.accessToken);
      safeStorageSet("session", tokenKey, result.accessToken);
      safeStorageRemove("session", CONTACT_KEY);
      setPlaced({
        orderNumber: result.orderNumber,
        totalMinor: result.totalMinor,
        currency: result.currency === "AUD" ? "AUD" : "NPR",
        marketJourney: result.marketJourney,
        recipientName: result.recipientName,
        recipientContact: result.recipientContact,
        giftNote: result.giftNote,
        lines: result.lines,
      });
      clear();
      setStep(3);
      window.scrollTo({ top: 0 });
    } catch (error) {
      reportOrderFlowError("place_order", error);
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes(ORDER_DETAILS_CONFIRMATION_REQUIRED_MESSAGE)) {
        setConfirmationOpen(true);
      } else {
        // A dropped connection gets calm connection advice instead of the generic save failure.
        setPlaceError(customerFailureMessage(error, checkoutErrorMessage(message)));
      }
    } finally {
      submissionGuard.current.end();
      setSending(false);
    }
  };

  // Editing a field clears that field's inline error right away; Continue and Submit still validate every field.
  const clearFieldError = (id: string, contact?: { phone: string; email: string }) =>
    setErrors((prev) => clearEditedCheckoutFieldError(prev, id, contact));

  // Gentle blur re-check: only fields that already failed once, or a non-empty malformed email/mobile.
  const revalidateOnBlur = (id: string, value: string, contact?: { phone: string; email: string }) => {
    const detailKey = lines.flatMap((line) => Object.keys(line.fields ?? {}).map((key) => [fieldId(line.sku, key), key, line.fields?.[key] ?? ""] as const)).find(([fid]) => fid === id);
    const currentErrors: Errors = detailKey
      ? (() => { const error = validateProductIdentifier(detailKey[1], value); return error ? { [id]: error } : {}; })()
      : id.startsWith("co-recipient-") || id === "co-gift-note"
        ? validateGift()
        : validateContact();
    setErrors((prev) => {
      const next = revalidateCheckoutFieldOnBlur(prev, id, { value, currentErrors, failedOnce: failedOnce.current, contact });
      if (next[id]) failedOnce.current.add(id);
      return next;
    });
  };

  const err = (id: string) =>
    errors[id] ? <span id={`${id}-error`} className="mt-1 block text-xs text-destructive">{errors[id]}</span> : null;
  const aria = (id: string) => ({
    id,
    "aria-invalid": errors[id] ? true : undefined,
    "aria-describedby": errors[id] ? `${id}-error` : undefined,
    className: `${inputCls} ${errors[id] ? "border-destructive" : "border-border"}`,
  });

  const shownLines = placed?.lines ?? lines;
  const confirmationLines = lines.filter((line) => requiresOrderDetailsConfirmation([line]));
  const detailsToConfirm = confirmationLines.length > 0 ? confirmationLines : lines;
  // The warning names only the fields these top-up listings asked for.
  const topupFields = lines.filter((line) => isTopup(line.categorySlug)).flatMap((line) => Object.keys(line.fields ?? {}));
  const itemCount = shownLines.reduce((sum, line) => sum + line.quantity, 0);
  const totalMinor = placed?.totalMinor ?? subtotalMinor;
  const currency: PaymentCurrency = placed?.currency ?? cartPayCurrency;
  const money = (minor: number) => formatMoney(minor, currency);
  // A mixed NPR + AUD cart has no single total: never add the two currencies together or label AUD lines as Rs.
  const mixedCart = !placed && cartCur === "mixed";
  const MIXED_TOTAL_LABEL = "Mixed NPR and AUD";
  const lineMoney = (line: { currency?: string | undefined }, minor: number) =>
    placed ? money(minor) : formatMoney(minor, lineCurrency(line));
  const provider = enabledProviders(currency)[0];
  const methodList = currency === "NPR" ? enabledProviders("NPR") : providersFor(currency);
  const stepIndex = Math.min(step, 2);

  const summaryLines = (
    <ul className="space-y-3">
      {shownLines.map((line) => (
        <li key={line.sku} className="flex gap-3">
          {line.image ? (
            <SafeImage src={line.image} alt="" width={48} height={48} loading="lazy" decoding="async" className="size-12 shrink-0 rounded-lg border border-border object-cover" fallback={<span aria-hidden="true" className="size-12 shrink-0 rounded-lg border border-border bg-secondary" />} />
          ) : (
            <span className="size-12 shrink-0 rounded-lg border border-border bg-secondary" />
          )}
          <span className="min-w-0 flex-1 text-sm">
            <span className="block truncate font-display font-medium">{line.productName}</span>
            <span className="block text-xs text-muted-foreground">{isGiftCardCategory(line.categorySlug) ? "Face value: " + line.variantName : line.variantName} · Qty {line.quantity}</span>
            <span className="block text-xs text-muted-foreground">{isGiftCardCategory(line.categorySlug) ? "MTDGC selling price" : "Price"}: {lineMoney(line, line.priceMinor)} each</span>
          </span>
          <span className="shrink-0 text-right font-mono text-sm font-bold text-price">{lineMoney(line, line.priceMinor * line.quantity)}<span className="block text-[10px] font-normal text-muted-foreground">Line total</span></span>
        </li>
      ))}
    </ul>
  );

  const totals = (
    <div className="mt-4 space-y-1.5 border-t border-border pt-4 text-sm">
      <div className="flex justify-between text-muted-foreground"><span>Items</span><span>{itemCount}</span></div>
      <div className="flex items-baseline justify-between pt-1 font-display">
        <span className="font-semibold">Total</span>
        <strong className="font-mono text-xl text-price">{mixedCart ? MIXED_TOTAL_LABEL : money(totalMinor)}</strong>
      </div>
      {shownLines.some((line) => isGiftCardCategory(line.categorySlug)) && <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
    </div>
  );

  const reassurance = (
    <ul className="mt-4 space-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
      <li className="flex gap-2"><ShieldCheck className="size-4 shrink-0 text-primary" />We check every order before delivery.</li>
      <li className="flex gap-2"><Lock className="size-4 shrink-0 text-primary" />{CUSTOMER_CREDENTIAL_WARNING}</li>
    </ul>
  );

  const requestPlaceOrder = () => {
    if (regionBlock) {
      setPlaceError(regionBlock);
      return;
    }
    const validation = { ...validateContact(), ...validateGift(), ...validateDelivery() };
    if (Object.keys(validation).length) {
      setErrors(validation);
      setStep(0);
      focusFirst(validation);
      return;
    }
    if (requiresOrderDetailsConfirmation(lines)) {
      setConfirmationOpen(true);
      return;
    }
    void submitOrder(false);
  };

  const primaryAction =
    step === 0 ? { label: "Continue to payment", onClick: next, disabled: false }
    : step === 1 ? { label: "Review order", onClick: next, disabled: false }
    : step === 2 ? { label: sending ? "Placing your order" : placeError ? "Try again" : "Place order", onClick: requestPlaceOrder, disabled: sending }
    : null;

  const contactText = (
    <>
      <span className="block">{name}</span>
      {phone && <span className="block text-muted-foreground">{phone}</span>}
      {email && <span className="block text-muted-foreground">{email}</span>}
    </>
  );

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto min-h-screen max-w-6xl px-4 pb-32 pt-5 md:pb-16">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Cart", to: "/cart" }, { label: "Checkout" }]} />
        <div className="flex items-end justify-between gap-3">
          <h1 className="font-display text-[26px] font-semibold md:text-4xl">{placed ? "Order placed" : "Checkout"}</h1>
          {!placed && <p className="flex items-center gap-1.5 pb-1 font-mono text-xs uppercase tracking-[0.08em] text-muted-foreground"><Lock className="size-3.5 text-primary" />Guest checkout</p>}
        </div>

        {!placed && (
          <ol className="mt-4 grid grid-cols-3 gap-2" aria-label="Checkout steps">
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === stepIndex ? "step" : undefined} className="min-w-0">
                <span className={`block h-1 rounded-full ${i <= stepIndex ? "bg-primary" : "bg-secondary"}`} />
                <span className={`mt-1.5 block truncate font-display text-xs ${i === stepIndex ? "text-primary" : "text-muted-foreground"}`}>
                  {i + 1}. {label}
                </span>
              </li>
            ))}
          </ol>
        )}

        {!placed && !hydrated ? (
          // Same box as the empty state, so the footer does not jump when the cart loads (CLS).
          <div key="checkout-loading" className="mt-8 rounded-2xl border border-border bg-card py-14 text-center" role="status">
            <p className="font-display font-medium text-muted-foreground">Loading your order details.</p>
            <div aria-hidden="true" className="mt-4 h-11" />
          </div>
        ) : !placed && lines.length === 0 ? (
          <div key="checkout-empty" className="mt-8 rounded-2xl border border-border bg-card py-14 text-center">
            <p className="font-display font-medium">There is nothing to check out</p>
            <Button asChild className="mt-4"><Link to="/catalog">Browse the catalog</Link></Button>
          </div>
        ) : (
          <div key="checkout-form" className="mt-8 grid gap-5 md:grid-cols-[minmax(0,1fr)_340px] md:items-start">
            {/* Order summary: collapsible on phones, sticky on desktop */}
            <aside className="md:sticky md:top-32 md:order-2" aria-label="Order summary">
              <details className="group rounded-2xl border border-border bg-card md:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
                  <span className="font-display text-sm font-medium">Order summary <span className="text-muted-foreground">({itemCount} {itemCount === 1 ? "item" : "items"})</span></span>
                  <span className="flex items-center gap-2 font-mono text-sm font-bold text-price">{mixedCart ? MIXED_TOTAL_LABEL : money(totalMinor)}<ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" /></span>
                </summary>
                <div className="border-t border-border p-4">{summaryLines}{totals}</div>
              </details>
              <div className="hidden rounded-2xl border border-border bg-card p-5 md:block">
                <p className="mb-4 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Order summary</p>
                {summaryLines}
                {totals}
                {primaryAction && step < 2 && (
                  <Button size="lg" className="mt-4 w-full" disabled={primaryAction.disabled} onClick={primaryAction.onClick}>{primaryAction.label}</Button>
                )}
                {reassurance}
              </div>
            </aside>

            <div ref={formRef} tabIndex={-1} className="min-w-0 space-y-4 focus:outline-none md:order-1">
              {step === 0 && (
                <Panel n={1} title="Your details" id="h-details">
                  <fieldset id="co-region" tabIndex={-1} className="mb-4 focus:outline-none" aria-describedby={regionBlock ? "co-region-note" : "co-journey-help"}>
                    <legend className="font-display text-xs text-muted-foreground">How are you ordering today?</legend>
                    <div role="radiogroup" aria-label="Order journey and currency" className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {MARKET_JOURNEY_LIST.map((journey) => {
                        const active = selectedJourney === journey.id;
                        return (
                          <button
                            key={journey.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => {
                              setChosenJourney(journey.id);
                              setPlaceError(null);
                              setErrors((prev) => {
                                const nextErrors = { ...prev };
                                delete nextErrors["co-recipient-name"];
                                delete nextErrors["co-recipient-contact"];
                                delete nextErrors["co-gift-note"];
                                return nextErrors;
                              });
                            }}
                            className={`flex min-h-[52px] items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${active ? "border-primary bg-primary/10" : "border-border bg-background/40"}`}
                          >
                            <span aria-hidden="true" className="shrink-0 text-base leading-none">{journey.flag}</span>
                            <span className="min-w-0">
                              <span className="block truncate font-display text-sm font-semibold">{journey.shortLabel}</span>
                              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{journey.currency === "AUD" && !payId.enabled ? "AUD · coming soon" : `Pay in ${journey.currency}`}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p id="co-journey-help" className="mt-2 text-xs text-muted-foreground">{selectedJourneyMeta.description}</p>
                    {regionBlock && cartCur !== "mixed" && <p id="co-region-note" role="status" className="mt-2 rounded-lg border border-border bg-secondary/60 p-2.5 text-xs">{regionBlock}</p>}
                    {regionBlock && cartCur === "mixed" && (
                      <>
                        <p id="co-region-note" className="sr-only">{regionBlock}</p>
                        <MixedCartRecovery className="mt-3" />
                      </>
                    )}
                  </fieldset>
                  <p className="text-xs text-muted-foreground">Add a mobile number, an email, or both, so we can reach you about this order. No account needed.</p>
                  <div className="mt-3 space-y-3">
                    <div>
                      <label htmlFor="co-name" className="block">
                        <span className="font-display text-xs text-muted-foreground">Full name</span>
                        <input {...aria("co-name")} value={name} maxLength={80} autoComplete="name" autoCapitalize="words" onChange={(e) => { setName(e.target.value); clearFieldError("co-name"); }} onBlur={(e) => revalidateOnBlur("co-name", e.target.value)} />
                      </label>
                      {err("co-name")}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="co-phone" className="block">
                          <span className="font-display text-xs text-muted-foreground">Mobile number</span>
                          <input {...aria("co-phone")} value={phone} type="tel" maxLength={24} autoComplete="tel" inputMode="tel" placeholder="98XXXXXXXX" onChange={(e) => { setPhone(e.target.value); clearFieldError("co-phone", { phone: e.target.value, email }); }} onBlur={(e) => revalidateOnBlur("co-phone", e.target.value, { phone: e.target.value, email })} />
                        </label>
                        {err("co-phone")}
                      </div>
                      <div>
                        <label htmlFor="co-email" className="block">
                          <span className="font-display text-xs text-muted-foreground">Email</span>
                          <input {...aria("co-email")} value={email} type="email" inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={120} autoComplete="email" placeholder="you@example.com" onChange={(e) => { setEmail(e.target.value); clearFieldError("co-email", { phone, email: e.target.value }); }} onBlur={(e) => revalidateOnBlur("co-email", e.target.value, { phone, email: e.target.value })} />
                        </label>
                        {err("co-email")}
                      </div>
                    </div>
                  </div>

                  {selectedJourney === "au_to_np_gift" && (
                    <fieldset className="mt-5 space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
                      <legend className="px-1 font-display text-sm font-semibold text-foreground">Nepal gift recipient</legend>
                      <p className="text-xs text-muted-foreground">{GIFT_RECIPIENT_SAFETY_NOTE}</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="co-recipient-name" className="block">
                            <span className="font-display text-xs text-muted-foreground">Recipient name</span>
                            <input
                              {...aria("co-recipient-name")}
                              value={recipientName}
                              maxLength={80}
                              autoComplete="off"
                              autoCapitalize="words"
                              placeholder="e.g. Sita Sharma"
                              onChange={(e) => { setRecipientName(e.target.value); clearFieldError("co-recipient-name"); }}
                              onBlur={(e) => revalidateOnBlur("co-recipient-name", e.target.value)}
                            />
                          </label>
                          {err("co-recipient-name")}
                        </div>
                        <div>
                          <label htmlFor="co-recipient-contact" className="block">
                            <span className="font-display text-xs text-muted-foreground">Recipient WhatsApp / Nepal phone or email</span>
                            <input
                              {...aria("co-recipient-contact")}
                              value={recipientContact}
                              maxLength={120}
                              autoComplete="off"
                              autoCapitalize="none"
                              spellCheck={false}
                              placeholder="+977 98XXXXXXXX or email"
                              onChange={(e) => { setRecipientContact(e.target.value); clearFieldError("co-recipient-contact"); }}
                              onBlur={(e) => revalidateOnBlur("co-recipient-contact", e.target.value)}
                            />
                          </label>
                          {err("co-recipient-contact")}
                        </div>
                      </div>
                      <div>
                        <label htmlFor="co-gift-note" className="block">
                          <span className="flex items-center justify-between font-display text-xs text-muted-foreground">
                            <span>Short gift message (optional)</span>
                            <span className="font-mono text-[10px]">{giftNote.length}/240</span>
                          </span>
                          <textarea
                            id="co-gift-note"
                            aria-invalid={errors["co-gift-note"] ? true : undefined}
                            aria-describedby={errors["co-gift-note"] ? "co-gift-note-error" : undefined}
                            value={giftNote}
                            maxLength={240}
                            rows={2}
                            placeholder="Add a short message for the recipient in Nepal"
                            onChange={(e) => { setGiftNote(e.target.value); clearFieldError("co-gift-note"); }}
                            onBlur={(e) => revalidateOnBlur("co-gift-note", e.target.value)}
                            className={`mt-1 w-full rounded-lg border bg-background/60 p-3 font-display text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 ${errors["co-gift-note"] ? "border-destructive" : "border-border"}`}
                          />
                        </label>
                        {err("co-gift-note")}
                      </div>
                    </fieldset>
                  )}

                  {lines.some((line) => Object.keys(line.fields ?? {}).length > 0) && (
                    <div className="mt-5 space-y-3 border-t border-border pt-4">
                      <p className="font-display text-sm font-medium">Delivery details</p>
                      {lines.map((line) => {
                        const all = Object.entries(line.fields ?? {});
                        if (!all.length) return null;
                        return (
                          <fieldset key={line.sku} className="rounded-xl border border-border p-3">
                            <legend className="px-1 font-mono text-[11px] uppercase tracking-[0.08em] text-primary">{line.productName}, {line.variantName}</legend>
                            {all.map(([key, value]) => {
                              const id = fieldId(line.sku, key);
                              return (
                                <div key={key}>
                                  <label htmlFor={id} className="mt-1 block first:mt-0">
                                    <span className="font-display text-xs text-muted-foreground">{key}</span>
                                    <input {...aria(id)} {...orderDetailInputAttrs(key)} maxLength={120} value={value} onChange={(e) => { updateFields(line.sku, { ...line.fields, [key]: e.target.value }); clearFieldError(id); }} onBlur={(e) => revalidateOnBlur(id, e.target.value)} />
                                  </label>
                                  {err(id)}
                                </div>
                              );
                            })}
                          </fieldset>
                        );
                      })}
                    </div>
                  )}

                  <label htmlFor="co-note" className="mt-4 block">
                    <span className="font-display text-xs text-muted-foreground">Anything else we should know (optional)</span>
                    <textarea id="co-note" aria-describedby="co-note-safety" value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background/60 p-3 font-display text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                    <span id="co-note-safety" className="mt-1 block text-xs text-muted-foreground">{CUSTOMER_CREDENTIAL_WARNING}</span>
                  </label>
                </Panel>
              )}

              {step >= 1 && step <= 2 && (
                <Done n={1} title="Your details" onEdit={() => setStep(0)}>
                  <span className="mb-1 inline-block rounded-full border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-foreground">{selectedJourneyMeta.shortBadge}</span>
                  {contactText}
                  {selectedJourney === "au_to_np_gift" && (
                    <span className="mt-1 block text-xs text-muted-foreground">Nepal gift recipient: {recipientName} ({recipientContact}){giftNote.trim() ? ` · "${giftNote.trim()}"` : ""}</span>
                  )}
                  {lines.flatMap((line) => Object.entries(line.fields ?? {}).map(([k, v]) => (
                    <span key={`${line.sku}-${k}`} className="block text-xs text-muted-foreground">{k}: {v}</span>
                  )))}
                </Done>
              )}

              {step === 1 && (
                <Panel n={2} title="Payment method" id="h-payment">
                  <p className="mb-3 text-xs text-muted-foreground">{selectedJourneyMeta.paymentSummary}.</p>
                  {methodList.length > 0 && (
                    <div role="radiogroup" aria-label="Payment method" className="space-y-2">
                      {methodList.map((method) => method.enabled ? (
                        <div key={method.id} role="radio" aria-checked={method.id === provider?.id} className="flex gap-3 rounded-xl border border-primary bg-primary/5 p-4">
                          {method.display === "payid" ? <Wallet className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" /> : <QrCode className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />}
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-sm font-semibold">{method.label}</p>
                            <p className="mt-1 text-xs text-muted-foreground">{method.description}</p>
                          </div>
                          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-3.5" /></span>
                        </div>
                      ) : (
                        <div key={method.id} role="radio" aria-checked="false" aria-disabled="true" className="flex gap-3 rounded-xl border border-dashed border-border p-4 opacity-60">
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-sm font-semibold">{method.label}</p>
                            <p className="mt-1 text-xs text-muted-foreground">{method.description}</p>
                          </div>
                          <span className="shrink-0 self-center rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Coming soon</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-4 rounded-xl border border-border bg-background/40 p-4 text-sm">
                    <p className="font-display font-medium">How paying works</p>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                      <li>Place your order to get your order number. No card is charged on this site.</li>
                      {currency === "AUD" ? (
                        <>
                          <li>{payId.enabled ? "Our PayID, account name and the exact AUD amount appear on the next screen." : "PayID is coming soon and is not open yet. Do not pay: contact support with your order number."}</li>
                          <li>Pay the exact AUD amount by PayID from your Australian bank app, using your order number as the reference, then upload your payment receipt with the transaction reference.</li>
                        </>
                      ) : (
                        <>
                          <li>{pay?.configured ? "The QR code and bank details appear on the next screen." : payUnavailable ? "Payment details could not be loaded right now. You can still place your order and retry on the next screen." : "Payment details are not set up here right now. Contact support with your order number before paying."}</li>
                          <li>Pay the exact total, then upload your payment screenshot with the transaction reference.</li>
                        </>
                      )}
                      <li>We verify the payment and deliver your order.</li>
                      <li>{UNPAID_ORDER_EXPIRY_NOTICE}</li>
                    </ol>
                  </div>
                  {currency !== "AUD" && payUnavailable && (
                    <PaymentSettingsRetry retrying={payRetrying} retryStatus={payRetryStatus} onRetry={() => void refreshPay(true)} showNextScreenNote={false} />
                  )}
                </Panel>
              )}

              {step === 2 && (
                <>
                  <Done n={2} title="Payment method" onEdit={() => setStep(1)}>{provider?.label ?? "QR or bank transfer"} · {currency}</Done>
                  <Panel n={3} title="Review and place order" id="h-summary">
                    {summaryLines}
                    {totals}
                    {note.trim() && <p className="mt-3 text-xs text-muted-foreground">Note: {note}</p>}
                    {placeError && <p role="alert" className="mt-3 text-sm text-destructive">{placeError}</p>}
                    {lines.some((line) => isTopup(line.categorySlug)) && <div className="mt-3"><TopupWarning fields={topupFields} /></div>}
                    <Button size="lg" className="mt-4 hidden w-full md:flex" disabled={sending} onClick={requestPlaceOrder}>
                      {sending ? "Placing your order" : placeError ? "Try again" : "Place order"}
                    </Button>
                    <p className="mt-3 text-xs text-muted-foreground">By placing the order you agree to our <Link to="/policies/terms" className="text-primary underline-offset-2 hover:underline">terms</Link> and <Link to="/policies/refunds" className="text-primary underline-offset-2 hover:underline">refund policy</Link>. No card payments are taken on this site.</p>
                  </Panel>
                </>
              )}

              {step >= 3 && placed && (
                <section role="status" aria-labelledby="h-done" className="rounded-2xl border border-primary/40 bg-card p-5 text-sm">
                  <span className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-5" /></span>
                  <h2 id="h-done" className="mt-3 font-display text-lg font-semibold">Thanks, we have your order.</h2>
                  <p className="mt-1 font-display">Order number: <strong className="font-mono text-primary">{placed.orderNumber}</strong></p>
                  <p className="mt-1"><span className="inline-block rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]">{getMarketJourneyMeta(placed.marketJourney).shortBadge}</span></p>
                  {placed.marketJourney === "au_to_np_gift" && (placed.recipientName || placed.recipientContact) && (
                    <div className="mt-3 rounded-xl border border-border bg-background/40 p-3 text-xs">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Nepal gift recipient</p>
                      {placed.recipientName && <p className="mt-1 font-display text-sm font-medium text-foreground">{placed.recipientName}</p>}
                      {placed.recipientContact && <p className="text-muted-foreground">{placed.recipientContact}</p>}
                      {placed.giftNote && <p className="mt-1 italic text-foreground">"{placed.giftNote}"</p>}
                    </div>
                  )}
                  <div className="mt-4 rounded-xl border border-border bg-background/40 p-4">
                    <h3 id="h-payment-details" tabIndex={-1} className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/40">Pay {money(placed.totalMinor)}</h3>
                    {placed.currency === "AUD" ? (
                      payId.enabled ? (
                        <PayIdInstructions payId={payId.payId} accountName={payId.accountName} totalMinor={placed.totalMinor} orderNumber={placed.orderNumber} />
                      ) : (
                        <p className="mt-2">PayID is coming soon and is not open yet. Do not pay: contact support with your order number.</p>
                      )
                    ) : pay?.configured ? (
                      <NepalPaymentInstructions details={pay} amountLabel={money(placed.totalMinor)} />
                    ) : payUnavailable ? (
                      <PaymentSettingsRetry retrying={payRetrying} retryStatus={payRetryStatus} onRetry={() => void refreshPay(true)} />
                    ) : (
                      <p className="mt-2">{MISSING_PAYMENT_DETAILS}</p>
                    )}
                  </div>
                  <p className="mt-3 rounded-lg border border-border bg-secondary/60 p-2.5 text-xs">{UNPAID_ORDER_EXPIRY_NOTICE}</p>
                  <PaymentProofForm orderNumber={placed.orderNumber} />
                  <p className="mt-3 text-xs text-muted-foreground">
                    Keep your order number to <Link to="/track-order" className="text-primary underline-offset-2 hover:underline">track the order</Link> or{" "}
                    <Link to="/support" className="text-primary underline-offset-2 hover:underline">contact support</Link>.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button asChild><Link to="/order/$orderNumber" params={{ orderNumber: placed.orderNumber }}>View your order</Link></Button>
                    <Button asChild variant="outline"><Link to="/catalog">Continue shopping</Link></Button>
                  </div>
                </section>
              )}

              {/* Phones only: shown by CSS while a text field has focus, because the sticky action bar steps aside then. */}
              {primaryAction && (
                <div className="checkout-inline-action" data-checkout-inline-action>
                  {step === 2 && lines.some((line) => isTopup(line.categorySlug)) && <div className="mb-3"><TopupWarning fields={topupFields} /></div>}
                  <Button
                    type="button"
                    size="lg"
                    className="min-h-11 w-full"
                    disabled={primaryAction.disabled}
                    onClick={primaryAction.onClick}
                    // Keep focus in the text field while pressing, so this button does not hide (and lose the tap)
                    // before its click fires. Keyboard users are covered by :focus-within.
                    onPointerDown={(event) => event.preventDefault()}
                    data-checkout-inline-button
                  >
                    {primaryAction.label}
                  </Button>
                </div>
              )}
              {step > 0 && step <= 2 && (
                <Button variant="outline" className="hidden md:inline-flex" onClick={() => setStep((s) => s - 1)}>Back</Button>
              )}
              <div className="md:hidden">{step <= 2 && reassurance}</div>
            </div>
          </div>
        )}
      </main>

      {/* Sticky action bar on phones */}
      {hydrated && !placed && lines.length > 0 && primaryAction && (
        <div data-checkout-bar className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 backdrop-blur md:hidden">
          {step === 2 && lines.some((line) => isTopup(line.categorySlug)) && <div className="mb-3"><TopupWarning fields={topupFields} /></div>}
          <div className="flex items-center gap-3">
            {step > 0 && (
              <Button variant="outline" className="h-11 shrink-0 px-4" onClick={() => setStep((s) => s - 1)}>Back</Button>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Total</p>
              <p className="font-mono text-[17px] font-bold leading-tight text-price">{mixedCart ? MIXED_TOTAL_LABEL : money(totalMinor)}</p>
            </div>
            <Button className="h-11 shrink-0 px-5" disabled={primaryAction.disabled} onClick={primaryAction.onClick}>{primaryAction.label}</Button>
          </div>
        </div>
      )}
      <AlertDialog open={confirmationOpen} onOpenChange={setConfirmationOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm your product and delivery details</AlertDialogTitle>
            <AlertDialogDescription>
              Review the exact product, selected option, listed region and delivery details below. A wrong player/account
              identifier or email address may direct a top-up or digital code to a different account or recipient.
              Go back and edit anything uncertain before placing the order. This is an accuracy check; it does not
              confirm payment settlement or supplier-specific reversibility.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {lines.some((line) => isTopup(line.categorySlug)) && <TopupWarning fields={topupFields} />}
          <div className="max-h-64 space-y-3 overflow-y-auto">
            {detailsToConfirm.map((line) => (
              <section key={line.sku} className="rounded-xl border border-border bg-background/50 p-3 text-sm">
                <p className="font-display font-semibold">{line.productName}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {isGiftCardCategory(line.categorySlug) ? "Face value / denomination" : "Selected option"}: {line.variantName}
                  {" · "}Qty {line.quantity} · Line total {lineMoney(line, line.priceMinor * line.quantity)}
                </p>
                {line.region?.trim() && <p className="mt-1 text-xs text-muted-foreground">Listed region: {line.region}</p>}
                {Object.entries(line.fields ?? {}).length > 0 ? (
                  <dl className="mt-2 space-y-1">
                    {Object.entries(line.fields ?? {}).map(([label, value]) => (
                      <div key={label} className="flex flex-wrap gap-x-2 text-xs">
                        <dt className="text-muted-foreground">{label}:</dt>
                        <dd className="break-all font-medium">{value.trim() ? value : "Not entered"}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">No additional delivery details were saved for this item.</p>
                )}
              </section>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back and edit</AlertDialogCancel>
            <AlertDialogAction disabled={sending} onClick={() => { void submitOrder(true); }}>
              Confirm details &amp; place order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SiteFooter />
    </div>
  );
}

/** Shown after an order is placed when payment details failed to load (a transient failure, not missing setup). */
/** Polite status announced when a shopper-initiated Retry still cannot load payment details. */
export const PAYMENT_RETRY_FAILED_STATUS = "Still could not load payment details. Try again or contact support on WhatsApp.";

function PaymentSettingsRetry({ retrying, retryStatus, onRetry, showNextScreenNote = true }: { retrying: boolean; retryStatus: string; onRetry: () => void; showNextScreenNote?: boolean }) {
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-border bg-background/40 p-4 text-sm" data-payment-settings-retry>
      <p role="status" className="font-display font-medium">Payment details could not be loaded right now.</p>
      <p className="text-xs text-muted-foreground">{showNextScreenNote ? "Do not pay yet. Retry, or contact support with your order number and we will confirm how to pay." : "This is usually temporary. Retry, or continue and check again after placing your order."}</p>
      {/* aria-disabled instead of native disabled: a disabled button loses keyboard focus to <body> while retrying. */}
      <Button
        type="button"
        variant="outline"
        className={retrying ? "min-h-11 cursor-not-allowed opacity-60" : "min-h-11"}
        onClick={() => { if (retrying) return; onRetry(); }}
        aria-disabled={retrying || undefined}
        aria-busy={retrying || undefined}
        aria-describedby="payment-retry-status"
        data-payment-retry-button
      >
        {retrying ? "Retrying" : "Retry"}
      </Button>
      <p id="payment-retry-status" role="status" aria-live="polite" className={retryStatus ? "text-sm text-foreground" : "sr-only"} data-payment-retry-status>
        {retryStatus}
      </p>
    </div>
  );
}
