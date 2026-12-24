import { JOURNEY_CURRENCY_MISMATCH_MESSAGE } from "@/lib/market-journeys";
import { UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";

export const MIXED_CURRENCY_MESSAGE = "Nepal (NPR) and Australia (AUD) items must be ordered separately. Remove one region's items from your cart.";
export const AUD_CHECKOUT_CLOSED_MESSAGE = "Australian (AUD) checkout opens when PayID is available. PayID is coming soon.";

const SAFE_PREFIXES = [
  JOURNEY_CURRENCY_MISMATCH_MESSAGE,
  "Nepal gift recipient:",
  MIXED_CURRENCY_MESSAGE,
  AUD_CHECKOUT_CLOSED_MESSAGE,
  "An item in your cart is no longer available",
  "This item's price currency is not supported",
  "Too many orders from this connection",
  "Reserved order metadata cannot be supplied",
  UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
];

export const CHECKOUT_GENERIC_ERROR = "We could not save your order. Please check your connection and try again.";
const GENERIC = CHECKOUT_GENERIC_ERROR;

/**
 * Map a placeOrder failure to text the customer can act on. Only known,
 * customer-written server messages pass through (stock, currency, throttle and
 * "Field: problem" detail checks); anything else gets the generic message so
 * internal errors are never shown.
 *
 * Internal infrastructure wording (configuration, environment variables, Supabase, Postgres, database,
 * secrets, keys, tokens, stack traces). Any message containing it is replaced by the generic error, even
 * when it is shaped like a "Label: problem" detail check or starts with a known prefix.
 */
const INTERNAL_DETAIL_PATTERN =
  /\b(?:env|environment|config|configuration|supabase|postgres|postgresql|postgrest|pg|database|db|sql|relation|column|schema|secret|secrets|key|keys|apikey|token|jwt|service[_ ]role|stack|econn\w*|etimedout)\b|SUPABASE_|SERVICE_ROLE|process\.env|\bat\s+\S+\s+\(/i;

/** True when a message mentions internal configuration, database or credential details. */
export function mentionsInternalDetails(message: string): boolean {
  return INTERNAL_DETAIL_PATTERN.test(message);
}

export function checkoutErrorMessage(raw: string): string {
  const message = raw.trim();
  if (!message || message.length > 240) return GENERIC;
  if (mentionsInternalDetails(message)) return GENERIC;
  if (SAFE_PREFIXES.some((prefix) => message.startsWith(prefix))) {
    return message.startsWith("An item in your cart is no longer available")
      ? `${message} Remove it from your cart and try again.`
      : message;
  }
  if (/^(unauthori[sz]ed|error|typeerror|http)/i.test(message)) return GENERIC;
  // Required-detail checks throw "Label: what to fix" with plain words only.
  if (/^[A-Za-z0-9 ()/'&.-]{2,60}: [^{}[\]<>]{2,180}$/.test(message)) return message;
  return GENERIC;
}

/**
 * Shown when placing an order takes longer than the checkout wait. The request is not cancelled, and the
 * order button stays locked until it finishes, so a retry can never create a second order while the first
 * is still being saved. All typed details and the cart stay as they are.
 */
export const CHECKOUT_SLOW_ORDER_MESSAGE =
  "Your order is taking longer than usual to save. Please keep this page open: it will update by itself when the order is saved. Do not place the order again, or check Track order first.";
