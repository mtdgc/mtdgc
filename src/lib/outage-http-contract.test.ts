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
