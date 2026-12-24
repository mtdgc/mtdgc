import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { applyHtmlCache, decideHtmlCache, isPrivatePath, isPublicHtmlPath } from "./html-cache";

const html = (init: ResponseInit = {}) =>
  new Response("<html></html>", { status: 200, ...init, headers: { "content-type": "text/html; charset=utf-8", ...(init.headers as Record<string, string> | undefined) } });
const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://mtdgc.com${path}`, { headers });

describe("public HTML cache allowlist", () => {
  test("public storefront pages are cacheable", () => {
    for (const path of ["/", "/catalog", "/products/pubg-mobile-uc", "/categories/gift-cards", "/guides/x", "/policies", "/policies/refunds", "/faq", "/about", "/how-it-works", "/support"]) {
      assert.equal(isPublicHtmlPath(path), true, path);
      assert.equal(decideHtmlCache(get(path), html()).kind, "public", path);
    }
  });

  test("cart, checkout, account, admin, sign-in and order pages are never CDN-cached", () => {
    for (const path of ["/checkout", "/cart", "/account", "/admin", "/auth", "/order/MT-123", "/orders", "/track-order", "/track", "/wishlist"]) {
      assert.equal(isPrivatePath(path), true, path);
      assert.equal(isPublicHtmlPath(path), false, path);
      const out = applyHtmlCache(get(path), html());
      const expected = path === "/track-order" || path === "/track" ? "private, no-cache" : "private, no-store";
      assert.equal(out.headers.get("cache-control"), expected, path);
      assert.equal(out.headers.get("vercel-cdn-cache-control"), null, path);
    }
  });

  test("unknown paths, errors, cookies, auth and non-HTML are left alone", () => {
    assert.equal(decideHtmlCache(get("/something-else"), html()).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/products/x"), html({ status: 404 })).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/products/x"), html({ status: 500 })).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/"), html({ headers: { "set-cookie": "a=b" } })).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/", { authorization: "Bearer x" }), html()).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/"), html({ headers: { "cache-control": "private" } })).kind, "unchanged");
    assert.equal(decideHtmlCache(new Request("https://mtdgc.com/", { method: "POST" }), html()).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/_serverFn/abc"), new Response("{}", { headers: { "content-type": "application/json" } })).kind, "unchanged");
    assert.equal(decideHtmlCache(get("/products"), html()).kind, "public");
    assert.equal(isPublicHtmlPath("/products/"), false);
  });

  test("public pages get a 60 second edge cache and browsers still revalidate", () => {
    const out = applyHtmlCache(get("/"), html());
    assert.equal(out.headers.get("cache-control"), "public, max-age=0, must-revalidate");
    assert.equal(out.headers.get("vercel-cdn-cache-control"), "max-age=60, stale-while-revalidate=60");
  });
});
