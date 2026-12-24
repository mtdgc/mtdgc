import { safeInternalRedirectParam } from "./internal-redirect";

/**
 * Session-end handling for signed-in pages (/account, /orders, /wishlist, /admin).
 *
 * Supabase reports a sign-out from another tab, a revoked session or a failed token refresh as
 * SIGNED_OUT. Without reacting, those pages keep showing the previous user's details.
 */

/** Marks the start of a sign-out started by the Sign out button, which navigates to "/" itself. */
export const EXPLICIT_SIGN_OUT_KEY = "mtdgc-explicit-sign-out";
/** An explicit sign-out only suppresses the redirect briefly, so a stale marker can never hide a later sign-out. */
export const EXPLICIT_SIGN_OUT_WINDOW_MS = 15_000;

type MarkerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null | undefined;

export function markExplicitSignOut(storage: MarkerStorage, now: number = Date.now()): void {
  try {
    storage?.setItem(EXPLICIT_SIGN_OUT_KEY, String(now));
  } catch {
    // Blocked storage: the layout falls back to redirecting to /auth, which is still safe.
  }
}

export function clearExplicitSignOut(storage: MarkerStorage): void {
  try {
    storage?.removeItem(EXPLICIT_SIGN_OUT_KEY);
  } catch {
    // ignore
  }
}

/** True when the Sign out button started a sign-out within the last few seconds. */
export function isExplicitSignOutPending(storage: MarkerStorage, now: number = Date.now()): boolean {
  try {
    const raw = storage?.getItem(EXPLICIT_SIGN_OUT_KEY);
    if (!raw) return false;
    const at = Number(raw);
    return Number.isFinite(at) && now - at >= 0 && now - at <= EXPLICIT_SIGN_OUT_WINDOW_MS;
  } catch {
    return false;
  }
}

export type SessionEndAction = "ignore" | "leave-to-explicit-sign-out" | "redirect-to-sign-in";

/**
 * Decides what a signed-in page does when Supabase reports an auth change.
 * Only a SIGNED_OUT event ends the page session; token refreshes and sign-ins are ignored.
 */
export function sessionEndAction(event: string, explicitSignOutPending: boolean): SessionEndAction {
  if (event !== "SIGNED_OUT") return "ignore";
  return explicitSignOutPending ? "leave-to-explicit-sign-out" : "redirect-to-sign-in";
}

/** The /auth search for sending a signed-out visitor back to where they were, as a safe same-origin path. */
export function signInRedirectSearch(href: string | null | undefined): { redirect?: string } {
  const back = safeInternalRedirectParam(href);
  return back ? { redirect: back } : {};
}
