import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { applyHtmlCache, isPrivateNoStorePath, PRIVATE_NO_STORE_CACHE } from "./html-cache";
import { applyPrivateRobotsHeader, isPrivateNoindexPath, PRIVATE_ROBOTS_HEADER } from "./private-robots";

/**
 * Sprint 32: private and transactional routes answer with Cache-Control: private, no-store and
 * X-Robots-Tag: noindex, nofollow, while /track-order stays indexable and public pages keep their cache.
 * Also locks the mobile keyboard and autofill hints on customer form inputs.
 */

const SRC = join(import.meta.dirname, "..");
const src = (path: string) => readFileSync(join(SRC, path), "utf8");

const PRIVATE_PATHS = [
  "/cart",
  "/checkout",
  "/auth",
  "/account",
  "/account/settings",
  "/orders",
  "/wishlist",
  "/admin",
  "/admin/anything",
  "/order",
  "/order/MTD-12345",
];
const PUBLIC_PATHS = ["/", "/catalog", "/products/pubg-mobile-uc", "/faq", "/support", "/track-order", "/track-order?x=1"];

const html = (init: ResponseInit = {}) =>
  new Response("<html></html>", {
    status: 200,
    ...init,
    headers: { "content-type": "text/html; charset=utf-8", ...(init.headers as Record<string, string> | undefined) },
  });

/** The server entry order: html cache, then the private robots header. */
function serve(path: string, response = html()): Response {
  const request = new Request("https://mtdgc.com" + path);
  return applyPrivateRobotsHeader(request, applyHtmlCache(request, response));
}

describe("private and transactional route headers", () => {
  test("private and transactional HTML is private, no-store and noindex, nofollow", () => {
    for (const path of PRIVATE_PATHS) {
      const pathname = path;
      assert.equal(isPrivateNoStorePath(pathname), true, path);
      assert.equal(isPrivateNoindexPath(pathname), true, path);
      const out = serve(path);
      assert.equal(out.headers.get("cache-control"), PRIVATE_NO_STORE_CACHE, path);
      assert.equal(out.headers.get("cache-control"), "private, no-store", path);
      assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER, path);
      assert.equal(out.headers.get("vercel-cdn-cache-control"), null, path);
    }
  });

  test("private error and not-found HTML is no-store too", () => {
    for (const status of [404, 500]) {
      const out = serve("/order/MTD-1", html({ status }));
      assert.equal(out.headers.get("cache-control"), "private, no-store", String(status));
      assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER, String(status));
    }
  });

  test("a response that is already no-store keeps its own cache-control", () => {
    const out = serve("/checkout", html({ headers: { "cache-control": "no-store" } }));
    assert.equal(out.headers.get("cache-control"), "no-store");
    assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER);
  });

  test("/track-order stays indexable and keeps private, no-cache", () => {
    for (const path of ["/track-order", "/track"]) {
      assert.equal(isPrivateNoindexPath(path), false, path);
      const out = serve(path);
      assert.equal(out.headers.get("cache-control"), "private, no-cache", path);
      assert.equal(out.headers.has("x-robots-tag"), false, path);
    }
  });

  test("public pages and lookalike paths are untouched", () => {
    for (const path of PUBLIC_PATHS) {
      const out = serve(path);
      assert.equal(out.headers.has("x-robots-tag"), false, path);
      assert.notEqual(out.headers.get("cache-control"), "private, no-store", path);
    }
    for (const path of ["/accountant", "/carts", "/ordering", "/authors"]) {
      assert.equal(isPrivateNoindexPath(path), false, path);
      assert.equal(isPrivateNoStorePath(path), false, path);
    }
    assert.equal(serve("/").headers.get("cache-control"), "public, max-age=0, must-revalidate");
  });

  test("non-HTML responses such as assets and API payloads are left alone", () => {
    const asset = new Response("x", { status: 200, headers: { "content-type": "application/javascript" } });
    const out = serve("/account", asset);
    assert.equal(out.headers.has("cache-control"), false);
    assert.equal(out.headers.has("x-robots-tag"), false);
    const api = new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    const apiOut = serve("/_serverFn/abc", api);
    assert.equal(apiOut.headers.has("cache-control"), false);
  });

  test("the server entry applies both header steps", () => {
    const server = src("server.ts");
    assert.match(server, /applyHtmlCache\(/);
    assert.match(server, /applyPrivateRobotsHeader\(/);
  });
});

/** Returns the opening tag of the element with the given id attribute. */
function tagWithId(source: string, id: string): string {
  const marker = id.startsWith("{") ? "id=" + id : 'id="' + id + '"';
  const at = source.indexOf(marker);
  assert.notEqual(at, -1, "missing id " + id);
  const start = source.lastIndexOf("<", at);
  // Attributes can contain ">" inside arrow functions, so read a fixed window of the opening tag.
  return source.slice(start, Math.min(source.length, at + 900));
}

function spreadTag(source: string, spreadId: string): string {
  const at = source.indexOf('{...aria("' + spreadId + '")}');
  assert.notEqual(at, -1, "missing " + spreadId);
  const start = source.lastIndexOf("<", at);
  return source.slice(start, Math.min(source.length, at + 900));
}

describe("mobile keyboard and autofill hints", () => {
  const checkout = src("routes/checkout.tsx");
  const account = src("routes/_authenticated/account.tsx");
  const auth = src("routes/auth.tsx");
  const track = src("routes/track-order.tsx");
  const support = src("routes/support.tsx");
  const order = src("routes/order.$orderNumber.tsx");
  const proof = src("components/payment-proof-form.tsx");

  test("email fields use email type, keyboard, autofill, no capitals and no spellcheck", () => {
    for (const [label, tag] of [
      ["checkout email", spreadTag(checkout, "co-email")],
      ["auth email", tagWithId(auth, "auth-email")],
    ] as const) {
      for (const attr of ['type="email"', 'inputMode="email"', 'autoComplete="email"', 'autoCapitalize="none"', "spellCheck={false}"]) {
        assert.ok(tag.includes(attr), label + " missing " + attr);
      }
    }
    const accountEmail = tagWithId(account, "{PROFILE_FIELD_IDS.deliveryEmail}");
    for (const attr of ['type="email"', 'inputMode="email"', 'autoComplete="email"', 'autoCapitalize="none"', "spellCheck={false}"]) {
      assert.ok(accountEmail.includes(attr), "account email missing " + attr);
    }
  });

  test("phone fields use tel type, keyboard and autofill", () => {
    const phone = spreadTag(checkout, "co-phone");
    for (const attr of ['type="tel"', 'inputMode="tel"', 'autoComplete="tel"']) assert.ok(phone.includes(attr), "checkout phone missing " + attr);
    const accountPhone = tagWithId(account, "{PROFILE_FIELD_IDS.phone}");
    for (const attr of ['type="tel"', 'inputMode="tel"', 'autoComplete="tel"']) assert.ok(accountPhone.includes(attr), "account phone missing " + attr);
  });

  test("customer name fields autofill the full name", () => {
    assert.ok(spreadTag(checkout, "co-name").includes('autoComplete="name"'));
    assert.ok(tagWithId(account, "{PROFILE_FIELD_IDS.displayName}").includes('autoComplete="name"'));
  });

  test("order number fields are not autofilled, capitalised and not spellchecked", () => {
    for (const [label, tag] of [
      ["track order", tagWithId(track, "tracking-order-number")],
      ["support order", tagWithId(support, "support-order")],
    ] as const) {
      for (const attr of ['autoComplete="off"', 'autoCapitalize="characters"', "spellCheck={false}"]) {
        assert.ok(tag.includes(attr), label + " missing " + attr);
      }
    }
  });

  test("mixed email or phone and reference fields avoid capitals and spellcheck", () => {
    for (const [label, tag] of [
      ["track contact", tagWithId(track, "tracking-contact")],
      ["order unlock contact", tagWithId(order, "order-contact")],
      ["proof reference", tagWithId(proof, "proof-ref")],
    ] as const) {
      assert.ok(tag.includes('autoCapitalize="none"'), label + " missing autoCapitalize none");
      assert.ok(tag.includes("spellCheck={false}"), label + " missing spellCheck false");
    }
  });

  test("password fields use current-password on sign-in and new-password on sign-up", () => {
    assert.ok(tagWithId(auth, "auth-password").includes('autoComplete={mode === "signin" ? "current-password" : "new-password"}'));
    assert.ok(tagWithId(auth, "auth-confirm").includes('autoComplete="new-password"'));
  });
});
