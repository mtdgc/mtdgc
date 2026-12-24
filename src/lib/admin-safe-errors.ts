import { isKnownAdminMessage } from "@/lib/admin-known-errors";

/**
 * Safe, admin-facing messages for unexpected failures in the admin UI.
 * Messages our own server functions and admin form checks throw on purpose are kept, because they tell staff
 * what to fix. Anything else (network errors, database or Postgres internals, configuration or env-var names,
 * stack traces, runtime bugs) is replaced with a fixed fallback. Only imported by admin modules.
 */

export const ADMIN_RETRYING_STATUS = "Retrying.";
export const ADMIN_RETRY_FAILED_STATUS = "Still could not load. Please try again.";
export const ADMIN_RETRY_SUCCEEDED_STATUS = "Loaded.";

export const ADMIN_DATA_LOAD_FAILED_MESSAGE = "Some admin data could not be loaded. Please try again.";
export const ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE = "Could not load order metrics. Please try again.";
export const ADMIN_CATEGORIES_LOAD_FAILED_MESSAGE = "Categories could not be loaded. Please try again.";
export const ADMIN_PAYMENT_SETTINGS_LOAD_FAILED_MESSAGE = "Could not load payment settings. Please try again.";
export const ADMIN_PAYMENTS_TO_VERIFY_LOAD_FAILED_MESSAGE = "Could not load payments to verify. Please try again.";

/** Text that must never be shown even if it slipped into an otherwise expected message. */
const UNSAFE_TEXT = /SUPABASE|SERVICE_ROLE|environment variable|process\.env|\brelation\b|permission denied|PGRST|postgres|duplicate key|violates|constraint|\bstack\b|\n\s*at\s|JWT|Failed to fetch|NetworkError|Load failed|ECONN|ETIMEDOUT|undefined is not|null is not|is not a function/i;

function failureMessage(failure: unknown): string | null {
  if (failure instanceof Error) return failure.message;
  if (failure && typeof failure === "object" && "message" in failure) {
    const message = (failure as { message: unknown }).message;
    return typeof message === "string" ? message : null;
  }
  return null;
}

/** True when the failure carries a message our own admin code produced on purpose. */
export function isExpectedAdminUiMessage(message: string): boolean {
  if (!message || message.length > 600 || UNSAFE_TEXT.test(message)) return false;
  return isKnownAdminMessage(message);
}

/**
 * Returns the intentional admin message when the failure carries one, otherwise the fixed fallback.
 */
export function adminSafeErrorMessage(failure: unknown, fallback: string): string {
  const message = failureMessage(failure);
  if (message !== null && isExpectedAdminUiMessage(message)) return message;
  return fallback;
}
