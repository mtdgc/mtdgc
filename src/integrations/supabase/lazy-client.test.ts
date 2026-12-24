import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  getGuestAccessToken,
  loadSupabaseClientIfSession,
  shouldLoadSupabaseForGuest,
  type SupabaseBrowserClient,
} from "./lazy-client";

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
  key() {
    return null;
  },
  getItem() {
    return null;
  },
};

function fakeClient(options: { userId?: string | null; token?: string | null } = {}) {
  let sessionReads = 0;
  const client = {
    auth: {
      getSession: async () => {
        sessionReads += 1;
        return { data: { session: options.token ? { access_token: options.token } : null } };
      },
      getUser: async () => ({ data: { user: options.userId ? { id: options.userId } : null } }),
    },
  } as unknown as SupabaseBrowserClient;
  return { client, reads: () => sessionReads };
}

function countingLoader(client: SupabaseBrowserClient) {
  let calls = 0;
  return {
    load: async () => {
      calls += 1;
      return client;
    },
    calls: () => calls,
  };
}

describe("shouldLoadSupabaseForGuest", () => {
  test("false for a signed-out visitor with empty storage and a plain URL", () => {
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({}), location: { search: "", hash: "" } }), false);
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({ theme: "dark" }), location: { search: "?plan=660", hash: "" } }), false);
  });

  test("true when a Supabase session is stored, including chunked keys", () => {
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({ "sb-test-auth-token": "{\"access_token\":\"x\"}" }) }), true);
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({ "sb-test-auth-token.0": "chunk" }) }), true);
  });

  test("false when the stored session key is empty", () => {
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({ "sb-test-auth-token": "  " }) }), false);
  });

  test("true when the URL carries an auth callback", () => {
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({}), location: { search: "?code=abc", hash: "" } }), true);
    assert.equal(shouldLoadSupabaseForGuest({ storage: memoryStorage({}), location: { search: "", hash: "#access_token=abc" } }), true);
  });

  test("false and never throws when storage is blocked or missing", () => {
    assert.equal(shouldLoadSupabaseForGuest({ storage: throwingStorage, location: null }), false);
    assert.equal(shouldLoadSupabaseForGuest({ storage: null, location: null }), false);
  });

  test("false on the server when no context is given", () => {
    assert.equal(typeof window, "undefined");
    assert.equal(shouldLoadSupabaseForGuest(), false);
  });
});

describe("loadSupabaseClientIfSession", () => {
  test("does not load Supabase for signed-out visitors", async () => {
    const { client } = fakeClient();
    const loader = countingLoader(client);
    const result = await loadSupabaseClientIfSession(loader.load, { storage: memoryStorage({}), location: { search: "", hash: "" } });
    assert.equal(result, null);
    assert.equal(loader.calls(), 0);
  });

  test("loads Supabase when a session is stored", async () => {
    const { client } = fakeClient({ userId: "u1" });
    const loader = countingLoader(client);
    const result = await loadSupabaseClientIfSession(loader.load, { storage: memoryStorage({ "sb-test-auth-token": "x" }) });
    assert.equal(result, client);
    assert.equal(loader.calls(), 1);
  });

  test("loads Supabase for an auth callback URL", async () => {
    const { client } = fakeClient();
    const loader = countingLoader(client);
    const result = await loadSupabaseClientIfSession(loader.load, { storage: memoryStorage({}), location: { search: "?code=abc" } });
    assert.equal(result, client);
    assert.equal(loader.calls(), 1);
  });
});

describe("getGuestAccessToken", () => {
  test("returns undefined without loading Supabase for signed-out visitors", async () => {
    const fake = fakeClient({ token: "should-not-be-read" });
    const loader = countingLoader(fake.client);
    const token = await getGuestAccessToken(loader.load, { storage: memoryStorage({}), location: { search: "", hash: "" } });
    assert.equal(token, undefined);
    assert.equal(loader.calls(), 0);
    assert.equal(fake.reads(), 0);
  });

  test("returns the access token for a stored session", async () => {
    const fake = fakeClient({ token: "token-123" });
    const loader = countingLoader(fake.client);
    const token = await getGuestAccessToken(loader.load, { storage: memoryStorage({ "sb-test-auth-token": "x" }) });
    assert.equal(token, "token-123");
    assert.equal(loader.calls(), 1);
  });

  test("returns undefined when a stored session has expired", async () => {
    const fake = fakeClient({ token: null });
    const loader = countingLoader(fake.client);
    const token = await getGuestAccessToken(loader.load, { storage: memoryStorage({ "sb-test-auth-token": "x" }) });
    assert.equal(token, undefined);
  });
});

describe("guest routes avoid static Supabase imports", () => {
  const files = [
    "src/routes/products.$slug.tsx",
    "src/routes/checkout.tsx",
    "src/routes/track-order.tsx",
    "src/routes/support.tsx",
    "src/routes/order.$orderNumber.tsx",
    "src/components/wishlist-button.tsx",
    "src/components/payment-proof-form.tsx",
    "src/components/payid-instructions.tsx",
    "src/integrations/supabase/lazy-client.ts",
  ];
  for (const file of files) {
    test(file + " has no static import of integrations/supabase/client", () => {
      const source = readFileSync(file, "utf8");
      assert.equal(/^\s*import\s[^;]*from\s+["']@\/integrations\/supabase\/client["']/m.test(source), false);
      assert.equal(/^\s*import\s[^;]*from\s+["']\.\/client["']/m.test(source), false);
    });
  }

  test("lazy-client loads the Supabase client only through dynamic import", () => {
    const source = readFileSync("src/integrations/supabase/lazy-client.ts", "utf8");
    assert.match(source, /import\("\.\/client"\)/);
  });
});
