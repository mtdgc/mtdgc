import {
  MAX_SUPPORT_DESCRIPTION_LENGTH,
  MAX_SUPPORT_ORDER_NUMBER_LENGTH,
  MIN_SUPPORT_DESCRIPTION_LENGTH,
} from "@/lib/server-input-validation";
import { SUPPORT_ISSUE_TYPES, type SupportIssueType } from "@/lib/support-issues";
import { sanitizeCustomerText } from "@/lib/customer-text";

/** Fields on the /support request form that can show their own inline error. */
export type SupportField = "issueType" | "orderNumber" | "description";

export const SUPPORT_FIELD_ORDER: readonly SupportField[] = ["issueType", "orderNumber", "description"];

export const SUPPORT_FIELD_IDS: Readonly<Record<SupportField, string>> = {
  issueType: "support-issue",
  orderNumber: "support-order",
  description: "support-description",
};

export type SupportFieldErrors = Partial<Record<SupportField, string>>;

export type SupportFormInput = { issueType: string; orderNumber: string; description: string };

/** Per-field version of the support request rules, so each message can sit beside its own field. */
export function validateSupportForm(input: SupportFormInput): SupportFieldErrors {
  const errors: SupportFieldErrors = {};
  if (!(SUPPORT_ISSUE_TYPES as readonly string[]).includes(input.issueType)) {
    errors.issueType = "Choose a valid issue type.";
  }
  if (sanitizeCustomerText(input.orderNumber).length > MAX_SUPPORT_ORDER_NUMBER_LENGTH) {
    errors.orderNumber = `Order number must be ${MAX_SUPPORT_ORDER_NUMBER_LENGTH} characters or fewer.`;
  }
  const description = sanitizeCustomerText(input.description, { multiline: true });
  if (description.length < MIN_SUPPORT_DESCRIPTION_LENGTH) {
    errors.description = "Please describe the problem in at least a few words.";
  } else if (description.length > MAX_SUPPORT_DESCRIPTION_LENGTH) {
    errors.description = `Keep your message under ${MAX_SUPPORT_DESCRIPTION_LENGTH} characters.`;
  }
  return errors;
}

/** The first invalid field in form order, used to move focus after a failed submit. */
export function firstInvalidSupportField(errors: SupportFieldErrors): SupportField | null {
  return SUPPORT_FIELD_ORDER.find((field) => Boolean(errors[field])) ?? null;
}

/** Editing a field clears only its own inline error; other fields keep theirs until edited. */
export function clearSupportFieldError(errors: SupportFieldErrors, field: SupportField): SupportFieldErrors {
  if (!errors[field]) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

/**
 * The support ticket row to save: order number and description cleaned of control, zero-width and
 * bidi-override characters (Nepali text, ZWNJ/ZWJ and description line breaks are kept).
 */
export function buildSupportTicketData(input: SupportFormInput): {
  issue_type: string;
  order_number: string | null;
  description: string;
} {
  return {
    issue_type: input.issueType,
    order_number: sanitizeCustomerText(input.orderNumber).toUpperCase() || null,
    description: sanitizeCustomerText(input.description, { multiline: true }),
  };
}
