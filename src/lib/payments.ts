// Payment providers shown at checkout. Only manual_qr (NPR) is live.
// Khalti and eSewa are disabled placeholders: no SDKs, no keys, no network calls.
// PayID (AUD) is a manual method switched on purely by configuration; see payIdConfig().

export type PaymentCurrency = "NPR" | "AUD";

export type PaymentProvider = {
  id: "manual_qr" | "khalti" | "esewa" | "payid";
  currency: PaymentCurrency;
  label: string;
  enabled: boolean;
  /** How the customer sees this option at checkout. */
  display: "qr_and_bank" | "payid" | "disabled";
  description: string;
};

export const PAYMENT_PROVIDERS: PaymentProvider[] = [
  {
    id: "manual_qr",
    currency: "NPR",
    label: "QR or bank transfer",
    enabled: true,
    display: "qr_and_bank",
    description: "Scan the QR or use the bank details, then upload your payment screenshot with the transaction reference.",
  },
  { id: "khalti", currency: "NPR", label: "Khalti", enabled: false, display: "disabled", description: "Not available yet." },
  { id: "esewa", currency: "NPR", label: "eSewa", enabled: false, display: "disabled", description: "Not available yet." },
];

export type PayIdConfig = { enabled: boolean; payId: string; accountName: string };

type EnvSource = Record<string, string | boolean | undefined>;

/**
 * PayID turns on only when VITE_PAYID_ENABLED is "true" AND both the PayID and the
 * account name are set, and the PayID is a valid email, Australian phone, ABN, ACN or
 * Organisation ID (see normalisePayId). Values come from public build-time env (a PayID is shared
 * with customers anyway); nothing is hard-coded here.
 */
export function payIdConfig(env: EnvSource = import.meta.env as EnvSource): PayIdConfig {
  const checked = normalisePayId(String(env["VITE_PAYID_ID"] ?? ""));
  // A malformed PayID keeps AUD checkout closed rather than showing details customers cannot pay to.
  const payId = checked.ok ? checked.value : "";
  const accountName = String(env["VITE_PAYID_NAME"] ?? "").trim().replace(/\s+/g, " ");
  const enabled = String(env["VITE_PAYID_ENABLED"] ?? "").trim() === "true" && Boolean(payId) && Boolean(accountName);
  return { enabled, payId: enabled ? payId : "", accountName: enabled ? accountName : "" };
}

export function payIdProvider(config: PayIdConfig = payIdConfig()): PaymentProvider {
  return config.enabled
    ? { id: "payid", currency: "AUD", label: "PayID", enabled: true, display: "payid", description: "Pay the AUD total to our PayID from your Australian bank app, then upload the receipt with the transaction reference." }
    : { id: "payid", currency: "AUD", label: "PayID", enabled: false, display: "disabled", description: "PayID coming soon." };
}

/** Every method for a currency, including disabled placeholders (shown greyed out). */
export function providersFor(currency: PaymentCurrency, config: PayIdConfig = payIdConfig()): PaymentProvider[] {
  return [...PAYMENT_PROVIDERS, payIdProvider(config)].filter((p) => p.currency === currency);
}

export const enabledProviders = (currency: PaymentCurrency = "NPR", config: PayIdConfig = payIdConfig()) =>
  providersFor(currency, config).filter((p) => p.enabled);

/** Server rule: AUD orders are accepted only once an AUD payment method is live. */
export function canCheckoutInCurrency(currency: string, config: PayIdConfig = payIdConfig()): currency is PaymentCurrency {
  if (currency === "NPR") return true;
  if (currency === "AUD") return config.enabled;
  return false;
}

export type PayIdKind = "email" | "phone" | "abn" | "acn" | "organisation";
export type PayIdCheck = { ok: true; value: string; kind: PayIdKind } | { ok: false; reason: string };

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
// PayID Organisation Identifiers: letters, digits and a small set of symbols.
const ORG_ID_RE = /^[A-Za-z0-9][A-Za-z0-9 ._+\-/]{0,255}$/;

function isValidAbn(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = weights.reduce((acc, w, i) => acc + w * (Number(digits[i]) - (i === 0 ? 1 : 0)), 0);
  return sum % 89 === 0;
}

function isValidAcn(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) return false;
  const weights = [8, 7, 6, 5, 4, 3, 2, 1];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
  return (10 - (sum % 10)) % 10 === Number(digits[8]);
}

/**
 * Normalises an Australian phone PayID to +61XXXXXXXXX. Accepts 04XX XXX XXX, 0X XXXX XXXX,
 * +61..., 61..., 0061... with spaces, dashes, dots or brackets. Returns null if not Australian.
 */
export function normaliseAustralianPhone(raw: string): string | null {
  let digits = raw.replace(/[\s\-.()]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith("0061")) digits = digits.slice(4);
  else if (digits.startsWith("61") && digits.length === 11) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 10) digits = digits.slice(1);
  else return null;
  // National number: 9 digits, starting 2, 3, 4, 7 or 8.
  return /^[23478]\d{8}$/.test(digits) ? `+61${digits}` : null;
}

/**
 * Validates and normalises a PayID: email (lower-cased), Australian phone (+61...), ABN or ACN
 * (digits only, checksum checked) or Organisation ID (trimmed). Whitespace is trimmed.
 */
export function normalisePayId(raw: string | undefined | null): PayIdCheck {
  const value = String(raw ?? "").trim();
  if (!value) return { ok: false, reason: "PayID is empty." };
  if (value.length > 256) return { ok: false, reason: "PayID is too long." };
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return EMAIL_RE.test(email) && email.length <= 254 ? { ok: true, value: email, kind: "email" } : { ok: false, reason: "PayID email is not valid." };
  }
  const compact = value.replace(/[\s\-.]/g, "");
  if (/^\d{11}$/.test(compact) && !compact.startsWith("61") && !compact.startsWith("0")) {
    return isValidAbn(compact) ? { ok: true, value: compact, kind: "abn" } : { ok: false, reason: "PayID ABN checksum is not valid." };
  }
  if (/^\d{9}$/.test(compact)) {
    return isValidAcn(compact) ? { ok: true, value: compact, kind: "acn" } : { ok: false, reason: "PayID ACN checksum is not valid." };
  }
  if (/^[+\d\s\-.()]+$/.test(value)) {
    const phone = normaliseAustralianPhone(value);
    return phone ? { ok: true, value: phone, kind: "phone" } : { ok: false, reason: "PayID phone number is not a valid Australian number." };
  }
  if (ORG_ID_RE.test(value)) return { ok: true, value: value.replace(/\s+/g, " "), kind: "organisation" };
  return { ok: false, reason: "PayID format is not recognised." };
}

/** True when PayID is switched on and fully configured with a valid PayID. */
export function isPayIdEnabled(config: PayIdConfig = payIdConfig()): boolean {
  return config.enabled;
}

/** Plain AUD amount for copying into a bank app, e.g. 2550 -> "25.50" (no currency symbol). */
export function audAmountForCopy(totalMinor: number): string {
  return (Math.max(0, Math.round(totalMinor)) / 100).toFixed(2);
}
