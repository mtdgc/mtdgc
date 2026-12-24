import { getBrowserStorage, safeStorageEntries } from "./safe-storage";

/**
 * Pure helpers for reading Supabase Auth results that arrive back on /auth
 * (Google sign-in, email confirmation, password recovery) in the query string
 * or the URL hash. No DOM or Supabase imports, so they are unit-testable.
 */

function params(part: string): URLSearchParams {
  const trimmed = part.startsWith("?") || part.startsWith("#") ? part.slice(1) : part;
  return new URLSearchParams(trimmed);
}

/** Query string first, then hash (implicit-flow links put results in the hash). */
function readParam(search: string, hash: string, key: string): string | null {
  const fromQuery = params(search).get(key);
  if (fromQuery !== null && fromQuery !== "") return fromQuery;
  const fromHash = params(hash).get(key);
  return fromHash !== null && fromHash !== "" ? fromHash : null;
}

/** True when the URL itself marks a password recovery link (type=recovery in query or hash). */
export function isRecoveryUrl(search: string, hash: string): boolean {
  return readParam(search, hash, "type")?.toLowerCase() === "recovery";
}

/** True when a PKCE authorization code is present (Google sign-in, confirmation or recovery return). */
export function hasAuthCode(search: string): boolean {
  return Boolean(params(search).get("code"));
}

/**
 * PKCE recovery links carry only ?code=..., so the recovery marker lives in the
 * stored code verifier, which Supabase saves as "<verifier>/recovery".
 * `entries` are [storageKey, value] pairs from localStorage.
 */
export function hasRecoveryVerifier(entries: ReadonlyArray<readonly [string, string | null]>, flowId?: string | null): boolean {
  const values = new Map(entries.filter(([, v]) => typeof v === "string") as Array<[string, string]>);
  const isRecovery = (v: string | undefined) => v?.split("/")[1] === "recovery";
  if (flowId) {
    for (const [key, value] of values) {
      if (key.endsWith(`-flow-${flowId}-code-verifier`)) return isRecovery(value);
    }
  }
  // No flow id in the URL: Supabase reads the legacy key, which mirrors the latest flow.
  for (const [key, value] of values) {
    if (/-code-verifier$/.test(key) && !/-flows?-/.test(key) && isRecovery(value)) return true;
  }
  return false;
}

/** Reads localStorage safely (private mode or blocked storage returns no entries). */
export function storageEntries(storage: Pick<Storage, "length" | "key" | "getItem"> | undefined): Array<[string, string | null]> {
  return safeStorageEntries(storage);
}

/** Lists localStorage entries without touching window.localStorage directly; blocked storage returns no entries. */
export function browserLocalStorageEntries(): Array<[string, string | null]> {
  return safeStorageEntries(getBrowserStorage("local"));
}

export type AuthCallbackError = { error: string; code: string | null; description: string | null };

/** Reads an OAuth/auth error returned in the query string or the hash, if any. */
export function readAuthCallbackError(search: string, hash: string): AuthCallbackError | null {
  const error = readParam(search, hash, "error");
  const code = readParam(search, hash, "error_code");
  const description = readParam(search, hash, "error_description");
  if (!error && !code && !description) return null;
  return { error: error ?? "unknown_error", code, description };
}

/** A clear, customer-friendly message for an auth callback error. Raw provider text is never shown. */
export function authCallbackErrorMessage(err: AuthCallbackError): string {
  const all = `${err.error} ${err.code ?? ""} ${err.description ?? ""}`.toLowerCase();
  if (err.error === "access_denied" && !/expired|invalid/.test(all)) {
    return "Google sign-in was cancelled. You can try again or sign in with your email and password.";
  }
  if (/otp_expired|expired|invalid.*(link|token)|flow_state/.test(all)) {
    return "That link has expired or was already used. Request a new one and open it in the same browser.";
  }
  if (/signup_disabled|signups not allowed/.test(all)) {
    return "New accounts cannot be created right now. Please contact support.";
  }
  if (/server_error|temporarily/.test(all)) {
    return "Sign-in is temporarily unavailable. Please try again in a few minutes.";
  }
  return "Sign-in did not finish. Please try again, or sign in with your email and password.";
}

const CALLBACK_KEYS = [
  "error",
  "error_code",
  "error_description",
  "code",
  "state",
  "sb_flow_id",
  "access_token",
  "refresh_token",
  "expires_in",
  "expires_at",
  "token_type",
  "provider_token",
  "provider_refresh_token",
  "type",
] as const;

/**
 * Returns the same URL with auth callback parameters removed from the query and
 * the hash, keeping unrelated parameters such as ?redirect=. Returns null when
 * nothing needs removing.
 */
export function cleanAuthCallbackUrl(href: string): string | null {
  const url = new URL(href);
  let changed = false;
  for (const key of CALLBACK_KEYS) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (url.hash) {
    const hashParams = params(url.hash);
    const before = hashParams.toString();
    for (const key of CALLBACK_KEYS) hashParams.delete(key);
    const after = hashParams.toString();
    if (before !== after) {
      url.hash = after ? `#${after}` : "";
      changed = true;
    }
  }
  if (!changed) return null;
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}
