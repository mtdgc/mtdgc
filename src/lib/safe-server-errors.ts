import { createMiddleware } from "@tanstack/react-start";

import { DUPLICATE_REFERENCE_ERROR, PAYMENT_GATE_ERROR } from "@/lib/payment-verification";
import { UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import { SUPPLIER_CREDENTIALS_ERROR } from "@/lib/unit-economics";

/**
 * Safe server-error envelopes for admin and public catalog server functions.
 *
 * Handlers already map known database errors to plain messages, but unexpected failures (missing server
 * configuration, auth middleware failures, network errors, runtime bugs) can throw raw exception text that
 * TanStack Start serializes into the _serverFn response. These middlewares let known admin and catalog
 * messages through unchanged and replace anything else with a fixed, safe message.
 */

export const ADMIN_REQUEST_UNAVAILABLE_MESSAGE =
  "This admin action could not be completed right now. Please try again in a few minutes.";

export const CATALOG_UNAVAILABLE_MESSAGE = "The catalog could not be loaded right now. Please try again in a few minutes.";

/** Plain messages thrown on purpose by admin.functions.ts and the helpers it calls. */
export const EXPECTED_ADMIN_MESSAGES: ReadonlySet<string> = new Set([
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
  "Could not save the note",
  "Could not save the payment review. Fulfilment remains blocked until the proof is verified.",
  "Could not save variant unit economics",
  "Could not update order dispute",
  "Could not update the order",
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
  PAYMENT_GATE_ERROR,
  DUPLICATE_REFERENCE_ERROR,
  UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE,
  SUPPLIER_CREDENTIALS_ERROR,
]);

/** Templated admin messages: import SKU clashes, dispute transitions and order-state transition refusals. */
export const EXPECTED_ADMIN_PATTERNS: readonly RegExp[] = [
  /^Option code [A-Za-z0-9._-]{1,80} is already used$/,
  /^Cannot change dispute status from [a-z_]{1,40} to [a-z_]{1,40}\.$/,
  /^This order is [\w ]{1,40}, which is final, so its status cannot be changed\.$/,
  /^An order that is [\w ]{1,40} cannot be changed to [\w ]{1,40}\. Allowed next statuses: [\w ,]{1,200}\.$/,
  /^This order has an unrecognised status \("[^"]{0,80}"\), so its status cannot be changed here\.$/,
  /^"[^"]{0,80}" is not a recognised order status\.$/,
  /^Unauthorized: [A-Za-z ]{1,60}$/,
];

/** Plain messages thrown on purpose by catalog.functions.ts. */
export const EXPECTED_CATALOG_MESSAGES: ReadonlySet<string> = new Set([
  "Invalid catalog address.",
  "Could not load the catalog.",
  "Could not load this product.",
  "Could not load this category.",
]);

function isPlainError(error: unknown): error is Error {
  return error instanceof Error && error.name === "Error";
}

/** Input validation failures (zod) are expected admin feedback and keep their existing shape. */
function isValidationError(error: unknown): boolean {
  return error instanceof Error && error.name === "ZodError";
}

export function isExpectedAdminError(error: unknown): boolean {
  if (isValidationError(error)) return true;
  if (!isPlainError(error)) return false;
  if (EXPECTED_ADMIN_MESSAGES.has(error.message)) return true;
  return EXPECTED_ADMIN_PATTERNS.some((pattern) => pattern.test(error.message));
}

export function isExpectedCatalogError(error: unknown): boolean {
  return isPlainError(error) && EXPECTED_CATALOG_MESSAGES.has(error.message);
}

/** Redirects, not-found results and raw responses are control flow, never errors to rewrite. */
function isControlFlow(value: unknown): boolean {
  if (value instanceof Response) return true;
  return value != null && typeof value === "object" && ("statusCode" in value || "isNotFound" in value);
}

export const safeAdminServerErrors = createMiddleware({ type: "function" }).server(async ({ next }) => {
  try {
    return await next();
  } catch (caught) {
    if (isControlFlow(caught) || isExpectedAdminError(caught)) throw caught;
    // Never log the raw error: it can carry configuration names or database details.
    console.error("[admin] request failed unexpectedly");
    throw new Error(ADMIN_REQUEST_UNAVAILABLE_MESSAGE);
  }
});

export const safeCatalogServerErrors = createMiddleware({ type: "function" }).server(async ({ next }) => {
  try {
    return await next();
  } catch (caught) {
    if (isControlFlow(caught) || isExpectedCatalogError(caught)) throw caught;
    console.error("[catalog] request failed unexpectedly");
    throw new Error(CATALOG_UNAVAILABLE_MESSAGE);
  }
});
