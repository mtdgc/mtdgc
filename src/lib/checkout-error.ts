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
 */
export function checkoutErrorMessage(raw: string): string {
  const message = raw.trim();
  if (!message || message.length > 240) return GENERIC;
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
