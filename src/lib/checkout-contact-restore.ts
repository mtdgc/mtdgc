import { isMarketJourney, type MarketJourney } from "@/lib/market-journeys";

/** Contact and gift details remembered for this browser tab while checkout is in progress. */
export type RestoredCheckoutContact = {
  name?: string;
  phone?: string;
  email?: string;
  note?: string;
  journey?: MarketJourney;
  recipientName?: string;
  recipientContact?: string;
  giftNote?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Restore saved checkout details without trusting the stored shape. Each field is kept only when it is a
 * non-empty string, so a damaged sessionStorage entry (numbers, objects, arrays) can never reach the form
 * and crash checkout with "trim is not a function". Invalid fields are skipped one by one.
 */
export function restoreCheckoutContact(stored: unknown): RestoredCheckoutContact {
  if (!isRecord(stored)) return {};
  const out: RestoredCheckoutContact = {};
  for (const key of ["name", "phone", "email", "note", "recipientName", "recipientContact", "giftNote"] as const) {
    const value = stored[key];
    if (typeof value === "string" && value.length > 0) out[key] = value;
  }
  if (isMarketJourney(stored["journey"])) out.journey = stored["journey"];
  return out;
}
