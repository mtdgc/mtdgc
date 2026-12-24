import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { OUTAGE_MARKER_HEADER, applyOutageStatus, outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import { applyHtmlCache } from "@/lib/html-cache";
import { guideListedInSitemap, guideRobotsMeta } from "@/lib/guide-seo";

/**
 * HTTP-level outage contract, checked without a build so it runs inside "bun test" before "bun run build" in CI.
 * It combines the route headers() contract (outageHeaders), the response head() robots contract and the
 * server entry step (applyOutageStatus followed by applyHtmlCache) into the final HTTP response a client sees.
 */

const root = resolve(import.meta.dirname, "..", "..");
const src = (path: string) => readFileSync(join(root, "src", path), "utf8");

const OUTAGE_ROUTES = [
  "routes/index.tsx",
  "routes/catalog.tsx",
  "routes/categories.index.tsx",
  "routes/categories.$slug.tsx",
  "routes/products.index.tsx",
  "routes/products.$slug.tsx",
  "routes/guides.$slug.tsx",
];

/** Simulates the SSR document response carrying the route headers(), then the server entry post-processing. */
function serveDocument(path: string, routeHeaders: Record<string, string> | undefined, robots: string | null) {
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", ...(routeHeaders ?? {}) });
  const robotsTag = robots ? '<meta name="robots" content="' + robots + '"/>' : "";
  const ssr = new Response("<!doctype html><html><head>" + robotsTag + "</head><body></body></html>", { status: 200, headers });
  return applyHtmlCache(new Request("https://mtdgc.com" + path), applyOutageStatus(ssr));
}

describe("HTTP outage contract", () => {
  test("an unavailable catalog route answers 503 with Retry-After 60, no-store and no marker", async () => {
    const res = serveDocument("/catalog", outageHeaders(true), "noindex, nofollow");
    assert.equal(res.status, 503);
    assert.equal(res.statusText, "Service Unavailable");
    assert.equal(res.headers.get("retry-after"), "60");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get(OUTAGE_MARKER_HEADER), null);
    assert.equal(res.headers.get("vercel-cdn-cache-control"), null);
    assert.match(await res.text(), /name="robots" content="noindex, nofollow"/);
  });

  test("a healthy catalog route stays 200 and is never marked no-store by the outage step", () => {
    const res = serveDocument("/catalog", outageHeaders(false), null);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("retry-after"), null);
    assert.notEqual(res.headers.get("cache-control"), "no-store");
  });

  test("an unavailable guide answers 503, no-store, Retry-After 60 and noindex, nofollow", async () => {
    const robots = outageRobotsMeta(true)[0]?.content ?? null;
    const res = serveDocument("/guides/pubg-uc-nepal", outageHeaders(true), robots);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("retry-after"), "60");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get(OUTAGE_MARKER_HEADER), null);
    assert.match(await res.text(), /content="noindex, nofollow"/);
  });

  test("healthy guides keep their normal robots rule and 200", () => {
    const live = guideRobotsMeta(guideListedInSitemap({ productSlugs: [] }, null));
    assert.deepEqual(live, []);
    const comingSoon = guideRobotsMeta(false);
    assert.deepEqual(comingSoon, [{ name: "robots", content: "noindex, follow" }]);
    const res = serveDocument("/guides/steam-gift-card-nepal", outageHeaders(false), "noindex, follow");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("retry-after"), null);
  });

  test("every catalog-backed route, including guides, returns outage headers from headers()", () => {
    for (const route of OUTAGE_ROUTES) {
      assert.match(src(route), /\n {2}headers: \(\{ loaderData \}\) => outageHeaders\(/, route);
      assert.ok(src(route).includes("outageRobotsMeta("), route);
    }
  });
});

describe("guide outage handling", () => {
  const guide = src("routes/guides.$slug.tsx");

  test("the guide loader records an unavailable catalog and maps it to outage headers", () => {
    assert.ok(guide.includes("const catalogUnavailable = availability === null;"));
    assert.ok(guide.includes("headers: ({ loaderData }) => outageHeaders(loaderData?.catalogUnavailable === true),"));
  });

  test("an unavailable guide emits noindex, nofollow instead of its normal guide robots rule", () => {
    assert.match(guide, /loaderData\?\.catalogUnavailable\s*\?\s*outageRobotsMeta\(true\)\s*:\s*guideRobotsMeta\(loaderData\?\.guideListed \?\? true\)/);
  });

  test("an unavailable guide keeps editorial content and shows the inline Retry notice", () => {
    assert.ok(guide.includes("{catalogUnavailable ? (\n            <CatalogUnavailableSection className=\"mt-3\" />"));
    assert.ok(guide.includes("{landing.paragraphs.map("));
    assert.ok(guide.includes("{landing.steps.map("));
    assert.ok(guide.includes("if (!saved) throw notFound();"));
    assert.doesNotMatch(guide, /SUPABASE_/);
  });

  test("unknown guides still 404 before any catalog read", () => {
    const loader = guide.slice(guide.indexOf("loader: async"), guide.indexOf("listCatalog()"));
    assert.ok(loader.includes("throw notFound();"));
  });
});

type OutageScript = {
  MALFORMED_SLUG_PATHS: string[];
  UNVERIFIABLE_SLUG_PATHS: string[];
  STATIC_PATHS: string[];
  checkMalformedSlug: (pathname: string, res: { status: number; headers: Headers; body: string }) => string[];
  checkStaticPage: (pathname: string, res: { status: number; headers: Headers; body: string }) => string[];
  checkMissingPage: (res: { status: number; headers: Headers; body: string }) => string[];
};

async function loadOutageScript(): Promise<OutageScript> {
  const url = new URL("../../scripts/check-outage-http.mjs", import.meta.url).href;
  return (await import(/* @vite-ignore */ url)) as OutageScript;
}

describe("post-build outage check covers slug and static page contracts", () => {
  const script = readFileSync(join(root, "scripts", "check-outage-http.mjs"), "utf8");

  test("/deals is static and never reads the database", () => {
    const deals = src("routes/deals.tsx");
    assert.doesNotMatch(deals, /loader:|supabase|catalog\.functions|listCatalog/);
  });

  test("the check asserts malformed slugs stay 404 and unverifiable slugs use the outage contract", async () => {
    const mod = await loadOutageScript();
    assert.deepEqual(mod.MALFORMED_SLUG_PATHS, ["/categories/Bad_Slug!", "/products/Bad_Slug!"]);
    assert.deepEqual(mod.UNVERIFIABLE_SLUG_PATHS, ["/categories/nope-unknown-category", "/products/nope-unknown-product"]);
    const notFound = { status: 404, headers: new Headers(), body: "<html></html>" };
    assert.deepEqual(mod.checkMalformedSlug("/products/Bad_Slug!", notFound), []);
    assert.equal(mod.checkMalformedSlug("/products/Bad_Slug!", { ...notFound, status: 503 }).length, 1);
    assert.equal(mod.checkMalformedSlug("/products/Bad_Slug!", { ...notFound, body: "SUPABASE_URL" }).length, 1);
  });

  test("the check asserts static and private pages stay 200 and missing pages stay 404 during an outage", async () => {
    const mod = await loadOutageScript();
    for (const path of ["/deals", "/faq", "/policies", "/policies/privacy", "/policies/terms", "/policies/refunds", "/cart", "/checkout", "/track-order"]) {
      assert.ok(mod.STATIC_PATHS.includes(path), path);
    }
    const ok = { status: 200, headers: new Headers(), body: "<html></html>" };
    assert.deepEqual(mod.checkStaticPage("/faq", ok), []);
    assert.equal(mod.checkStaticPage("/faq", { ...ok, status: 500 }).length, 1);
    assert.equal(mod.checkStaticPage("/faq", { ...ok, headers: new Headers({ "x-mtdgc-outage": "1" }) }).length, 1);
    assert.deepEqual(mod.checkMissingPage({ status: 404, headers: new Headers(), body: "" }), []);
    assert.equal(mod.checkMissingPage({ status: 200, headers: new Headers(), body: "" }).length, 1);
    assert.match(script, /for \(const pathname of STATIC_PATHS\)/);
  });
});

describe("post-build check covers private and public header contracts", () => {
  const script = readFileSync(join(root, "scripts", "check-outage-http.mjs"), "utf8");

  test("private and transactional pages must be private, no-store and noindex, nofollow", async () => {
    const mod = (await loadOutageScript()) as unknown as {
      PRIVATE_HEADER_PATHS: string[];
      checkPrivateHeaders: (p: string, r: { status: number; headers: Headers; body: string }) => string[];
    };
    for (const path of ["/cart", "/checkout", "/auth", "/account", "/orders", "/wishlist", "/admin", "/admin/nested-check", "/order/MTD-HEADER-CHECK"]) {
      assert.ok(mod.PRIVATE_HEADER_PATHS.includes(path), path);
    }
    const good = { status: 200, headers: new Headers({ "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" }), body: "" };
    assert.deepEqual(mod.checkPrivateHeaders("/cart", good), []);
    assert.equal(mod.checkPrivateHeaders("/cart", { ...good, headers: new Headers({ "cache-control": "private, no-cache", "x-robots-tag": "noindex, nofollow" }) }).length, 1);
    assert.equal(mod.checkPrivateHeaders("/cart", { ...good, headers: new Headers({ "cache-control": "private, no-store" }) }).length, 1);
    assert.equal(mod.checkPrivateHeaders("/cart", { ...good, status: 503 }).length, 1);
    assert.match(script, /for \(const pathname of PRIVATE_HEADER_PATHS\)/);
  });

  test("public pages, including /track-order, must not pick up the private headers", async () => {
    const mod = (await loadOutageScript()) as unknown as {
      PUBLIC_HEADER_PATHS: string[];
      checkPublicHeaders: (p: string, r: { status: number; headers: Headers; body: string }) => string[];
    };
    assert.ok(mod.PUBLIC_HEADER_PATHS.includes("/track-order"));
    const ok = { status: 200, headers: new Headers({ "cache-control": "private, no-cache" }), body: "<html></html>" };
    assert.deepEqual(mod.checkPublicHeaders("/track-order", ok), []);
    assert.equal(mod.checkPublicHeaders("/track-order", { ...ok, headers: new Headers({ "x-robots-tag": "noindex, nofollow" }) }).length, 1);
    assert.equal(mod.checkPublicHeaders("/track-order", { ...ok, body: '<meta name="robots" content="noindex"/>' }).length, 1);
    assert.equal(mod.checkPublicHeaders("/faq", { ...ok, headers: new Headers({ "cache-control": "private, no-store" }) }).length, 1);
    assert.match(script, /for \(const pathname of PUBLIC_HEADER_PATHS\)/);
  });
});
