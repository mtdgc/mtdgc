export function formatNpr(minor: number): string {
  return `Rs ${(minor / 100).toLocaleString("en-NP", { maximumFractionDigits: 0 })}`;
}

/** Price in the order's own currency. Anything other than AUD is shown as NPR, as before. */
export function formatMoney(minor: number, currency?: string | null): string {
  if (currency === "AUD") {
    return `A$${(minor / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return formatNpr(minor);
}

/**
 * Display-only Australian dollar guide. Checkout, carts and stored prices stay in NPR.
 * 1 AUD ≈ 90 NPR is a reading rate, not a settlement rate. Refresh NPR_PER_AUD_GUIDE when you want the guide updated.
 */
export const NPR_PER_AUD_GUIDE = 90;

/**
 * Rounds an AUD amount up to the next A$0.50 step, so a converted guide never sits below the raw conversion.
 * Amounts already on a A$0.50 step stay as they are. Values a hair above a step (within 1e-9, floating-point
 * noise such as 0.1 + 0.2) are treated as being on that step.
 */
export function roundUpAudHalfDollar(aud: number): number {
  if (!Number.isFinite(aud)) return aud;
  const rounded = Math.ceil(aud * 2 - 1e-9) / 2;
  // Math.ceil returns -0 for zero and tiny positive amounts; keep a plain +0.
  return rounded === 0 ? 0 : rounded;
}

/**
 * Converts an NPR amount in paisa (100 paisa = Rs 1) to the AUD guide, rounded up to the next A$0.50.
 * 0.50 AUD = NPR_PER_AUD_GUIDE * 50 paisa, so integer paisa use exact integer arithmetic and never drift.
 */
export function nprMinorToAudGuide(nprMinor: number): number {
  if (!Number.isFinite(nprMinor)) return nprMinor;
  if (Number.isInteger(nprMinor) && Number.isSafeInteger(nprMinor)) {
    const paisaPerHalfAud = NPR_PER_AUD_GUIDE * 50;
    const halves = Math.floor(nprMinor / paisaPerHalfAud) + (nprMinor % paisaPerHalfAud === 0 ? 0 : 1);
    return halves / 2;
  }
  return roundUpAudHalfDollar(nprMinor / 100 / NPR_PER_AUD_GUIDE);
}

/**
 * Display-only AUD guide, rounded up to the next A$0.50 or whole dollar (Rs 155 shows as A$2.00).
 * Checkout, carts and stored prices stay exact in NPR.
 */
export function formatAudGuide(nprMinor: number): string | null {
  if (!Number.isFinite(nprMinor) || nprMinor <= 0) return null;
  const aud = nprMinorToAudGuide(nprMinor);
  // The amount stands alone: never write "guide" after the A$ amount.
  return `≈ A$${aud.toFixed(2)}`;
}

/** Customer-facing delivery time. Stored placeholder copy is not shown. */
export function publicDeliveryTime(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "confirmed after order review") {
    return "Delivered after payment is verified";
  }
  return trimmed;
}

/** Customer-facing delivery method. Stored placeholder copy is not shown. */
export function publicDeliveryMethod(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "confirmed after order review" || trimmed.toLowerCase() === "manual digital fulfilment") {
    return "Digital delivery after payment is verified";
  }
  // The site sends no email yet, so stored email-delivery wording is not shown as a promise.
  if (/e-?mail/i.test(trimmed)) return "Digital code, after payment is verified";
  return trimmed;
}

// MTDGC support WhatsApp number (support only, never part of ordering or payment).
// Digits only with country code, as wa.me expects. Use only through whatsappLink().
export const WHATSAPP_NUMBER: string = "9779740204403";
export const WHATSAPP_DISPLAY = "+977 9740204403";
export const SUPPORT_MESSAGE = "Hi MTDGC, I need help";

export function whatsappLink(message?: string): string | null {
  if (!WHATSAPP_NUMBER) return null;
  const base = `https://wa.me/${WHATSAPP_NUMBER}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export const STATUS_LABEL: Record<string, string> = {
  available: "Available",
  low_stock: "Low stock",
  coming_soon: "Coming soon",
  out_of_stock: "Out of stock",
  temporarily_unavailable: "Temporarily unavailable",
  archived: "Archived",
};

export function isOrderable(status: string): boolean {
  return status === "available" || status === "low_stock";
}

export const PRODUCT_TYPE_LABEL = {
  software: "Software",
  subscription: "Subscription",
  gift_card: "Gift card",
  game_top_up: "Game top-up",
} as const;

export const ACCOUNT_TYPE_LABEL = {
  private: "Private account, only you use it",
  shared: "Shared account, you get one profile or seat",
  own_account: "Activated on your own account",
  licence_key: "Licence key",
} as const;

export const AVAILABILITY_LABEL: Readonly<Record<string, string>> = new Proxy(
  { available: "Available", low_stock: "Limited" },
  { get: (labels, status: string) => labels[status as keyof typeof labels] ?? "Unavailable" },
);

export function durationLabel(months: number): string | null {
  if (!Number.isInteger(months) || months <= 0) return null;
  if (months % 12 === 0) {
    const years = months / 12;
    return `${years} ${years === 1 ? "year" : "years"}`;
  }
  return `${months} ${months === 1 ? "month" : "months"}`;
}

export function percentOff(priceMinor: number, compareAtMinor?: number | null): number | null {
  if (!Number.isFinite(priceMinor) || priceMinor <= 0 ||
      compareAtMinor == null || !Number.isFinite(compareAtMinor) || compareAtMinor <= priceMinor) return null;
  return Math.floor(((compareAtMinor - priceMinor) / compareAtMinor) * 100);
}

export function categoryTypeFromSlug(slug: string): keyof typeof PRODUCT_TYPE_LABEL | null {
  switch (slug) {
    case "software": return "software";
    case "subscriptions": return "subscription";
    case "gift-cards": return "gift_card";
    case "game-top-ups": return "game_top_up";
    default: return null;
  }
}

function readSiteUrl(): string {
  let raw = "";
  try {
    const fromVite = import.meta.env?.["VITE_SITE_URL"];
    if (typeof fromVite === "string") raw = fromVite;
  } catch {
    /* bun test has no Vite env */
  }
  if (!raw && typeof process !== "undefined") {
    raw = process.env["VITE_SITE_URL"] || process.env["SITE_URL"] || "";
  }
  if (/^https?:\/\//.test(raw)) return raw.replace(/\/+$/, "");
  return "https://mtdgc.com";
}

export const SITE_URL = readSiteUrl();

export const ORDER_STEPS: Array<{ title: string; body: string; statuses: string[] }> = [
  { title: "Payment received", body: "Your payment confirmation is in. Delivery waits until the payment is verified.", statuses: ["payment_submitted", "paid"] },
  { title: "Verified", body: "Payment is verified. Your order moves on to delivery.", statuses: ["verified"] },
  { title: "Processing", body: "Your order is being prepared for delivery.", statuses: ["processing"] },
  { title: "Delivered", body: "Your order is marked delivered. For a top-up, check the account you gave us. Contact support with your order number if you need help.", statuses: ["delivered", "fulfilled", "completed"] },
];

export const ORDER_NOTICE: Record<string, string> = {
  pending: "Waiting for payment.",
  pending_payment: "Waiting for payment.",
  rejected: "We could not match the payment. See the note and upload a new proof if asked.",
  cancelled: "This order was cancelled.",
  refunded: "This order was refunded.",
};

export function orderStepIndex(status: string): number {
  return ORDER_STEPS.findIndex((step) => step.statuses.includes(status));
}

/** One customer-facing label for each persisted order status across all order views. */
export function orderStatusLabel(status: string): string {
  const step = ORDER_STEPS.find((candidate) => candidate.statuses.includes(status));
  if (step) return step.title;

  switch (status) {
    case "pending":
    case "pending_payment":
      return "Waiting for payment";
    case "rejected":
      return "Rejected";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "refunded":
      return "Refunded";
    default:
      return status;
  }
}

/** Latest time an order entered any status belonging to the given step. */
export function stepTime(stepIndex: number, events: Array<{ status: string; at: string }>): string | null {
  const step = ORDER_STEPS[stepIndex];
  if (!step) return null;
  const times = events.filter((e) => step.statuses.includes(e.status)).map((e) => e.at).sort();
  const last = times[times.length - 1];
  return last ? new Date(last).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : null;
}
