import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  AUTH_LINK_INVALID_MESSAGE,
  AUTH_SESSION_CHECK_FAILED_MESSAGE,
  AUTH_SESSION_CHECK_OFFLINE_MESSAGE,
  classifyStoredSessionCheck,
  cleanAuthCallbackUrl,
  hasRecoveryVerifier,
  hasSensitiveAuthHash,
} from "./auth-callback";
import {
  EXPLICIT_SIGN_OUT_WINDOW_MS,
  clearExplicitSignOut,
  isExplicitSignOutPending,
  markExplicitSignOut,
  sessionEndAction,
  signInRedirectSearch,
} from "./auth-session-events";
import { sanitizeInternalRedirect } from "./internal-redirect";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const auth = read("../routes/auth.tsx");
const guard = read("../routes/_authenticated/route.tsx");
const account = read("../routes/_authenticated/account.tsx");

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

describe("sprint 75: /auth confirms the user before forwarding a stored session", () => {
  test("a confirmed user is forwarded", () => {
    assert.deepEqual(classifyStoredSessionCheck({ hasSession: true, userConfirmed: true, error: null }), { status: "signed-in" });
  });
  test("no stored session keeps the sign-in form without a message", () => {
    assert.deepEqual(classifyStoredSessionCheck({ hasSession: false, userConfirmed: false }), { status: "signed-out" });
  });
  test("a stored session that cannot be checked offline stays on /auth with the offline message", () => {
    assert.deepEqual(
      classifyStoredSessionCheck({ hasSession: true, userConfirmed: false, error: { name: "AuthRetryableFetchError" }, offline: true }),
      { status: "unverified", message: AUTH_SESSION_CHECK_OFFLINE_MESSAGE },
    );
  });
  test("a stored session the auth server rejects stays on /auth with a fixed message", () => {
    assert.deepEqual(
      classifyStoredSessionCheck({ hasSession: true, userConfirmed: false, error: { name: "AuthApiError", status: 403 }, offline: false }),
      { status: "unverified", message: AUTH_SESSION_CHECK_FAILED_MESSAGE },
    );
    // A missing user without an error object is still not forwarded.
    assert.equal(classifyStoredSessionCheck({ hasSession: true, userConfirmed: false }).status, "unverified");
  });
  test("/auth calls getUser (not only the cached session) before navigating away", () => {
    assert.match(auth, /const \{ data, error: userError \} = await supabase\.auth\.getUser\(\);/);
    assert.match(auth, /if \(active && data\.session && !recoveryRef\.current\) void confirmAndForward\(\);/);
    assert.match(auth, /if \(check\.status === "signed-in"\) \{\s*void navigate\(\{ to: target \}\);/);
    assert.match(auth, /if \(check\.status === "unverified"\) setError\(check\.message\);/);
    // The cached session alone no longer triggers the redirect.
    assert.doesNotMatch(auth, /if \(active && data\.session && !recoveryRef\.current\) void navigate\(/);
  });
});

describe("sprint 75: PKCE recovery verifier stored as JSON", () => {
  test("recognises the JSON-encoded legacy verifier Supabase writes", () => {
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", JSON.stringify("verifier123/recovery")]]), true);
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", JSON.stringify("verifier123")]]), false);
  });
  test("recognises the JSON-encoded per-flow verifier", () => {
    const entries: Array<[string, string]> = [
      ["sb-abc-auth-token-flow-f1-code-verifier", JSON.stringify("v1/recovery")],
      ["sb-abc-auth-token-flow-f2-code-verifier", JSON.stringify("v2")],
      ["sb-abc-auth-token-code-verifier", JSON.stringify("v2")],
    ];
    assert.equal(hasRecoveryVerifier(entries, "f1"), true);
    assert.equal(hasRecoveryVerifier(entries, "f2"), false);
    assert.equal(hasRecoveryVerifier(entries), false);
  });
  test("plain values still work and malformed JSON does not throw", () => {
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", "verifier123/recovery"]]), true);
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", '"broken']]), false);
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", JSON.stringify({ v: "x/recovery" })]]), false);
  });
});

describe("sprint 75: expired ?code= and sensitive URL parts", () => {
  test("the expired-link message is fixed and safe", () => {
    assert.equal(AUTH_LINK_INVALID_MESSAGE, "This sign-in link has expired or is no longer valid. Please sign in again.");
  });
  test("/auth shows the message when ?code= ends without a session", () => {
    assert.match(auth, /if \(!session && code\) \{[\s\S]*?setError\(AUTH_LINK_INVALID_MESSAGE\);/);
  });
  test("a failed recovery link returns to sign in with the message instead of a password form that cannot work", () => {
    assert.match(auth, /if \(recoveryRef\.current\) \{[\s\S]*?if \(!session && \(code \|\| sensitiveHash\)\) \{[\s\S]*?setMode\("signin"\);\s*setError\(AUTH_LINK_INVALID_MESSAGE\);/);
  });
  test("scrubbing happens after the session check (Supabase reads the URL first) and uses replaceState", () => {
    const then = auth.indexOf("supabase.auth.getSession().then(");
    assert.ok(then > 0);
    const scrubCalls = [...auth.matchAll(/scrubCallbackUrl\(\);/g)].map((m) => m.index ?? -1);
    assert.ok(scrubCalls.length >= 4);
    for (const at of scrubCalls) assert.ok(at > then, "scrub before session check");
    assert.match(auth, /window\.history\.replaceState\(window\.history\.state, "", cleaned\);/);
    // The error branch no longer scrubs before Supabase has read the URL.
    const errorBranch = auth.slice(auth.indexOf("if (callbackError) {"), then);
    assert.doesNotMatch(errorBranch, /replaceState/);
  });
  test("used codes, tokens and errors are removed from query and hash while ?redirect= is kept", () => {
    assert.equal(cleanAuthCallbackUrl("https://mtdgc.com/auth?code=used-code&sb_flow_id=f1&redirect=%2Forders"), "/auth?redirect=%2Forders");
    assert.equal(
      cleanAuthCallbackUrl("https://mtdgc.com/auth?redirect=%2Fcart#access_token=a&refresh_token=r&provider_token=p&token_type=bearer&type=recovery"),
      "/auth?redirect=%2Fcart",
    );
    assert.equal(cleanAuthCallbackUrl("https://mtdgc.com/auth#error=access_denied&error_code=403&error_description=Email+link+is+invalid"), "/auth");
  });
  test("detects sensitive implicit-flow hash fragments only", () => {
    assert.equal(hasSensitiveAuthHash("#access_token=a&refresh_token=r"), true);
    assert.equal(hasSensitiveAuthHash("#error=access_denied"), true);
    assert.equal(hasSensitiveAuthHash("#provider_token=p"), true);
    assert.equal(hasSensitiveAuthHash("#section"), false);
    assert.equal(hasSensitiveAuthHash(""), false);
  });
});

describe("sprint 75: signed-in pages react to sign-out and session expiry", () => {
  test("SIGNED_OUT redirects to sign in unless the Sign out button started it", () => {
    assert.equal(sessionEndAction("SIGNED_OUT", false), "redirect-to-sign-in");
    assert.equal(sessionEndAction("SIGNED_OUT", true), "leave-to-explicit-sign-out");
    for (const event of ["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED", "PASSWORD_RECOVERY"]) {
      assert.equal(sessionEndAction(event, false), "ignore", event);
    }
  });
  test("the explicit sign-out marker is short-lived and cleared after a failed sign-out", () => {
    const storage = memoryStorage();
    assert.equal(isExplicitSignOutPending(storage, 1_000), false);
    markExplicitSignOut(storage, 1_000);
    assert.equal(isExplicitSignOutPending(storage, 1_500), true);
    assert.equal(isExplicitSignOutPending(storage, 1_000 + EXPLICIT_SIGN_OUT_WINDOW_MS + 1), false);
    clearExplicitSignOut(storage);
    assert.equal(isExplicitSignOutPending(storage, 1_500), false);
    storage.setItem("mtdgc-explicit-sign-out", "garbage");
    assert.equal(isExplicitSignOutPending(storage, 1_500), false);
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    markExplicitSignOut(blocked);
    clearExplicitSignOut(blocked);
    assert.equal(isExplicitSignOutPending(blocked), false);
    assert.equal(isExplicitSignOutPending(null), false);
  });
  test("the way back to sign in is a safe same-origin path and never loops to /auth", () => {
    assert.deepEqual(signInRedirectSearch("/orders"), { redirect: "/orders" });
    assert.deepEqual(signInRedirectSearch("/admin?tab=orders"), { redirect: "/admin?tab=orders" });
    assert.deepEqual(signInRedirectSearch("/auth"), {});
    assert.deepEqual(signInRedirectSearch("//evil.com"), {});
    assert.deepEqual(signInRedirectSearch(undefined), {});
    assert.equal(sanitizeInternalRedirect("//evil.com"), "/account");
  });
  test("the _authenticated layout subscribes to auth changes and unsubscribes on unmount", () => {
    assert.match(guard, /supabase\.auth\.onAuthStateChange\(\(event\) => \{/);
    assert.match(guard, /sessionEndAction\(event, isExplicitSignOutPending\(getBrowserStorage\("session"\)\)\)/);
    assert.match(guard, /void navigate\(\{ to: "\/auth", search: signInRedirectSearch\(here\), replace: true \}\);/);
    assert.match(guard, /return \(\) => \{\s*active = false;\s*subscription\?\.unsubscribe\(\);\s*\};/);
    assert.match(guard, /if \(!active\) subscription\.unsubscribe\(\);/);
  });
  test("the account Sign out button keeps its own navigation to /", () => {
    assert.match(account, /markExplicitSignOut\(getBrowserStorage\("session"\)\);\s*const \{ error \} = await supabase\.auth\.signOut\(\);/);
    assert.match(account, /clearExplicitSignOut\(getBrowserStorage\("session"\)\);[\s\S]*?return;\s*\}\s*await navigate\(\{ to: "\/" \}\);/);
  });
});
