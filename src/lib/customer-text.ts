import { z } from "zod";

/**
 * Bounds and cleans untrusted text sent to public server functions (checkout, order tracking,
 * order view and payment proof). Pure helpers so they can be unit-tested without a database.
 */

/**
 * Invisible or dangerous characters removed from customer text:
 * - C0 controls U+0000 to U+001F and DEL U+007F, plus C1 controls U+0080 to U+009F
 * - soft hyphen U+00AD, zero-width space U+200B, word joiner U+2060, BOM U+FEFF
 * - bidi embeddings/overrides U+202A to U+202E and isolates U+2066 to U+2069 (text spoofing)
 * - interlinear annotation marks U+FFF9 to U+FFFB
 * Kept on purpose: U+200C ZWNJ and U+200D ZWJ, which Nepali and other Indic text can use for
 * conjuncts, LRM/RLM marks, and all letters, combining marks, digits and punctuation.
 */
function isUnsafeInvisible(code: number): boolean {
  return (
    code <= 0x08 ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x00ad ||
    code === 0x200b ||
    (code >= 0x202a && code <= 0x202e) ||
    code === 0x2060 ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff ||
    (code >= 0xfff9 && code <= 0xfffb)
  );
}

function removeUnsafeInvisible(value: string): string {
  let out = "";
  for (const character of value) {
    if (!isUnsafeInvisible(character.codePointAt(0) ?? 0)) out += character;
  }
  return out;
}

/** Line and paragraph separators behave like line breaks. */
const LINE_SEPARATORS = /[\u2028\u2029]/g;
/** Any tab or line break inside a single-line field becomes a space so words never merge. */
const SINGLE_LINE_BREAKS = /[\t\n\r\u2028\u2029]+/g;

export type CustomerTextOptions = { multiline?: boolean };

/** Removes unsafe invisible characters and trims. Multiline fields keep line breaks and tabs. */
export function sanitizeCustomerText(value: string, options: CustomerTextOptions = {}): string {
  // NFKC is deliberately not applied: it would rewrite legitimate compatibility characters in names.
  let text = value.normalize("NFC");
  if (options.multiline) {
    text = text.replace(/\r\n?/g, "\n").replace(LINE_SEPARATORS, "\n");
  } else {
    text = text.replace(SINGLE_LINE_BREAKS, " ");
  }
  return removeUnsafeInvisible(text).trim();
}

/** Extra raw characters allowed beyond the stored limit, for surrounding spaces and pasted invisible marks. */
export const RAW_TEXT_SLACK = 64;
/** Raw cap for opaque credentials (session bearer tokens) before they reach the auth service. */
export const MAX_BEARER_TOKEN_LENGTH = 4000;

/**
 * A bounded customer text field: rejects non-strings and oversized raw payloads first, then removes
 * unsafe invisible characters, trims, and applies the stored length limit to the cleaned text.
 */
export function customerText(max: number, options: CustomerTextOptions = {}) {
  return z
    .string()
    .max(max + RAW_TEXT_SLACK)
    .transform((value) => sanitizeCustomerText(value, options))
    .pipe(z.string().max(max));
}

/** Optional bounded customer text. Missing values stay undefined. */
export function optionalCustomerText(max: number, options: CustomerTextOptions = {}) {
  return customerText(max, options).optional();
}

/** Generic message returned when a public order request fails validation. Never includes schema details. */
export const ORDER_INPUT_INVALID_MESSAGE = "Some of your details could not be read. Please check them and try again.";

/**
 * Runs a validator and replaces schema errors (which serialize their issue list) with one plain,
 * customer-safe message. Plain messages thrown on purpose by the validator are kept unchanged.
 */
export function parsePublicInput<T>(parse: () => T, message: string = ORDER_INPUT_INVALID_MESSAGE): T {
  try {
    return parse();
  } catch (caught) {
    if (caught instanceof Error && caught.name === "Error") throw caught;
    throw new Error(message);
  }
}

/**
 * Optional admin text that may be null or missing (notes, supplier fields, dispute notes).
 * Null and missing values pass through unchanged; strings are bounded and cleaned like customer text.
 */
export function nullableCustomerText(max: number, options: CustomerTextOptions = {}) {
  return customerText(max, options).nullable().optional();
}
