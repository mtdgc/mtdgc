/**
 * Safe, customer-facing messages for the signed-in customer pages (/account, /orders, /wishlist).
 * Raw Supabase, Postgres, server function or fetch error text is never shown to customers.
 */

export const ORDERS_LOAD_FAILED_MESSAGE = "We could not load your orders. Please try again.";
export const ORDERS_RETRY_FAILED_STATUS = "Your orders still could not be loaded. Please try again.";
export const WISHLIST_LOAD_FAILED_MESSAGE = "Your saved products could not be loaded. Please try again.";
export const WISHLIST_RETRY_FAILED_STATUS = "Your saved products still could not be loaded. Please try again.";
export const WISHLIST_REMOVE_FAILED_MESSAGE = "That product could not be removed. Please try again.";
export const ACCOUNT_RETRY_FAILED_STATUS = "Your account details still could not be loaded. Please try again.";
export const RETRYING_STATUS = "Retrying.";
export const ORDER_RETRY_FAILED_STATUS = "This order still could not be loaded. Please try again.";
export const RETRY_SUCCEEDED_STATUS = "Loaded.";

export type CustomerErrorContext = "orders-load" | "wishlist-load" | "wishlist-remove" | "account-load";

const MESSAGES: Readonly<Record<CustomerErrorContext, string>> = {
  "orders-load": ORDERS_LOAD_FAILED_MESSAGE,
  "wishlist-load": WISHLIST_LOAD_FAILED_MESSAGE,
  "wishlist-remove": WISHLIST_REMOVE_FAILED_MESSAGE,
  "account-load": "Your account details could not be loaded right now. Please try again.",
};

/**
 * Maps any failure to a fixed customer-facing message for the given context.
 * The failure itself is deliberately ignored so database, configuration or network details never reach the page.
 */
export function customerSafeErrorMessage(_failure: unknown, context: CustomerErrorContext): string {
  return MESSAGES[context];
}
