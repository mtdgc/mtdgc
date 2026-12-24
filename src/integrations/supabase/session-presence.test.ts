import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  hasAuthCallbackParams,
  hasStoredSupabaseSession,
  isAuthSensitivePath,
  shouldLoadSupabaseAuth,
} from "./session-presence";
import { resolveSupabaseAuthHeaders } from "./auth-attacher";

function memoryStorage(entries: Record<string, string>) {
  const keys = Object.keys(entries);
  return {
    get length() {
      return keys.length;
    },
    key(index: number) {
      return keys[index] ?? null;
    },
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key]! : null;
    },
  };
}

const throwingStorage = {
  get length(): number {
    throw new Error("SecurityError: storage blocked");
  },
  key(): string | null {
    throw new Error("SecurityError: storage blocked");
  },
  getItem(): string | null {
    throw new Error("SecurityError: storage blocked");
  },
};

describe("hasStoredSupabaseSession", () => {
  test("returns false for empty storage", () => {
    assert.equal(hasStoredSupabaseSession(memoryStorage({})), false);
  });

  test("detects a non-empty sb-<ref>-auth-token session", () => {
    assert.equal(hasStoredSupabaseSession(memoryStorage({ "sb-abcdefgh-auth-token": "{\"access_token\":\"x\"}" })), true);
  });

  test("detects chunked session keys", () => {
    assert.equal(hasStoredSupabaseSession(memoryStorage({ "cart": "[]", "sb-abcdefgh-auth-token.0": "part" })), true);
  });

  test("ignores empty values, PKCE code verifiers, and unrelated keys", () => {
    assert.equal(
      hasStoredSupabaseSession(
        memoryStorage({
          "sb-abcdefgh-auth-token": "   ",
          "sb-abcdefgh-auth-token-code-verifier": "verifier",
          "sb-abcdefgh-auth-token.x": "nope",
          "mtdgc-cart": "sb-fake-auth-token",
        }),
      ),
      false,
    );
  });

  test("returns false, never throws, when storage access throws", () => {
    assert.equal(hasStoredSupabaseSession(throwingStorage), false);
  });

  test("returns false when storage is null or missing", () => {
    assert.equal(hasStoredSupabaseSession(null), false);
    // No window in the bun test runtime, so the default storage is unavailable.
    if (typeof window === "undefined") assert.equal(hasStoredSupabaseSession(), false);
  });
});

describe("auth-sensitive paths and callback params", () => {
  test("recognises /auth and signed-in customer pages", () => {
    for (const path of ["/auth", "/auth/", "/auth/callback", "/account", "/orders", "/wishlist", "/admin", "/admin/"]) {
      assert.equal(isAuthSensitivePath(path), true, path);
    }
    for (const path of ["/", "/catalog", "/checkout", "/track-order", "/products/pubg-mobile-uc", "/authors", "/accounting", undefined]) {
      assert.equal(isAuthSensitivePath(path), false, String(path));
    }
  });

  test("recognises PKCE, implicit, recovery and OAuth error callbacks", () => {
    assert.equal(hasAuthCallbackParams("?code=abc", ""), true);
    assert.equal(hasAuthCallbackParams("", "#access_token=abc&refresh_token=def"), true);
    assert.equal(hasAuthCallbackParams("?type=recovery", ""), true);
    assert.equal(hasAuthCallbackParams("?error=access_denied&error_description=nope", ""), true);
    assert.equal(hasAuthCallbackParams("?redirect=%2Faccount", ""), false);
    assert.equal(hasAuthCallbackParams("", ""), false);
  });

  test("loads Supabase for stored sessions, auth pages and callbacks only", () => {
    const guest = memoryStorage({});
    const signedIn = memoryStorage({ "sb-abcdefgh-auth-token": "session" });
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/", search: "", hash: "" } }), false);
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/catalog", search: "?category=games", hash: "" } }), false);
    assert.equal(shouldLoadSupabaseAuth({ storage: signedIn, location: { pathname: "/", search: "", hash: "" } }), true);
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/auth", search: "?code=abc", hash: "" } }), true);
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/", search: "?code=abc", hash: "" } }), true);
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/", search: "", hash: "#access_token=abc" } }), true);
    assert.equal(shouldLoadSupabaseAuth({ storage: guest, location: { pathname: "/account", search: "", hash: "" } }), true);
    assert.equal(shouldLoadSupabaseAuth({ storage: throwingStorage, location: { pathname: "/", search: "", hash: "" } }), false);
    assert.equal(shouldLoadSupabaseAuth({ storage: throwingStorage, location: { pathname: "/auth", search: "", hash: "" } }), true);
  });
});

type FakeWindow = { location: { pathname: string; search: string; hash: string }; localStorage?: unknown };

async function withWindow<T>(fake: FakeWindow | undefined, run: () => Promise<T>): Promise<T> {
  const g = globalThis as { window?: unknown };
  const had = "window" in g;
  const previous = g.window;
  if (fake) g.window = fake;
  else delete g.window;
  try {
    return await run();
  } finally {
    if (had) g.window = previous;
    else delete g.window;
  }
}

function fakeClient(token: string | null, calls: { count: number }) {
  return async () => {
    calls.count += 1;
    return { auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) } };
  };
}

describe("resolveSupabaseAuthHeaders (attachSupabaseAuth)", () => {
  test("skips the Supabase import for a signed-out visitor on / and /catalog", async () => {
    for (const pathname of ["/", "/catalog"]) {
      const calls = { count: 0 };
      const headers = await withWindow({ location: { pathname, search: "", hash: "" }, localStorage: memoryStorage({}) }, () =>
        resolveSupabaseAuthHeaders(fakeClient("token", calls)),
      );
      assert.deepEqual(headers, {});
      assert.equal(calls.count, 0, pathname);
    }
  });

  test("loads Supabase and attaches the bearer token when a session is stored", async () => {
    const calls = { count: 0 };
    const headers = await withWindow(
      { location: { pathname: "/", search: "", hash: "" }, localStorage: memoryStorage({ "sb-abcdefgh-auth-token": "{\"access_token\":\"jwt\"}" }) },
      () => resolveSupabaseAuthHeaders(fakeClient("jwt-123", calls)),
    );
    assert.deepEqual(headers, { Authorization: "Bearer jwt-123" });
    assert.equal(calls.count, 1);
  });

  test("loads Supabase on /auth PKCE callbacks and signed-in pages even before a session is stored", async () => {
    for (const location of [
      { pathname: "/auth", search: "?code=pkce", hash: "" },
      { pathname: "/auth", search: "", hash: "#access_token=implicit" },
      { pathname: "/account", search: "", hash: "" },
      { pathname: "/admin", search: "", hash: "" },
    ]) {
      const calls = { count: 0 };
      const headers = await withWindow({ location, localStorage: memoryStorage({}) }, () => resolveSupabaseAuthHeaders(fakeClient(null, calls)));
      assert.deepEqual(headers, {});
      assert.equal(calls.count, 1, location.pathname);
    }
  });

  test("stored session without an access token attaches no header", async () => {
    const calls = { count: 0 };
    const headers = await withWindow(
      { location: { pathname: "/orders", search: "", hash: "" }, localStorage: memoryStorage({ "sb-abcdefgh-auth-token": "stale" }) },
      () => resolveSupabaseAuthHeaders(fakeClient(null, calls)),
    );
    assert.deepEqual(headers, {});
    assert.equal(calls.count, 1);
  });

  test("handles localStorage throwing safely for guests and signed-in pages", async () => {
    const guestCalls = { count: 0 };
    const guest = await withWindow(
      {
        location: { pathname: "/", search: "", hash: "" },
        get localStorage(): unknown {
          throw new Error("SecurityError");
        },
      },
      () => resolveSupabaseAuthHeaders(fakeClient("jwt", guestCalls)),
    );
    assert.deepEqual(guest, {});
    assert.equal(guestCalls.count, 0);

    const authCalls = { count: 0 };
    const auth = await withWindow(
      {
        location: { pathname: "/auth", search: "", hash: "" },
        get localStorage(): unknown {
          throw new Error("SecurityError");
        },
      },
      () => resolveSupabaseAuthHeaders(fakeClient("jwt", authCalls)),
    );
    assert.deepEqual(auth, { Authorization: "Bearer jwt" });
    assert.equal(authCalls.count, 1);
  });

  test("returns no header outside the browser", async () => {
    const calls = { count: 0 };
    const headers = await withWindow(undefined, () => resolveSupabaseAuthHeaders(fakeClient("jwt", calls)));
    assert.deepEqual(headers, {});
    assert.equal(calls.count, 0);
  });

  test("the global attacher stays registered and delegates to the resolver", () => {
    const attacher = readFileSync(new URL("./auth-attacher.ts", import.meta.url), "utf8");
    const start = readFileSync(new URL("../../start.ts", import.meta.url), "utf8");
    assert.match(attacher, /resolveSupabaseAuthHeaders\(\)/);
    assert.match(attacher, /await import\('\.\/client'\)/);
    assert.match(start, /functionMiddleware: \[attachSupabaseAuth\]/);
  });
});
