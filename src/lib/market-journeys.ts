import type { PaymentCurrency } from "@/lib/payments";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";

export const MARKET_JOURNEYS = ["nepal_domestic", "australia_domestic", "au_to_np_gift"] as const;
export type MarketJourney = (typeof MARKET_JOURNEYS)[number];

export type MarketJourneyMeta = {
  id: MarketJourney;
  label: string;
  shortLabel: string;
  shortBadge: string;
  flag: string;
  buyerCountry: "NP" | "AU";
  recipientCountry: "NP" | "AU";
  currency: PaymentCurrency;
  paymentSummary: string;
  description: string;
};

export const MARKET_JOURNEY_META: Record<MarketJourney, MarketJourneyMeta> = {
  nepal_domestic: {
    id: "nepal_domestic",
    label: "Nepal (NPR)",
    shortLabel: "Nepal",
    shortBadge: "Nepal (NPR)",
    flag: "🇳🇵",
    buyerCountry: "NP",
    recipientCountry: "NP",
    currency: "NPR",
    paymentSummary: "Pay in NPR by QR or bank transfer",
    description: "Order from Nepal and pay in NPR by QR or bank transfer.",
  },
  australia_domestic: {
    id: "australia_domestic",
    label: "Australia (AUD)",
    shortLabel: "Australia",
    shortBadge: "Australia (AUD)",
    flag: "🇦🇺",
    buyerCountry: "AU",
    recipientCountry: "AU",
    currency: "AUD",
    paymentSummary: "Pay in AUD by PayID",
    description: "Order from Australia and pay in AUD by PayID.",
  },
  au_to_np_gift: {
    id: "au_to_np_gift",
    label: "Australia to Nepal Gift (AUD)",
    shortLabel: "AU to Nepal Gift",
    shortBadge: "AU to Nepal Gift",
    flag: "🇦🇺→🇳🇵",
    buyerCountry: "AU",
    recipientCountry: "NP",
    currency: "AUD",
    paymentSummary: "Pay in AUD by PayID for a digital gift delivered to Nepal",
    description: "Pay in AUD by PayID from Australia to send a digital gift to someone in Nepal. Digital gift orders only, not a cash transfer or remittance service.",
  },
};

export const MARKET_JOURNEY_LIST: readonly MarketJourneyMeta[] = MARKET_JOURNEYS.map(
  (journey) => MARKET_JOURNEY_META[journey],
);

export const GIFT_RECIPIENT_SAFETY_NOTE =
  "Enter a Nepal phone/WhatsApp number or email for gift delivery. We never ask for passwords or OTPs.";

export const JOURNEY_CURRENCY_MISMATCH_MESSAGE =
  "Order journey: The selected checkout option does not match your cart currency.";

export function isMarketJourney(value: unknown): value is MarketJourney {
  return typeof value === "string" && (MARKET_JOURNEYS as readonly string[]).includes(value);
}

export function getMarketJourneyMeta(journey: MarketJourney): MarketJourneyMeta {
  return MARKET_JOURNEY_META[journey];
}

export function defaultJourneyForCurrency(currency: PaymentCurrency): MarketJourney {
  return currency === "AUD" ? "australia_domestic" : "nepal_domestic";
}

export function isJourneyCurrencyCompatible(journey: MarketJourney, currency: PaymentCurrency): boolean {
  return MARKET_JOURNEY_META[journey].currency === currency;
}

/**
 * Resolve a stored order's market journey safely.
 * Uses the explicit market_journey when valid and compatible with the order's currency;
 * otherwise falls back to currency so historical orders without the column render cleanly.
 */
export function inferOrderMarketJourney(order: {
  market_journey?: string | null | undefined;
  currency?: string | null | undefined;
}): MarketJourney {
  const orderCurrency: PaymentCurrency | null =
    order.currency === "AUD" ? "AUD" : order.currency === "NPR" ? "NPR" : null;
  if (isMarketJourney(order.market_journey)) {
    if (!orderCurrency || isJourneyCurrencyCompatible(order.market_journey, orderCurrency)) {
      return order.market_journey;
    }
  }
  return orderCurrency === "AUD" ? "australia_domestic" : "nepal_domestic";
}

export type GiftRecipientInput = {
  recipientName?: string | null | undefined;
  recipientContact?: string | null | undefined;
  giftNote?: string | null | undefined;
};

export type NormalizedGiftRecipient = {
  recipientName: string | null;
  recipientContact: string | null;
  giftNote: string | null;
};

export type GiftRecipientValidationResult =
  | { ok: true; normalized: NormalizedGiftRecipient }
  | { ok: false; field: "recipientName" | "recipientContact" | "giftNote"; error: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHAR_PATTERN = /^[\d\s+()\-.]+$/;

function isValidRecipientContact(value: string): boolean {
  if (EMAIL_PATTERN.test(value)) return true;
  if (!PHONE_CHAR_PATTERN.test(value)) return false;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function validateGiftRecipient(
  journey: MarketJourney,
  input: GiftRecipientInput,
): GiftRecipientValidationResult {
  if (journey !== "au_to_np_gift") {
    return {
      ok: true,
      normalized: {
        recipientName: null,
        recipientContact: null,
        giftNote: null,
      },
    };
  }

  const recipientName = (input.recipientName ?? "").trim();
  const recipientContact = (input.recipientContact ?? "").trim();
  const giftNote = (input.giftNote ?? "").trim();

  if (recipientName.length < 2 || recipientName.length > 80) {
    return {
      ok: false,
      field: "recipientName",
      error: "Nepal gift recipient: Enter the recipient's name (2 to 80 characters).",
    };
  }
  if (findUnsafeCustomerRequirement([recipientName])) {
    return {
      ok: false,
      field: "recipientName",
      error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
    };
  }

  if (recipientContact.length < 5 || recipientContact.length > 120 || !isValidRecipientContact(recipientContact)) {
    return {
      ok: false,
      field: "recipientContact",
      error: "Nepal gift recipient: Enter a valid Nepal phone/WhatsApp number or email address.",
    };
  }
  if (findUnsafeCustomerRequirement([recipientContact])) {
    return {
      ok: false,
      field: "recipientContact",
      error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
    };
  }

  if (giftNote.length > 240) {
    return {
      ok: false,
      field: "giftNote",
      error: "Nepal gift recipient: Keep the gift message to 240 characters or fewer.",
    };
  }
  if (giftNote && findUnsafeCustomerRequirement([giftNote])) {
    return {
      ok: false,
      field: "giftNote",
      error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
    };
  }

  return {
    ok: true,
    normalized: {
      recipientName,
      recipientContact,
      giftNote: giftNote || null,
    },
  };
}

/**
 * Fallback note formatter used only if the database has not received the market_journey
 * migration yet, so AU-to-Nepal gift recipient details are never lost during zero-downtime deploys.
 */
export function formatGiftRecipientFallbackNote(
  existingNote: string,
  recipient: NormalizedGiftRecipient,
): string {
  const parts: string[] = [];
  const trimmedNote = existingNote.trim();
  if (trimmedNote) parts.push(trimmedNote);
  const giftLines = [
    "[AU to Nepal Gift]",
    recipient.recipientName ? `Recipient: ${recipient.recipientName}` : null,
    recipient.recipientContact ? `Contact: ${recipient.recipientContact}` : null,
    recipient.giftNote ? `Gift note: ${recipient.giftNote}` : null,
  ].filter(Boolean);
  if (giftLines.length > 1) {
    parts.push(giftLines.join(" | "));
  }
  return parts.join("\n").slice(0, 1000);
}

const JOURNEY_COLUMN_NAMES = [
  "market_journey",
  "recipient_name",
  "recipient_contact",
  "gift_note",
] as const;

/**
 * Detects Postgres 42703 (undefined_column) or PostgREST PGRST204 (missing column in schema cache)
 * so checkout and order reads degrade gracefully before the SQL migration is applied.
 */
export function isMissingJourneyColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof record.code === "string" ? record.code : "";
  const combined = [record.message, record.details, record.hint]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();

  if (code === "42703" || code === "PGRST204") {
    return !combined || JOURNEY_COLUMN_NAMES.some((col) => combined.includes(col)) || combined.includes("column");
  }
  return (
    JOURNEY_COLUMN_NAMES.some((col) => combined.includes(col)) &&
    (combined.includes("does not exist") || combined.includes("schema cache") || combined.includes("could not find"))
  );
}

/**
 * Gift badge and recipient for an order card on /orders and /account.
 * Only Australia to Nepal gift orders get a badge; the recipient name is shown only when present.
 */
export function orderGiftBadge(order: {
  marketJourney?: string | null | undefined;
  market_journey?: string | null | undefined;
  currency?: string | null | undefined;
  recipientName?: string | null | undefined;
  recipient_name?: string | null | undefined;
}): { badge: string; recipientName: string | null } | null {
  const journey = inferOrderMarketJourney({
    market_journey: order.marketJourney ?? order.market_journey,
    currency: order.currency,
  });
  if (journey !== "au_to_np_gift") return null;
  const name = (order.recipientName ?? order.recipient_name ?? "").trim();
  return { badge: getMarketJourneyMeta("au_to_np_gift").shortBadge, recipientName: name || null };
}
