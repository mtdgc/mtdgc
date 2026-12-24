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
