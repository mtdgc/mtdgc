/**
 * Pure, dependency-free file-signature (magic-byte) checks for uploaded images: customer payment
 * screenshots and the admin payment QR image. Declared MIME types and file extensions are supplied by
 * the browser and can be spoofed, so the server inspects the first bytes of the decoded upload instead.
 *
 * Allowed by policy: PNG, JPEG and WebP only. GIF, PDF, SVG and HTML are never accepted.
 */

export type ImageMagicType = "png" | "jpeg" | "webp";

export const IMAGE_MAGIC_MIME: Readonly<Record<ImageMagicType, "image/png" | "image/jpeg" | "image/webp">> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export const IMAGE_MAGIC_EXTENSION: Readonly<Record<ImageMagicType, "png" | "jpg" | "webp">> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
};

/** Customer-facing message when a payment screenshot is not a real PNG, JPEG or WebP image. */
export const PAYMENT_PROOF_MAGIC_INVALID_MESSAGE = "Please upload a valid PNG, JPG, or WebP screenshot.";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

/**
 * Returns the image type proven by the file's leading bytes, or null when the bytes are not a
 * PNG (89 50 4E 47 0D 0A 1A 0A), JPEG (FF D8 FF) or WebP (RIFF....WEBP) file.
 */
export function detectImageMagicType(bytes: Uint8Array | null | undefined): ImageMagicType | null {
  if (!bytes || typeof bytes.length !== "number") return null;
  if (startsWith(bytes, PNG_SIGNATURE)) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (
    bytes.length >= 12 &&
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "webp";
  }
  return null;
}

export type PaymentProofMagicCheck =
  | { ok: true; type: ImageMagicType; mime: "image/png" | "image/jpeg" | "image/webp" }
  | { ok: false; error: string };

/**
 * Checks a decoded payment screenshot against the allowed signatures. When the browser declared a
 * type, it must agree with the real signature, so a JPEG renamed and relabelled as PNG is rejected.
 * Browsers that omit the type are accepted when the signature itself is an allowed image.
 */
export function checkPaymentProofMagicBytes(bytes: Uint8Array, declaredMime?: string | null): PaymentProofMagicCheck {
  const detected = detectImageMagicType(bytes);
  if (!detected) return { ok: false, error: PAYMENT_PROOF_MAGIC_INVALID_MESSAGE };
  const declared = (declaredMime ?? "").trim().toLowerCase();
  const mime = IMAGE_MAGIC_MIME[detected];
  if (declared && declared !== mime) return { ok: false, error: PAYMENT_PROOF_MAGIC_INVALID_MESSAGE };
  return { ok: true, type: detected, mime };
}

export type QrImageMagicCheck =
  | { ok: true; type: ImageMagicType; mime: "image/png" | "image/jpeg" | "image/webp"; extension: "png" | "jpg" | "webp" }
  | { ok: false };

/**
 * Checks an admin payment QR upload. The declared type must be an allowed image type and must match
 * the real signature. The verified MIME type and extension are returned for storage.
 */
export function checkQrImageMagicBytes(bytes: Uint8Array, declaredMime?: string | null): QrImageMagicCheck {
  const detected = detectImageMagicType(bytes);
  if (!detected) return { ok: false };
  const declared = (declaredMime ?? "").trim().toLowerCase();
  const mime = IMAGE_MAGIC_MIME[detected];
  if (declared !== mime) return { ok: false };
  return { ok: true, type: detected, mime, extension: IMAGE_MAGIC_EXTENSION[detected] };
}
