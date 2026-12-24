export type CheckoutFieldErrors = Record<string, string>;

/** Error shown on the mobile field when neither a mobile number nor an email was entered. */
export const CONTACT_METHOD_REQUIRED_MESSAGE = "Add a mobile number or an email so we can reach you.";

/**
 * Clear the inline error of a checkout field once the shopper edits it.
 * Submit-time and Continue-time validation still re-check every field.
 * The "mobile or email" message sits on the mobile field, so typing an email clears it too
 * as soon as one contact method is present. Returns the same object when nothing changes.
 */
export function clearEditedCheckoutFieldError(
  errors: CheckoutFieldErrors,
  fieldId: string,
  contact: { phone: string; email: string } = { phone: "", email: "" },
): CheckoutFieldErrors {
  const clearSharedContact =
    (fieldId === "co-phone" || fieldId === "co-email") &&
    errors["co-phone"] === CONTACT_METHOD_REQUIRED_MESSAGE &&
    Boolean(contact.phone.trim() || contact.email.trim());
  if (!(fieldId in errors) && !clearSharedContact) return errors;
  const next = { ...errors };
  delete next[fieldId];
  if (clearSharedContact) delete next["co-phone"];
  return next;
}

/** Fields whose blur re-checks a non-empty malformed value even before the first Continue. */
const CONTACT_FORMAT_FIELDS = new Set(["co-email", "co-phone"]);

/**
 * Gentle on-blur re-validation for one checkout field.
 *
 * A field is re-checked on blur only when it has already failed validation once (tracked in
 * `failedOnce`), or when it is the email or mobile field holding a non-empty value that fails
 * its format check. Untouched fields that the shopper simply tabs through are never flagged.
 * `currentErrors` is the result of running the normal checkout validation with the field's
 * current value. When the field is valid again its inline error is removed.
 * Returns the same object when nothing changes.
 */
export function revalidateCheckoutFieldOnBlur(
  errors: CheckoutFieldErrors,
  fieldId: string,
  input: {
    value: string;
    currentErrors: CheckoutFieldErrors;
    failedOnce: ReadonlySet<string>;
    contact?: { phone: string; email: string } | undefined;
  },
): CheckoutFieldErrors {
  const current = input.currentErrors[fieldId];
  const malformedContact =
    CONTACT_FORMAT_FIELDS.has(fieldId) &&
    input.value.trim().length > 0 &&
    Boolean(current) &&
    current !== CONTACT_METHOD_REQUIRED_MESSAGE;
  if (!input.failedOnce.has(fieldId) && !malformedContact) return errors;

  if (current) {
    return errors[fieldId] === current ? errors : { ...errors, [fieldId]: current };
  }
  const next = clearEditedCheckoutFieldError(errors, fieldId, input.contact);
  if (!(fieldId in next) || fieldId === "co-phone" || fieldId === "co-email") {
    // The shared "mobile or email" notice sits on the mobile field; drop it once either contact is valid.
    const contact = input.contact;
    if (
      next["co-phone"] === CONTACT_METHOD_REQUIRED_MESSAGE &&
      contact &&
      Boolean(contact.phone.trim() || contact.email.trim()) &&
      !input.currentErrors["co-phone"]
    ) {
      const cleared = { ...next };
      delete cleared["co-phone"];
      return cleared;
    }
  }
  return next;
}
