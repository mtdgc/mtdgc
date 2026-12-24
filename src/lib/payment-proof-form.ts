/**
 * Pure client-side checks for the "I've paid" payment-proof form, kept separate from the component so
 * per-field validation and live error clearing can be unit-tested. The server re-checks everything
 * (size, real image container, order access) in submitPaymentProof; this only gives quick feedback.
 */

export const PAYMENT_PROOF_FORM_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PAYMENT_PROOF_FORM_MAX_BYTES = 5242880;
export const PAYMENT_PROOF_REFERENCE_MIN = 4;
export const PAYMENT_PROOF_REFERENCE_MAX = 64;

export const PAYMENT_PROOF_REFERENCE_MESSAGE = "Enter the transaction reference (4 to 64 characters).";
export const PAYMENT_PROOF_FILE_MISSING_MESSAGE = "Please attach your payment screenshot.";
export const PAYMENT_PROOF_FILE_TYPE_MESSAGE = "Please upload a JPG, PNG or WebP image.";
export const PAYMENT_PROOF_FILE_SIZE_MESSAGE = "The screenshot must be 5 MB or smaller.";
export const PAYMENT_PROOF_FILE_EMPTY_MESSAGE = "Please attach a non-empty screenshot.";

export type PaymentProofField = "reference" | "file";

/** One message per field, so a file problem never marks the reference input invalid and vice versa. */
export type PaymentProofFieldErrors = { reference: string; file: string; form: string };

export const NO_PAYMENT_PROOF_ERRORS: PaymentProofFieldErrors = { reference: "", file: "", form: "" };

/** Returns the transaction-reference error, or "" when the trimmed reference is 4 to 64 characters. */
export function validatePaymentProofReference(value: string): string {
  const trimmed = value.trim();
  return trimmed.length < PAYMENT_PROOF_REFERENCE_MIN || trimmed.length > PAYMENT_PROOF_REFERENCE_MAX
    ? PAYMENT_PROOF_REFERENCE_MESSAGE
    : "";
}

const PAYMENT_PROOF_EXTENSION_TYPES: Readonly<Record<string, (typeof PAYMENT_PROOF_FORM_TYPES)[number]>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/**
 * Some phones and in-app browsers hand over a picked screenshot with an empty MIME type. The server accepts an
 * omitted type and verifies the real file signature, so when the browser reports no type the file extension is
 * used instead; a file with neither a type nor a known extension is left for the server's signature check.
 */
export function paymentProofDeclaredType(file: { type?: string | null; name?: string | null }): string {
  const declared = (file.type ?? "").trim().toLowerCase();
  if (declared) return declared;
  const name = (file.name ?? "").trim().toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot === -1 || dot === name.length - 1) return "";
  return PAYMENT_PROOF_EXTENSION_TYPES[name.slice(dot + 1)] ?? `unknown/${name.slice(dot + 1)}`;
}

/** Returns the screenshot error, or "" when a JPG, PNG or WebP file of at most 5 MB is attached. */
export function validatePaymentProofFile(
  file: { size: number; type?: string | null; name?: string | null } | null | undefined,
): string {
  if (!file) return PAYMENT_PROOF_FILE_MISSING_MESSAGE;
  if (!(file.size > 0)) return PAYMENT_PROOF_FILE_EMPTY_MESSAGE;
  const declared = paymentProofDeclaredType(file);
  if (declared && !(PAYMENT_PROOF_FORM_TYPES as readonly string[]).includes(declared)) return PAYMENT_PROOF_FILE_TYPE_MESSAGE;
  if (file.size > PAYMENT_PROOF_FORM_MAX_BYTES) return PAYMENT_PROOF_FILE_SIZE_MESSAGE;
  return "";
}

/** Validate both fields independently so every problem is reported next to its own field. */
export function validatePaymentProofForm(
  reference: string,
  file: { size: number; type?: string | null; name?: string | null } | null | undefined,
): PaymentProofFieldErrors {
  return { reference: validatePaymentProofReference(reference), file: validatePaymentProofFile(file), form: "" };
}

export function hasPaymentProofFieldErrors(errors: PaymentProofFieldErrors): boolean {
  return Boolean(errors.reference || errors.file || errors.form);
}

/** The first invalid field in visual order, used to move focus after a failed submit. */
export function firstInvalidPaymentProofField(errors: PaymentProofFieldErrors): PaymentProofField | null {
  if (errors.reference) return "reference";
  if (errors.file) return "file";
  return null;
}

/** Clear one field's error (and any general submission error) as soon as the customer edits that field. */
export function clearPaymentProofFieldError(
  errors: PaymentProofFieldErrors,
  field: PaymentProofField,
): PaymentProofFieldErrors {
  if (!errors[field] && !errors.form) return errors;
  return { ...errors, [field]: "", form: "" };
}

/** Human-readable size for the selected screenshot, e.g. 1.4 MB or 320 KB. */
export function formatProofFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
