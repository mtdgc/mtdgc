import { SUPPORT_ISSUE_TYPES, type SupportIssueType } from "@/lib/support-issues";

export const MAX_CATALOG_SLUG_LENGTH = 160;
export const MAX_QR_IMAGE_BYTES = 2 * 1024 * 1024;
export const ALLOWED_QR_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_DISPUTE_REFUND_AMOUNT = 10_000_000;
export const MAX_SUPPORT_ORDER_NUMBER_LENGTH = 40;
export const MIN_SUPPORT_DESCRIPTION_LENGTH = 5;
export const MAX_SUPPORT_DESCRIPTION_LENGTH = 2000;
export const MAX_PROFILE_DISPLAY_NAME_LENGTH = 80;
export const MAX_PROFILE_PHONE_LENGTH = 30;
export const MAX_PROFILE_EMAIL_LENGTH = 120;

const CATALOG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Accepts only http(s) URLs so javascript:, data:, or vbscript: URLs cannot enter product records. */
export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/** Validates a public catalog or category slug before hitting Supabase. */
export function isValidCatalogSlug(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CATALOG_SLUG_LENGTH) return false;
  return CATALOG_SLUG_PATTERN.test(trimmed);
}

/** Checks MIME type and byte-size bounds for admin payment QR uploads before reading bytes. */
export function validateQrImageFile(file: { type: string; size: number }): { ok: true } | { ok: false; error: string } {
  if (!ALLOWED_QR_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_QR_IMAGE_TYPES)[number])) {
    return { ok: false, error: "Use a PNG, JPG or WEBP image" };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "The selected image is empty" };
  }
  if (file.size > MAX_QR_IMAGE_BYTES) {
    return { ok: false, error: "The image must be 2 MB or smaller" };
  }
  return { ok: true };
}

/** Verifies file magic bytes match PNG, JPEG, or WEBP so renamed non-image files cannot be uploaded. */
export function hasValidImageMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

const SAFE_IMPORT_ERROR_PATTERNS = [
  /^That web address is already used$/,
  /^Could not (?:create|update|save) the (?:product|option)$/,
  /^Option code [A-Za-z0-9._-]+ is already used$/,
  /^MTDGC never asks customers for/i,
  /^Image URL must start with https?:\/\//,
];

/** Converts thrown validation/DB errors during catalog import into safe, concise messages. */
export function formatSafeImportError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const msg = err.message.trim();
  if (!msg) return fallback;
  if (SAFE_IMPORT_ERROR_PATTERNS.some((pattern) => pattern.test(msg))) return msg;
  // ZodError exposes an issues array; extract the first concise human-readable message if safe.
  if ("issues" in err && Array.isArray((err as { issues?: unknown[] }).issues)) {
    const first = (err as { issues: { message?: unknown; path?: unknown[] }[] }).issues[0];
    if (first && typeof first.message === "string" && first.message.length <= 160 && !first.message.startsWith("[")) {
      const field = Array.isArray(first.path) && first.path.length > 0 ? String(first.path[0]) : "";
      return field ? `Invalid ${field}: ${first.message}` : first.message;
    }
  }
  return fallback;
}

export type SupportTicketInput = {
  issueType: string;
  orderNumber: string;
  description: string;
};

export type ValidatedSupportTicket = {
  issue_type: SupportIssueType;
  order_number: string | null;
  description: string;
};

/** Validates and normalises customer support ticket fields before submitting to Supabase. */
export function validateSupportTicketInput(
  input: SupportTicketInput,
): { ok: true; data: ValidatedSupportTicket } | { ok: false; error: string } {
  const issueType = SUPPORT_ISSUE_TYPES.includes(input.issueType as SupportIssueType)
    ? (input.issueType as SupportIssueType)
    : null;
  if (!issueType) {
    return { ok: false, error: "Choose a valid issue type." };
  }
  const orderNumber = input.orderNumber.trim().toUpperCase();
  if (orderNumber.length > MAX_SUPPORT_ORDER_NUMBER_LENGTH) {
    return { ok: false, error: `Order number must be ${MAX_SUPPORT_ORDER_NUMBER_LENGTH} characters or fewer.` };
  }
  const description = input.description.trim();
  if (description.length < MIN_SUPPORT_DESCRIPTION_LENGTH) {
    return { ok: false, error: "Please describe the problem in at least a few words." };
  }
  if (description.length > MAX_SUPPORT_DESCRIPTION_LENGTH) {
    return { ok: false, error: `Keep your message under ${MAX_SUPPORT_DESCRIPTION_LENGTH} characters.` };
  }
  return {
    ok: true,
    data: {
      issue_type: issueType,
      order_number: orderNumber || null,
      description,
    },
  };
}

export type ProfileInput = {
  displayName: string;
  phone: string;
  deliveryEmail: string;
};

export type ValidatedProfile = {
  display_name: string;
  phone: string;
  delivery_email: string;
};

/** Validates and bounds customer profile fields before saving to Supabase. */
export function validateProfileInput(
  input: ProfileInput,
): { ok: true; data: ValidatedProfile } | { ok: false; error: string } {
  const displayName = input.displayName.trim();
  const phone = input.phone.trim();
  const deliveryEmail = input.deliveryEmail.trim();

  if (displayName.length > MAX_PROFILE_DISPLAY_NAME_LENGTH) {
    return { ok: false, error: `Display name must be ${MAX_PROFILE_DISPLAY_NAME_LENGTH} characters or fewer.` };
  }
  if (phone.length > MAX_PROFILE_PHONE_LENGTH) {
    return { ok: false, error: `Mobile number must be ${MAX_PROFILE_PHONE_LENGTH} characters or fewer.` };
  }
  if (deliveryEmail.length > MAX_PROFILE_EMAIL_LENGTH) {
    return { ok: false, error: `Contact email must be ${MAX_PROFILE_EMAIL_LENGTH} characters or fewer.` };
  }
  if (deliveryEmail && !SIMPLE_EMAIL_PATTERN.test(deliveryEmail)) {
    return { ok: false, error: "Enter a valid contact email address." };
  }
  return {
    ok: true,
    data: {
      display_name: displayName,
      phone,
      delivery_email: deliveryEmail,
    },
  };
}
