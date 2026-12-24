/**
 * Strict same-origin redirect sanitizer for post-sign-in navigation
 * (/auth?redirect=..., OAuth and email confirmation returns, and the
 * _authenticated guard that sends signed-out visitors to /auth).
 *
 * Only plain internal paths are accepted. Everything else returns the fallback.
 * No DOM or Supabase imports, so it is unit-testable and safe in any bundle.
 */

export const INTERNAL_REDIRECT_MAX_LENGTH = 512;
export const AUTH_REDIRECT_FALLBACK = "/account";

const SITE_ORIGIN = "https://mtdgc.com";

// C0 controls, DEL and C1 controls, plus Unicode line/paragraph separators.
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}
const SCHEME_AT_START = /^[a-z][a-z0-9+.-]*:/i;
const DANGEROUS_SCHEME = /(?:javascript|data|vbscript|file|blob)\s*:/i;

/** Decodes percent-escapes up to three times so double-encoded tricks are inspected too. */
function decodeRepeatedly(value: string): string[] {
  const forms = [value];
  let current = value;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      break;
    }
    if (next === current) break;
    forms.push(next);
    current = next;
  }
  return forms;
}

function isUnsafeForm(value: string): boolean {
  if (hasControlChars(value)) return true;
  if (value.includes("\\")) return true;
  if (!value.startsWith("/")) return true;
  if (value.startsWith("//")) return true;
  if (SCHEME_AT_START.test(value)) return true;
  if (DANGEROUS_SCHEME.test(value)) return true;
  return false;
}

function isAuthPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  return normalized === "/auth" || normalized.startsWith("/auth/");
}

/**
 * Returns a safe internal path (pathname + search + hash) for redirecting after sign-in.
 * Rejects non-strings, empty values, anything over 512 characters, values that do not start
 * with a single "/", protocol-relative ("//host") and backslash forms, any backslash, control
 * characters, dangerous schemes, and anything that resolves to another origin. Paths that
 * resolve back to /auth are rejected to avoid a sign-in loop.
 */
export function sanitizeInternalRedirect(raw: unknown, fallback: string = AUTH_REDIRECT_FALLBACK): string {
  if (typeof raw !== "string") return fallback;
  if (raw.length === 0 || raw.length > INTERNAL_REDIRECT_MAX_LENGTH) return fallback;
  for (const form of decodeRepeatedly(raw)) {
    if (isUnsafeForm(form)) return fallback;
  }
  let url: URL;
  try {
    url = new URL(raw, SITE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== SITE_ORIGIN || url.protocol !== "https:") return fallback;
  if (url.username || url.password) return fallback;

  // The resolved path must itself stay a single-slash internal path
  // (for example "/..//evil.com" resolves to the pathname "//evil.com").
  for (const form of decodeRepeatedly(url.pathname)) {
    if (isUnsafeForm(form)) return fallback;
  }
  for (const form of decodeRepeatedly(url.pathname)) {
    if (isAuthPath(form)) return fallback;
  }

  const result = url.pathname + url.search + url.hash;
  if (result.length > INTERNAL_REDIRECT_MAX_LENGTH || isUnsafeForm(result)) return fallback;
  return result;
}

/**
 * Same rules, but returns undefined when the value is missing or unsafe, so a route's
 * search params can simply omit the redirect.
 */
export function safeInternalRedirectParam(raw: unknown): string | undefined {
  const value = sanitizeInternalRedirect(raw, "");
  return value ? value : undefined;
}
