import { z } from "zod";

import { sanitizeCustomerText } from "@/lib/customer-text";

import { isSupportedOrderReference, normalizeOrderReference } from "@/lib/order-reference";
import { PAYMENT_PROOF_MAX_BYTES } from "@/lib/payment-proof-image";

/**
 * Pure checkout and order-flow input checks, separated from the server
 * functions so bounds can be unit-tested without a database.
 */

/** Maximum number of customer detail fields accepted per cart line. */
export const MAX_ORDER_LINE_FIELDS = 20;

/** Declared MIME types accepted for payment screenshots (the decoder re-checks the real container). */
export const PAYMENT_PROOF_ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const PAYMENT_PROOF_INVALID_TYPE_MESSAGE = "Please upload a valid JPG, PNG or WebP image.";
export const PAYMENT_PROOF_EMPTY_MESSAGE = "Please attach a non-empty screenshot.";
export const PAYMENT_PROOF_TOO_LARGE_MESSAGE = "The screenshot must be 5 MB or smaller.";

/** True when a cart line carries a reasonable number of customer detail fields. */
export function hasBoundedOrderLineFields(fields: Record<string, unknown> | null | undefined): boolean {
  if (!fields || typeof fields !== "object") return false;
  return Object.keys(fields).length <= MAX_ORDER_LINE_FIELDS;
}

/**
 * True when the value looks like an MTDGC order reference (current or historical).
 * Used to reject malformed lookups before they reach the database.
 */
export function isPlausibleOrderNumber(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 4 || trimmed.length > 40) return false;
  return isSupportedOrderReference(trimmed);
}

export type PaymentProofFileCheck = { ok: true } | { ok: false; error: string };

/**
 * Check a payment screenshot's declared size and MIME type before reading its
 * bytes. Empty or unusual declared types are left to the decoder, which sniffs
 * the real container, so legitimate uploads from browsers that omit the type
 * keep working.
 */
export function checkPaymentProofFile(file: { size: number; type?: string | null }): PaymentProofFileCheck {
  if (!(file.size > 0)) return { ok: false, error: PAYMENT_PROOF_EMPTY_MESSAGE };
  if (file.size > PAYMENT_PROOF_MAX_BYTES) return { ok: false, error: PAYMENT_PROOF_TOO_LARGE_MESSAGE };
  const declared = (file.type ?? "").trim().toLowerCase();
  if (declared && !(PAYMENT_PROOF_ALLOWED_MIME_TYPES as readonly string[]).includes(declared)) {
    return { ok: false, error: PAYMENT_PROOF_INVALID_TYPE_MESSAGE };
  }
  return { ok: true };
}

/** Longest raw order reference accepted before normalization (leaves room for "#", spaces and padding). */
export const ORDER_REFERENCE_RAW_MAX_LENGTH = 80;

/**
 * Server-side order-reference schema shared by order lookup, order view and payment-proof submission.
 * Bounds the raw input, then applies the same normalizeOrderReference() used on /track-order (NFKC folds
 * full-width characters, whitespace is removed, leading "#" characters are stripped, uppercased), so a
 * pasted "#mt..." or full-width reference resolves to the stored order number. The normalized value is
 * still checked by isPlausibleOrderNumber() before any database query, and access checks are unchanged.
 */
export const orderReferenceInput = z
  .string()
  .max(ORDER_REFERENCE_RAW_MAX_LENGTH)
  // Invisible control, zero-width and bidi characters pasted with a reference are removed before normalizing.
  .transform((value) => normalizeOrderReference(sanitizeCustomerText(value)));

/**
 * Normalize an untrusted order reference and return it only when it is a plausible MTDGC reference.
 * Returns null for non-strings, oversized input and malformed references.
 */
export function normalizeOrderReferenceInput(value: unknown): string | null {
  const parsed = orderReferenceInput.safeParse(value);
  if (!parsed.success) return null;
  return isPlausibleOrderNumber(parsed.data) ? parsed.data : null;
}

/** Safe customer-facing message for a failed order lookup or order view. */
export const ORDER_LOOKUP_NOT_FOUND_MESSAGE = "We could not find an order with those details.";
