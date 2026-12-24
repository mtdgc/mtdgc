import {
  MAX_PROFILE_DISPLAY_NAME_LENGTH,
  MAX_PROFILE_EMAIL_LENGTH,
  MAX_PROFILE_PHONE_LENGTH,
  validateProfileInput,
} from "@/lib/server-input-validation";

/** Fields on the /account profile form that can show their own inline error. */
export type ProfileField = "displayName" | "phone" | "deliveryEmail";

export const PROFILE_FIELD_ORDER: readonly ProfileField[] = ["displayName", "phone", "deliveryEmail"];

export const PROFILE_FIELD_IDS: Readonly<Record<ProfileField, string>> = {
  displayName: "account-display-name",
  phone: "account-phone",
  deliveryEmail: "account-delivery-email",
};

export type ProfileFieldErrors = Partial<Record<ProfileField, string>>;

export type ProfileFormInput = { displayName: string; phone: string; deliveryEmail: string };

export type ProfileFormResult =
  | { ok: true; data: { display_name: string; phone: string; delivery_email: string } }
  | { ok: false; errors: ProfileFieldErrors };

/**
 * Per-field version of the profile rules. Each field is checked on its own through
 * validateProfileInput, so the same server-side rules decide every message and each one
 * can sit beside its own field.
 */
export function validateProfileForm(input: ProfileFormInput): ProfileFormResult {
  const errors: ProfileFieldErrors = {};
  const name = validateProfileInput({ displayName: input.displayName, phone: "", deliveryEmail: "" });
  if (!name.ok) errors.displayName = name.error;
  const phone = validateProfileInput({ displayName: "", phone: input.phone, deliveryEmail: "" });
  if (!phone.ok) errors.phone = phone.error;
  const email = validateProfileInput({ displayName: "", phone: "", deliveryEmail: input.deliveryEmail });
  if (!email.ok) errors.deliveryEmail = email.error;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const whole = validateProfileInput(input);
  if (!whole.ok) return { ok: false, errors: { deliveryEmail: whole.error } };
  return { ok: true, data: whole.data };
}

/** The first invalid field in form order, used to move focus after a failed save. */
export function firstInvalidProfileField(errors: ProfileFieldErrors): ProfileField | null {
  return PROFILE_FIELD_ORDER.find((field) => Boolean(errors[field])) ?? null;
}

/** Editing a field clears only its own inline error; other fields keep theirs until edited. */
export function clearProfileFieldError(errors: ProfileFieldErrors, field: ProfileField): ProfileFieldErrors {
  if (!errors[field]) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

/** The id of the inline error element for a field. */
export function profileFieldErrorId(field: ProfileField): string {
  return PROFILE_FIELD_IDS[field] + "-error";
}

export const PROFILE_FIELD_LIMITS = {
  displayName: MAX_PROFILE_DISPLAY_NAME_LENGTH,
  phone: MAX_PROFILE_PHONE_LENGTH,
  deliveryEmail: MAX_PROFILE_EMAIL_LENGTH,
} as const;

/** Shown when account details cannot be loaded. Names no configuration or database details. */
export const ACCOUNT_LOAD_FAILED_MESSAGE = "Your account details could not be loaded right now. Please try again.";
