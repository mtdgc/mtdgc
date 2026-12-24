/**
 * Pure helpers for the /order/$orderNumber "Mobile number or email" unlock form and its status announcements.
 * Kept free of React so the validation and announcement rules can be unit tested.
 */

export type OrderPageState = "loading" | "locked" | "found" | "limited" | "unavailable";

export const ORDER_UNLOCK_CONTACT_MIN_LENGTH = 3;
export const ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE = "Please enter the mobile number or email you used when ordering.";
export const ORDER_UNLOCK_CONTACT_INVALID_MESSAGE =
  "Please enter a valid email address or a phone number of 7 to 15 digits.";
export const ORDER_UNLOCK_NOT_VERIFIED_MESSAGE =
  "We could not verify those details for this order. Check the mobile number or email you used when ordering and try again.";

/** Validate the unlock contact. Returns an empty string when the value is acceptable. */
export function validateOrderUnlockContact(value: string): string {
  const who = value.trim();
  if (who.length < ORDER_UNLOCK_CONTACT_MIN_LENGTH) return ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE;
  const digits = who.replace(/\D/g, "");
  const looksEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who);
  if (!looksEmail && (digits.length < 7 || digits.length > 15)) return ORDER_UNLOCK_CONTACT_INVALID_MESSAGE;
  return "";
}

/** Polite status text announced when the order page moves between loading, locked, found and unavailable states. */
export function orderPageStatusAnnouncement(state: OrderPageState): string {
  switch (state) {
    case "loading":
      return "Loading your order.";
    case "locked":
      return "This order is locked. Enter the mobile number or email you used when ordering to view it.";
    case "limited":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "unavailable":
      return "We could not load this order right now. Please try again in a few minutes, or contact support with your order number.";
    case "found":
      return "Your order details are shown below.";
  }
}
