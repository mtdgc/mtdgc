import {
  MAX_SUPPORT_DESCRIPTION_LENGTH,
  MAX_SUPPORT_ORDER_NUMBER_LENGTH,
  MIN_SUPPORT_DESCRIPTION_LENGTH,
} from "@/lib/server-input-validation";
import { SUPPORT_ISSUE_TYPES, type SupportIssueType } from "@/lib/support-issues";
import { RAW_TEXT_SLACK, sanitizeCustomerText } from "@/lib/customer-text";

/**
 * Server-side rules for a support request saved through submitSupportTicket.
 * Pure helpers so every rule is unit-tested without a database.
 */

export type SupportSubmitResult =
  | { status: "sent" }
  | { status: "signin" }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

export type SupportTicketRow = {
  issue_type: SupportIssueType;
  order_number: string | null;
  description: string;
};

export const SUPPORT_INPUT_UNREADABLE_MESSAGE =
  "Some of your details could not be read. Please check them and try again.";

function readField(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : null;
}

/**
 * Validates and cleans an untrusted support request payload on the server.
 * The issue type must be one of the allowed options, the order number is capped at 40 characters and
 * upper-cased, the description must be 5 to 2000 characters, and control, zero-width and bidi-override
 * characters are removed (Nepali text, ZWNJ/ZWJ and description line breaks are kept).
 */
export function validateSupportTicketSubmission(
  input: unknown,
): { ok: true; data: SupportTicketRow } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: SUPPORT_INPUT_UNREADABLE_MESSAGE };
  }
  const record = input as Record<string, unknown>;
  const issueType = readField(record, "issueType");
  const orderNumberRaw = readField(record, "orderNumber");
  const descriptionRaw = readField(record, "description");
  if (issueType === null || orderNumberRaw === null || descriptionRaw === null) {
    return { ok: false, error: SUPPORT_INPUT_UNREADABLE_MESSAGE };
  }
  if (
    issueType.length > 100 ||
    orderNumberRaw.length > MAX_SUPPORT_ORDER_NUMBER_LENGTH + RAW_TEXT_SLACK ||
    descriptionRaw.length > MAX_SUPPORT_DESCRIPTION_LENGTH + RAW_TEXT_SLACK
  ) {
    return { ok: false, error: SUPPORT_INPUT_UNREADABLE_MESSAGE };
  }
  if (!(SUPPORT_ISSUE_TYPES as readonly string[]).includes(issueType)) {
    return { ok: false, error: "Choose a valid issue type." };
  }
  const orderNumber = sanitizeCustomerText(orderNumberRaw).toUpperCase();
  if (orderNumber.length > MAX_SUPPORT_ORDER_NUMBER_LENGTH) {
    return { ok: false, error: `Order number must be ${MAX_SUPPORT_ORDER_NUMBER_LENGTH} characters or fewer.` };
  }
  const description = sanitizeCustomerText(descriptionRaw, { multiline: true });
  if (description.length < MIN_SUPPORT_DESCRIPTION_LENGTH) {
    return { ok: false, error: "Please describe the problem in at least a few words." };
  }
  if (description.length > MAX_SUPPORT_DESCRIPTION_LENGTH) {
    return { ok: false, error: `Keep your message under ${MAX_SUPPORT_DESCRIPTION_LENGTH} characters.` };
  }
  return {
    ok: true,
    data: {
      issue_type: issueType as SupportIssueType,
      order_number: orderNumber || null,
      description,
    },
  };
}

/**
 * Turns whatever submitSupportTicket returned (or threw) into one of the known statuses, so an
 * unexpected response or a thrown server error never reaches the page as raw text.
 */
export function readSupportSubmitResult(result: unknown): SupportSubmitResult["status"] {
  const status = result && typeof result === "object" ? (result as { status?: unknown }).status : undefined;
  return status === "sent" || status === "signin" || status === "invalid" ? status : "error";
}

/** The safe message for an invalid or failed server response, never the raw response text. */
export function supportSubmitFailureMessage(result: unknown, fallback: string): string {
  if (readSupportSubmitResult(result) !== "invalid") return fallback;
  const message = (result as { message?: unknown }).message;
  const known = [
    SUPPORT_INPUT_UNREADABLE_MESSAGE,
    "Choose a valid issue type.",
    "Please describe the problem in at least a few words.",
  ];
  if (typeof message !== "string") return fallback;
  if (known.includes(message)) return message;
  if (/^Order number must be \d+ characters or fewer\.$/.test(message)) return message;
  if (/^Keep your message under \d+ characters\.$/.test(message)) return message;
  return fallback;
}
