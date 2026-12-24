/** Modes of the /auth form: sign in, create an account, request a reset link, or set a new password after recovery. */
export type AuthMode = "signin" | "signup" | "reset" | "recover";

/** Fields on the /auth form that can show their own inline error. */
export type AuthField = "email" | "password" | "confirm";

export const AUTH_FIELD_ORDER: readonly AuthField[] = ["email", "password", "confirm"];

export const AUTH_FIELD_IDS: Readonly<Record<AuthField, string>> = {
  email: "auth-email",
  password: "auth-password",
  confirm: "auth-confirm",
};

export const AUTH_MIN_PASSWORD_LENGTH = 8;

export type AuthFieldErrors = Partial<Record<AuthField, string>>;

export type AuthFormInput = { email: string; password: string; confirm: string };

/** The fields shown in a given mode, in form order. */
export function authFieldsForMode(mode: AuthMode): readonly AuthField[] {
  if (mode === "reset") return ["email"];
  if (mode === "recover") return ["password", "confirm"];
  return ["email", "password"];
}

// Same simple shape check used for checkout and profile contact emails.
const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AUTH_EMAIL_MAX_LENGTH = 254;
export const AUTH_PASSWORD_MAX_LENGTH = 128;

/** Client-side per-field checks, so each message can sit beside its own field before any request is sent. */
export function validateAuthForm(mode: AuthMode, input: AuthFormInput): AuthFieldErrors {
  const errors: AuthFieldErrors = {};
  const fields = authFieldsForMode(mode);
  if (fields.includes("email")) {
    const email = input.email.trim();
    if (!email) errors.email = "Enter your email address.";
    else if (email.length > AUTH_EMAIL_MAX_LENGTH || !SIMPLE_EMAIL_PATTERN.test(email)) errors.email = "Enter a valid email address.";
  }
  if (fields.includes("password")) {
    if (!input.password) {
      errors.password = mode === "recover" ? "Enter a new password." : "Enter your password.";
    } else if ((mode === "signup" || mode === "recover") && input.password.length < AUTH_MIN_PASSWORD_LENGTH) {
      errors.password = `Use at least ${AUTH_MIN_PASSWORD_LENGTH} characters.`;
    }
  }
  if (fields.includes("confirm")) {
    if (!input.confirm) errors.confirm = "Confirm your new password.";
    else if (input.password !== input.confirm) errors.confirm = "The two passwords do not match.";
  }
  return errors;
}

/** The first invalid field in form order, used to move focus after a failed submit. */
export function firstInvalidAuthField(errors: AuthFieldErrors, mode: AuthMode): AuthField | null {
  return authFieldsForMode(mode).find((field) => Boolean(errors[field])) ?? null;
}

/** Editing a field clears only its own inline error; other fields keep theirs until edited. */
export function clearAuthFieldError(errors: AuthFieldErrors, field: AuthField): AuthFieldErrors {
  if (!errors[field]) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

/** Editing the new password also clears a mismatch reported on the confirmation field. */
export function clearAuthErrorsOnEdit(errors: AuthFieldErrors, field: AuthField): AuthFieldErrors {
  const next = clearAuthFieldError(errors, field);
  if (field === "password" && next.confirm === "The two passwords do not match.") return clearAuthFieldError(next, "confirm");
  return next;
}

/** The id of the inline error element for a field. */
export function authFieldErrorId(field: AuthField): string {
  return `${AUTH_FIELD_IDS[field]}-error`;
}
