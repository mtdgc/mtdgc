import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { renderErrorPage } from "./error-page";
import { LEGACY_ALIAS_REDIRECTS, pathRedirect } from "./path-redirects";
import { applyPrivateRobotsHeader, isNoindexErrorStatus, PRIVATE_ROBOTS_HEADER } from "./private-robots";

// Sprint 57: sitemap, canonical, redirect and robots audit.

const ORIGIN = "https://mtdgc.com";
const req = (path: string, method = "GET") => new Request(ORIGIN + path, { method });
const html = (status: number, headers: Record<string, string> = {}) =>
  new Response("<!doctype html><html></html>", { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });

function location(path: string, method = "GET"): { status: number; location: string | null } | null {
  const res = pathRedirect(req(path, method));
  return res ? { status: res.status, location: res.headers.get("location") } : null;
}

describe("sprint 57: legacy alias redirects in one hop", () => {
  const aliases = Object.entries(LEGACY_ALIAS_REDIRECTS);

  test("alias map matches the redirect-only route files", () => {
    for (const [alias, target] of aliases) {
      const file = readFileSync(new URL(`../routes${alias}.tsx`, import.meta.url), "utf8");
      assert.ok(file.includes(`redirect({ to: "${target}"`), `${alias} route should redirect to ${target}`);
    }
    assert.equal(aliases.length, 6);
  });

  for (const [alias, target] of aliases) {
    test(`${alias} redirects straight to ${target}`, () => {
      assert.deepEqual(location(alias), { status: 301, location: target });
    });
    test(`${alias}/ (trailing slash) redirects straight to ${target}`, () => {
      assert.deepEqual(location(alias + "/"), { status: 301, location: target });
      assert.deepEqual(location(alias + "///"), { status: 301, location: target });
    });
    test(`${alias} mixed case redirects straight to ${target}`, () => {
      const upper = alias.toUpperCase();
      const mixed = alias.slice(0, 2) + alias.slice(2).toUpperCase();
      assert.deepEqual(location(upper), { status: 301, location: target });
      assert.deepEqual(location(mixed + "/"), { status: 301, location: target });
    });
    test(`${alias} keeps the query string`, () => {
      assert.deepEqual(location(alias + "?utm_source=x&b=2"), { status: 301, location: target + "?utm_source=x&b=2" });
      assert.deepEqual(location(alias + "/?utm_source=x"), { status: 301, location: target + "?utm_source=x" });
      assert.deepEqual(location(alias.toUpperCase() + "/?utm_source=x"), { status: 301, location: target + "?utm_source=x" });
    });
  }

  test("HEAD is redirected like GET; POST is left alone", () => {
    assert.deepEqual(location("/terms/", "HEAD"), { status: 301, location: "/policies/terms" });
    assert.equal(location("/terms", "POST"), null);
    assert.equal(location("/terms/", "POST"), null);
  });

  test("alias redirect is cacheable and permanent", () => {
    const res = pathRedirect(req("/terms/"));
    assert.equal(res?.status, 301);
    assert.equal(res?.headers.get("cache-control"), "public, max-age=3600");
  });
});

describe("sprint 57: trailing slash and non-alias passthrough", () => {
  test("non-alias pages without a trailing slash pass through", () => {
    for (const path of ["/", "/catalog", "/faq", "/policies/terms", "/track-order", "/products/pubg-mobile-uc", "/terms-of-use", "/tracking", "/refunds"]) {
      assert.equal(location(path), null, path);
      assert.equal(location(path + "?utm_source=x"), null, path + " query");
    }
  });

  test("non-alias trailing slashes still get a permanent redirect that keeps the query", () => {
    assert.deepEqual(location("/catalog/"), { status: 301, location: "/catalog" });
    assert.deepEqual(location("/policies/refunds/?a=1"), { status: 301, location: "/policies/refunds?a=1" });
    assert.deepEqual(location("/catalog//"), { status: 301, location: "/catalog" });
  });

  test("leading slashes are collapsed so the Location stays same-origin", () => {
    const res = location("//evil.example/");
    assert.equal(res?.status, 301);
    assert.ok(res?.location?.startsWith("/") && !res.location.startsWith("//"), String(res?.location));
  });

  test("server entry uses pathRedirect", () => {
    const server = readFileSync(new URL("../server.ts", import.meta.url), "utf8");
    assert.match(server, /pathRedirect\(request\)/);
    assert.doesNotMatch(server, /trailingSlashRedirect/);
  });
});

describe("sprint 57: X-Robots-Tag on 404 and 5xx HTML", () => {
  test("status classification", () => {
    assert.equal(isNoindexErrorStatus(404), true);
    assert.equal(isNoindexErrorStatus(500), true);
    assert.equal(isNoindexErrorStatus(503), true);
    assert.equal(isNoindexErrorStatus(200), false);
    assert.equal(isNoindexErrorStatus(301), false);
    assert.equal(isNoindexErrorStatus(403), false);
  });

  for (const status of [404, 500, 503]) {
    test(`public path with status ${status} gets noindex, nofollow`, () => {
      const out = applyPrivateRobotsHeader(req("/nope-xyz"), html(status));
      assert.equal(out.status, status);
      assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER);
    });
  }

  test("200 public pages stay indexable", () => {
    assert.equal(applyPrivateRobotsHeader(req("/faq"), html(200)).headers.has("x-robots-tag"), false);
  });

  test("non-HTML 404 responses are not tagged", () => {
    const res = new Response("nope", { status: 404, headers: { "content-type": "text/plain" } });
    assert.equal(applyPrivateRobotsHeader(req("/missing.txt"), res).headers.has("x-robots-tag"), false);
  });

  test("an existing X-Robots-Tag is kept", () => {
    const out = applyPrivateRobotsHeader(req("/nope"), html(404, { "x-robots-tag": "noindex" }));
    assert.equal(out.headers.get("x-robots-tag"), "noindex");
  });

  test("private routes still get the header on 200", () => {
    assert.equal(applyPrivateRobotsHeader(req("/Cart"), html(200)).headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER);
  });

  test("fallback error page from the server catch block passes through the header step", () => {
    const server = readFileSync(new URL("../server.ts", import.meta.url), "utf8");
    const catchBlock = server.slice(server.indexOf("catch (error)"));
    assert.match(catchBlock, /applyPrivateRobotsHeader\(/);
  });
});

describe("sprint 57: fallback error page robots meta", () => {
  test("error page HTML carries noindex, nofollow", () => {
    const page = renderErrorPage();
    assert.match(page, /<meta name="robots" content="noindex, nofollow" \/>/);
    assert.equal(page.match(/name="robots"/g)?.length, 1);
  });
});
