import { createMiddleware } from "@tanstack/react-start";

/**
 * Safe server-error envelopes for admin and public catalog server functions.
 *
 * Handlers already map known database errors to plain messages, but unexpected failures (missing server
 * configuration, auth middleware failures, network errors, runtime bugs) can throw raw exception text that
 * TanStack Start serializes into the _serverFn response. These middlewares let known admin and catalog
 * messages through unchanged and replace anything else with a fixed, safe message.
 */

export { ADMIN_REQUEST_UNAVAILABLE_MESSAGE } from "@/lib/admin-known-errors";
import { ADMIN_REQUEST_UNAVAILABLE_MESSAGE, isKnownAdminMessage } from "@/lib/admin-known-errors";

/** Canonical allowlist, kept as re-exports so existing imports keep working. */
export { KNOWN_ADMIN_MESSAGES as EXPECTED_ADMIN_MESSAGES, KNOWN_ADMIN_PATTERNS as EXPECTED_ADMIN_PATTERNS } from "@/lib/admin-known-errors";

export const CATALOG_UNAVAILABLE_MESSAGE = "The catalog could not be loaded right now. Please try again in a few minutes.";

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
  return isKnownAdminMessage(error.message);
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
