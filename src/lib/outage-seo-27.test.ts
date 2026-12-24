import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  OUTAGE_MARKER_HEADER,
  OUTAGE_RETRY_AFTER_SECONDS,
  OUTAGE_ROBOTS_CONTENT,
  applyOutageStatus,
  outageHeaders,
  outageRobotsMeta,
} from "@/lib/outage-seo";
import { applyHtmlCache } from "@/lib/html-cache";

const src = (path: string) => readFileSync(join(resolve(import.meta.dirname, ".."), path), "utf8");

const CATALOG_ROUTES = [
  "routes/index.tsx",
  "routes/catalog.tsx",
  "routes/categories.index.tsx",
  "routes/categories.$slug.tsx",
  "routes/products.index.tsx",
  "routes/products.$slug.tsx",
];

describe("outage SEO helpers", () => {
  test("healthy pages get no outage headers and no outage robots meta", () => {
    assert.equal(outageHeaders(false), undefined);
    assert.deepEqual(outageRobotsMeta(false), []);
  });

  test("unavailable pages get the marker, no-store, Retry-After 60 and noindex, nofollow", () => {
    assert.deepEqual(outageHeaders(true), {
      [OUTAGE_MARKER_HEADER]: "1",
      "cache-control": "no-store",
      "retry-after": "60",
    });
    assert.equal(OUTAGE_RETRY_AFTER_SECONDS, 60);
    assert.equal(OUTAGE_ROBOTS_CONTENT, "noindex, nofollow");
    assert.deepEqual(outageRobotsMeta(true), [{ name: "robots", content: "noindex, nofollow" }]);
  });

  test("a marked response becomes 503 with Retry-After and no-store, and the marker is removed", async () => {
    const marked = new Response("<html>unavailable</html>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        [OUTAGE_MARKER_HEADER]: "1",
        "cache-control": "no-store",
        "retry-after": "60",
        "vercel-cdn-cache-control": "max-age=60",
      },
    });
    const result = applyOutageStatus(marked);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get(OUTAGE_MARKER_HEADER), null);
    assert.equal(result.headers.get("retry-after"), "60");
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.headers.get("vercel-cdn-cache-control"), null);
    assert.equal(await result.text(), "<html>unavailable</html>");
  });

  test("unmarked responses pass through unchanged", () => {
    const ok = new Response("ok", { status: 200, headers: { "cache-control": "public" } });
    assert.equal(applyOutageStatus(ok), ok);
    const missing = new Response("missing", { status: 404 });
    assert.equal(applyOutageStatus(missing), missing);
  });

  test("the CDN cache step never re-caches a 503 outage page", () => {
    const outage = applyOutageStatus(new Response("<html></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", [OUTAGE_MARKER_HEADER]: "1" },
    }));
    const cached = applyHtmlCache(new Request("https://mtdgc.com/catalog"), outage);
    assert.equal(cached.status, 503);
    assert.equal(cached.headers.get("vercel-cdn-cache-control"), null);
    assert.equal(cached.headers.get("cache-control"), "no-store");
  });

  test("the server entry applies the outage status before the HTML cache step", () => {
    const server = readFileSync(join(resolve(import.meta.dirname, ".."), "..", "src", "server.ts"), "utf8");
    assert.ok(server.includes("applyHtmlCache(request, applyOutageStatus(await normalizeCatastrophicSsrResponse(response)))"));
  });
});

describe("outage noindex on catalog routes", () => {
  test("every catalog-backed public route sets outage headers and noindex, nofollow when unavailable", () => {
    for (const route of CATALOG_ROUTES) {
      const body = src(route);
      assert.ok(body.includes("headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),"), route);
      assert.ok(body.includes("outageRobotsMeta("), route);
    }
  });

  test("category and product outage heads use noindex, nofollow while not-found heads keep noindex", () => {
    for (const route of ["routes/categories.$slug.tsx", "routes/products.$slug.tsx"]) {
      const body = src(route);
      assert.ok(body.includes("...outageRobotsMeta(true)"));
      assert.ok(body.includes('{ name: "robots", content: "noindex" }'));
    }
  });

  test("route files never import server-only response helpers directly", () => {
    for (const route of CATALOG_ROUTES) {
      assert.doesNotMatch(src(route), /@tanstack\/react-start\/server/);
    }
  });
});

describe("home and deals SSR resilience", () => {
  test("home uses the safe catalog loader instead of an empty fallback", () => {
    const home = src("routes/index.tsx");
    assert.ok(home.includes("loader: () => loadCatalogListSafely(() => listCatalog()),"));
    assert.ok(!home.includes("return { products: [] as CatalogProduct[], categories: [] as CatalogCategory[] };"));
    assert.ok(home.includes("<CatalogUnavailableSection"));
    assert.ok(home.includes("const catalogUnavailable = isCatalogUnavailable(loaderData) && !data;"));
  });

  test("the home unavailable notice uses fixed copy, role alert and a focus-safe Retry", () => {
    const notice = src("components/catalog-unavailable-section.tsx");
    assert.ok(notice.includes('role="alert"'));
    assert.ok(notice.includes("<FocusSafeRetryButton"));
    assert.ok(notice.includes("data-storefront-unavailable"));
    assert.doesNotMatch(notice, /SUPABASE_/);
    assert.doesNotMatch(notice, /error\.message/);
  });

  test("deals does not read the catalog on the server, so an outage cannot turn it into a 500", () => {
    const deals = src("routes/deals.tsx");
    assert.ok(!deals.includes("loader"));
    assert.ok(!deals.includes("catalog.functions"));
  });
});

describe("sticky header scroll clearance", () => {
  test("html reserves 8rem of scroll padding once, without a second 8rem scroll margin on anchored elements", () => {
    const css = src("styles.css");
    assert.match(css, /\nhtml \{\n {2}scroll-padding-top: 8rem;\n\}/);
    // Scroll padding and scroll margin add together, so a global [id] scroll-margin-top would double the offset.
    assert.doesNotMatch(css, /\n\[id\] \{\n {2}scroll-margin-top:/);
  });
});
