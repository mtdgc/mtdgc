import { getBrowserStorage } from "@/lib/safe-storage";
/**
 * Pure, dependency-free checks that decide whether the browser needs the
 * Supabase JS client before a server function call.
 *
 * Signed-out storefront visitors have no Supabase session in localStorage, so
 * the global auth attacher can skip downloading the Supabase chunk for them.
 * No DOM imports at module scope, so these helpers are unit-testable.
 */

/** Matches Supabase auth session keys such as "sb-<project-ref>-auth-token" and chunked "sb-<project-ref>-auth-token.0". */
const SUPABASE_SESSION_KEY = /^sb-.+-auth-token(?:\.\d+)?$/;

export type ReadableStorage = Pick<Storage, "length" | "key" | "getItem">;

function defaultStorage(): ReadableStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return getBrowserStorage("local");
  } catch {
    // Accessing window.localStorage can throw when storage is blocked.
    return null;
  }
}

/**
 * True when localStorage holds a non-empty Supabase auth session
 * ("sb-*-auth-token", optionally chunked as ".0", ".1", ...).
 * Returns false, never throws, when storage is missing, blocked or unreadable.
 */
export function hasStoredSupabaseSession(storage?: ReadableStorage | null): boolean {
  try {
    const store = storage === undefined ? defaultStorage() : storage;
    if (!store) return false;
    const length = store.length;
    if (typeof length !== "number" || !Number.isFinite(length)) return false;
    for (let index = 0; index < length; index += 1) {
      const key = store.key(index);
      if (typeof key !== "string" || !SUPABASE_SESSION_KEY.test(key)) continue;
      const value = store.getItem(key);
      if (typeof value === "string" && value.trim().length > 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type LocationLike = { pathname?: string | null; search?: string | null; hash?: string | null };

/** Signed-in customer pages under the pathless "/_authenticated" layout route. */
const AUTHENTICATED_PATHS = ["/account", "/orders", "/wishlist", "/admin"] as const;

function normalisePath(pathname: string | null | undefined): string {
  const path = (pathname ?? "/").toLowerCase().replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/** True on "/auth" (including PKCE and OAuth returns) and on signed-in customer pages. */
export function isAuthSensitivePath(pathname: string | null | undefined): boolean {
  const path = normalisePath(pathname);
  if (path === "/auth" || path.startsWith("/auth/")) return true;
  return AUTHENTICATED_PATHS.some((base) => path === base || path.startsWith(base + "/"));
}

function paramsOf(part: string): URLSearchParams {
  try {
    return new URLSearchParams(part.replace(/^[?#]/, ""));
  } catch {
    return new URLSearchParams();
  }
}

/**
 * True when the URL carries an auth callback result: a PKCE "?code=",
 * an implicit "#access_token=", a recovery "type=recovery", or an OAuth error.
 */
export function hasAuthCallbackParams(search: string | null | undefined, hash: string | null | undefined): boolean {
  const query = paramsOf(search ?? "");
  const fragment = paramsOf(hash ?? "");
  const keys = ["code", "access_token", "refresh_token", "error", "error_code", "error_description", "token_hash"];
  if (keys.some((key) => query.has(key) || fragment.has(key))) return true;
  return query.get("type") === "recovery" || fragment.get("type") === "recovery";
}

/**
 * Decide whether the auth attacher must load Supabase to read the session.
 * Load when a session is stored, on /auth or signed-in pages, or when the URL
 * carries an auth callback. Otherwise the visitor is signed out and there is
 * no bearer token to attach.
 */
export function shouldLoadSupabaseAuth(input: { storage?: ReadableStorage | null; location?: LocationLike | null }): boolean {
  if (hasStoredSupabaseSession(input.storage)) return true;
  const location = input.location;
  if (!location) return false;
  if (isAuthSensitivePath(location.pathname)) return true;
  return hasAuthCallbackParams(location.search, location.hash);
}
