import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  AUTH_REDIRECT_FALLBACK,
  INTERNAL_REDIRECT_MAX_LENGTH,
  safeInternalRedirectParam,
  sanitizeInternalRedirect,
} from "./internal-redirect";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

describe("sanitizeInternalRedirect rejects open-redirect bypasses", () => {
  const rejected: Array<[string, unknown]> = [
    ["protocol-relative", "//evil.com"],
    ["protocol-relative with path", "//evil.com/account"],
    ["backslash host", "/\\evil.com"],
    ["backslash slash host", "/\\/evil.com"],
    ["double backslash", "/\\\\evil.com"],
    ["encoded backslash", "/%5cevil.com"],
    ["encoded uppercase backslash", "/%5Cevil.com"],
    ["double-encoded backslash", "/%255cevil.com"],
    ["encoded slashes", "/%2f%2fevil.com"],
    ["encoded slash then host", "/%2Fevil.com"],
    ["tab in path", "/\t/evil.com"],
    ["encoded tab", "/%09/evil.com"],
    ["encoded newline", "/account%0d%0aLocation:%20https://evil.com"],
    ["CRLF header injection", "/account\r\nLocation: https://evil.com"],
    ["null byte", "/account%00"],
    ["absolute https", "https://evil.com"],
    ["absolute http", "http://evil.com/account"],
    ["javascript scheme", "javascript:alert(1)"],
    ["javascript path", "/javascript:alert(1)"],
    ["encoded javascript path", "/%6aavascript:alert(1)"],
    ["data scheme", "data:text/html,<script>alert(1)</script>"],
    ["dot segment to protocol-relative", "/..//evil.com"],
    ["encoded dot segment to protocol-relative", "/%2e%2e//evil.com"],
    ["single dot segment to protocol-relative", "/.//evil.com"],
    ["leading space", " //evil.com"],
    ["no leading slash", "account"],
    ["empty", ""],
    ["sign-in loop", "/auth"],
    ["sign-in loop with trailing slash", "/auth/"],
    ["sign-in loop with query", "/auth?redirect=/account"],
    ["encoded sign-in loop", "/%61uth"],
    ["too long", "/" + "a".repeat(INTERNAL_REDIRECT_MAX_LENGTH)],
    ["number", 42],
    ["array", ["/account"]],
    ["object", { toString: () => "/account" }],
    ["null", null],
    ["undefined", undefined],
  ];
  for (const [label, value] of rejected) {
    test(label + " falls back to /account", () => {
      assert.equal(sanitizeInternalRedirect(value), "/account");
      assert.equal(safeInternalRedirectParam(value), undefined);
    });
  }

  test("a custom fallback is returned for unsafe values", () => {
    assert.equal(sanitizeInternalRedirect("//evil.com", "/"), "/");
    assert.equal(AUTH_REDIRECT_FALLBACK, "/account");
  });

  test("every accepted result resolves to https://mtdgc.com with a single leading slash", () => {
    const inputs = [...rejected.map(([, v]) => v), "/account", "/orders", "/checkout?step=1", "/..//evil.com"];
    for (const value of inputs) {
      const out = sanitizeInternalRedirect(value);
      assert.ok(out.startsWith("/") && !out.startsWith("//"), out);
      assert.equal(new URL(out, "https://mtdgc.com").origin, "https://mtdgc.com");
      assert.ok(!out.includes("\\"), out);
    }
  });
});

describe("sanitizeInternalRedirect keeps valid internal paths", () => {
  const accepted: Array<[string, string]> = [
    ["/account", "/account"],
    ["/orders", "/orders"],
    ["/checkout?step=1", "/checkout?step=1"],
    ["/wishlist", "/wishlist"],
    ["/admin", "/admin"],
    ["/support", "/support"],
    ["/order/MTD-1234?x=1#proof", "/order/MTD-1234?x=1#proof"],
    ["/catalog?q=free%20fire", "/catalog?q=free%20fire"],
    ["/products/pubg-mobile-uc", "/products/pubg-mobile-uc"],
    ["/", "/"],
    ["/authentic-path", "/authentic-path"],
  ];
  for (const [input, expected] of accepted) {
    test(input + " is kept", () => {
      assert.equal(sanitizeInternalRedirect(input), expected);
      assert.equal(safeInternalRedirectParam(input), expected);
    });
  }
});

describe("auth routes use the shared sanitizer", () => {
  test("/auth validates and re-sanitizes its redirect target", () => {
    const auth = read("routes/auth.tsx");
    assert.match(auth, /const redirect = safeInternalRedirectParam\(search\["redirect"\]\);/);
    assert.match(auth, /const target = sanitizeInternalRedirect\(redirect, "\/account"\);/);
    assert.doesNotMatch(auth, /function safePath/);
    assert.doesNotMatch(auth, /encodeURIComponent\(redirect\)/);
  });

  test("the _authenticated guard sanitizes the way back to sign in", () => {
    const guard = read("routes/_authenticated/route.tsx");
    assert.match(guard, /safeInternalRedirectParam\(location\.href\)/);
    assert.doesNotMatch(guard, /search: \{ redirect: location\.href \}/);
  });

  test("no route builds an auth redirect from raw query values", () => {
    for (const rel of ["routes/auth.tsx", "routes/_authenticated/route.tsx", "components/wishlist-button.tsx", "routes/support.tsx"]) {
      const text = read(rel);
      assert.doesNotMatch(text, /window\.location\.href\s*="/, rel);
      assert.doesNotMatch(text, /location\.(assign|replace)\(/, rel);
    }
  });
});
