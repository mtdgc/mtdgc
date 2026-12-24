import { UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";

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

/** Plain messages thrown on purpose by admin.functions.ts, its helpers and client-side admin checks. */
const EXPECTED_ADMIN_UI_MESSAGES: ReadonlySet<string> = new Set([
  "Add a note before rejecting a payment.",
  "Add a note explaining the rejection",
  "Admin access required",
  "Choose an image",
  "Could not approve the review",
  "Could not archive supplier",
  "Could not archive the option",
  "Could not archive the product",
  "Could not change the status",
  "Could not check existing names",
  "Could not check transaction references. Payment was not verified.",
  "Could not check transaction references. Verification is unavailable.",
  "Could not create order dispute",
  "Could not create the product",
  "Could not find a free option code",
  "Could not find a free option code for the copy",
  "Could not find a free web address for the copy",
  "Could not load admin audit logs",
  "Could not load catalog variants",
  "Could not load dispute",
  "Could not load order disputes",
  "Could not load orders for disputes",
  "Could not load payments to verify",
  "Could not load supplier register",
  "Could not load the catalog",
  "Could not load the categories",
  "Could not load the order dashboard. Counts and metrics are unavailable.",
  "Could not load variant unit economics",
  "Could not open the screenshot",
  "Could not save payment settings",
  "Could not save supplier",
  "Could not save the QR image",
  "Could not save the category",
  "Could not save the note",
  "Could not save the option",
  "Could not save the payment review. Fulfilment remains blocked until the proof is verified.",
  "Could not save the product",
  "Could not save variant unit economics",
  "Could not update order dispute",
  "Could not update the order",
  "Could not update the product",
  "Could not upload the QR image",
  "Could not verify linked order",
  "Dispute not found",
  "Invalid upload",
  "Order disputes table is not yet migrated on this database.",
  "Order not found or access denied",
  "Order not found",
  "Proof not found",
  "Supplier register table is not yet migrated on this database.",
  "That SKU is already used",
  "That slug is already used",
  "That web address is already used",
  "The uploaded file does not look like a valid PNG, JPG, or WEBP image",
  "This admin action could not be completed right now. Please try again in a few minutes.",
  "This order changed or could not be updated. Refresh and try again.",
  "This order is no longer waiting for verification",
  "This proof has already been reviewed",
  "Unit economics table is not yet migrated on this database.",
  "Use a PNG, JPG or WEBP image",
  "The selected image is empty",
  "The image must be 2 MB or smaller",
  "Supplier name must be between 2 and 120 characters.",
  "Supplier status must be active, paused, or archived.",
  "Region focus must be nepal, australia, or both.",
  "Settlement currency must be NPR, AUD, or USD.",
  "Supplier ID must be a valid UUID.",
  "Variant ID must be a valid UUID.",
  "Cost currency must be NPR, AUD, or USD.",
  "Cost amount must be a non-negative number.",
  "FX rate to NPR must be greater than zero.",
  "FX buffer percentage must be between 0 and 50.",
  "Payment fee percentage must be between 0 and 50.",
  "Fixed fee in NPR must be a non-negative number.",
  "Select a valid dispute type.",
  "Enter a reason of at least 5 characters.",
  "Reason must be 1000 characters or fewer.",
  "Select a valid dispute status.",
  "Resolution note must be 1000 characters or fewer.",
  "Refund reference must be 120 characters or fewer.",
  "Refund amount must be zero or greater.",
  "Refund currency must be NPR, AUD, or USD.",
  "Suppliers requiring customer passwords, OTPs, or account credentials cannot be registered.",
  "Payment must be verified for this order before processing or delivery. Use Payments to verify; a screenshot alone is not settlement evidence.",
  "This transaction reference is attached to another order. Verification is blocked pending admin review.",
  UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
]);

/** Templated admin messages: import SKU clashes, dispute transitions and order-state transition refusals. */
const EXPECTED_ADMIN_UI_PATTERNS: readonly RegExp[] = [
  /^Option code [A-Za-z0-9._-]{1,80} is already used$/,
  /^Cannot change dispute status from [a-z_]{1,40} to [a-z_]{1,40}\.$/,
  /^This order is [\w ]{1,40}, which is final, so its status cannot be changed\.$/,
  /^An order that is [\w ]{1,40} cannot be changed to [\w ]{1,40}\. Allowed next statuses: [\w ,]{1,200}\.$/,
  /^This order has an unrecognised status \("[^"]{0,80}"\), so its status cannot be changed here\.$/,
  /^"[^"]{0,80}" is not a recognised order status\.$/,
  /^Unauthorized: [A-Za-z ]{1,60}$/,
];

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
  if (EXPECTED_ADMIN_UI_MESSAGES.has(message)) return true;
  return EXPECTED_ADMIN_UI_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Returns the intentional admin message when the failure carries one, otherwise the fixed fallback.
 */
export function adminSafeErrorMessage(failure: unknown, fallback: string): string {
  const message = failureMessage(failure);
  if (message !== null && isExpectedAdminUiMessage(message)) return message;
  return fallback;
}
