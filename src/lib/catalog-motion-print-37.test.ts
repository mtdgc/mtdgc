import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  CATALOG_QUERY_MAX,
  catalogAvailabilityParam,
  catalogCategoryParam,
  catalogPriceParam,
  catalogQueryParam,
  catalogSortParam,
  resolveCatalogCategory,
  validateCatalogSearch,
} from "./catalog-query";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const css = read("../styles.css");
const catalog = read("../routes/catalog.tsx");

function block(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, "missing " + marker);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("unterminated " + marker);
}

describe("catalog URL search parameter validation", () => {
  test("keeps ordinary search text", () => {
    assert.equal(catalogQueryParam("pubg"), "pubg");
    assert.equal(catalogQueryParam("  Free Fire  "), "Free Fire");
  });

  test("caps oversized search text at 120 characters", () => {
    assert.equal(CATALOG_QUERY_MAX, 120);
    assert.equal(catalogQueryParam("a".repeat(500))?.length, 120);
    assert.equal(catalogQueryParam("b".repeat(120))?.length, 120);
  });

  test("does not split surrogate pairs when capping", () => {
    const value = "x".repeat(119) + "\u{1F600}" + "tail";
    const capped = catalogQueryParam(value)!;
    assert.equal(Array.from(capped).length, 120);
    assert.ok(capped.endsWith("\u{1F600}"));
  });

  test("strips control, zero-width and bidi-override characters", () => {
    assert.equal(catalogQueryParam("pubg\u202E\u0000"), "pubg");
    assert.equal(catalogQueryParam("free\u200Bfire\u2066"), "freefire");
    assert.equal(catalogQueryParam("pubg\nmobile"), "pubg mobile");
    assert.equal(catalogQueryParam("\u0000\u202E"), undefined);
  });

  test("keeps Nepali text and its joiners", () => {
    assert.equal(catalogQueryParam("\u092A\u094D\u200D\u0930"), "\u092A\u094D\u200D\u0930");
  });

  test("accepts numeric and boolean values produced by JSON search parsing (?q=123)", () => {
    assert.equal(catalogQueryParam(123), "123");
    assert.equal(catalogQueryParam(0), "0");
    assert.equal(catalogQueryParam(true), "true");
    assert.equal(catalogQueryParam(Number.NaN), undefined);
    assert.equal(catalogQueryParam(Number.POSITIVE_INFINITY), undefined);
  });

  test("uses the first usable value of repeated keys and drops objects and null", () => {
    assert.equal(catalogQueryParam(["pubg", "ff"]), "pubg");
    assert.equal(catalogQueryParam(["", 42]), "42");
    assert.equal(catalogQueryParam({ q: "x" }), undefined);
    assert.equal(catalogQueryParam(null), undefined);
    assert.equal(catalogQueryParam(undefined), undefined);
    assert.equal(catalogQueryParam([["nested"]]), undefined);
  });

  test("drops unknown sort, availability and price values (?sort=bogus)", () => {
    assert.equal(catalogSortParam("bogus"), undefined);
    assert.equal(catalogSortParam(5), undefined);
    assert.equal(catalogSortParam("price-asc"), "price-asc");
    assert.equal(catalogSortParam("PRICE-DESC"), "price-desc");
    assert.equal(catalogAvailabilityParam("zzz"), undefined);
    assert.equal(catalogAvailabilityParam("coming_soon"), "coming_soon");
    assert.equal(catalogPriceParam("nope"), undefined);
    assert.equal(catalogPriceParam("under-1000"), "under-1000");
    assert.equal(catalogPriceParam(["over-3000"]), "over-3000");
  });

  test("drops category values that are not slug-shaped", () => {
    assert.equal(catalogCategoryParam(["x"]), "x");
    assert.equal(catalogCategoryParam({ a: 1 }), undefined);
    assert.equal(catalogCategoryParam("<script>"), undefined);
    assert.equal(catalogCategoryParam("c".repeat(200)), undefined);
    assert.equal(catalogCategoryParam("Game-Top-Ups"), "game-top-ups");
  });

  test("validates the whole search object and ignores unknown keys such as ?page=-5", () => {
    const result = validateCatalogSearch({ q: 123, sort: 5, category: ["x"], page: -5, availability: "zzz", price: "nope", platform: "p".repeat(300) });
    assert.deepEqual(result, { q: "123", category: "x", sort: undefined, availability: undefined, price: undefined, platform: "p".repeat(80), region: undefined });
    assert.equal("page" in result, false);
    assert.doesNotThrow(() => validateCatalogSearch({ q: { deep: [1] }, category: null, sort: [[1]], platform: false }));
  });

  test("never throws on hostile input", () => {
    for (const value of [Symbol.for("x"), () => 1, 1n, new Date(), [null, undefined, {}]]) {
      assert.doesNotThrow(() => validateCatalogSearch({ q: value, category: value, sort: value, availability: value, price: value, platform: value, region: value }));
    }
  });

  test("unknown categories fall back to all, known and navigation categories stay", () => {
    const known = ["game-top-ups", "gift-cards", "subscriptions"];
    assert.equal(resolveCatalogCategory("does-not-exist", known), "all");
    assert.equal(resolveCatalogCategory("x", known), "all");
    assert.equal(resolveCatalogCategory("gift-cards", known), "gift-cards");
    assert.equal(resolveCatalogCategory("software", known), "software");
    assert.equal(resolveCatalogCategory(undefined, known), "all");
    assert.equal(resolveCatalogCategory("all", known), "all");
  });
});

describe("catalog filter accessibility", () => {
  test("the catalog route uses the shared validator", () => {
    assert.match(catalog, /validateSearch: \(search: Record<string, unknown>\): CatalogSearch => validateCatalogSearch\(search\)/);
    assert.match(catalog, /resolveCatalogCategory\(search\.category/);
  });

  test("filtered result counts are announced politely", () => {
    const statuses = catalog.match(/role="status" aria-live="polite" aria-atomic="true"/g) ?? [];
    assert.ok(statuses.length >= 2, "expected result count and load status regions");
  });

  test("clearing filters or search moves focus to the search box or heading", () => {
    assert.match(catalog, /onClick=\{clearAllAndFocus\}>\{query \|\| filterCount \? "Reset filters" : "Browse all products"\}</);
    assert.match(catalog, /onClick=\{clearAllAndFocus\}>See what you can order now</);
    assert.match(catalog, /focusAfterClear\(\); \}\} className="h-11 max-w-full/);
    assert.match(catalog, /<h1 ref=\{headingRef\} tabIndex=\{-1\}/);
    assert.match(catalog, /"header-search-mobile", "header-search-desktop"/);
  });

  test("filter chips and the sort control keep 44px touch targets", () => {
    assert.match(catalog, /min-h-11 min-w-11 rounded-full border/);
    assert.match(css, /#main-content select#sort \{ min-height: 44px; \}/);
  });
});

describe("prefers-reduced-motion", () => {
  const reduce = block(css, "@media (prefers-reduced-motion: reduce)");

  test("animations and transitions become instant and scrolling is not smooth", () => {
    assert.match(reduce, /animation-duration: 0\.01ms !important/);
    assert.match(reduce, /animation-iteration-count: 1 !important/);
    assert.match(reduce, /transition-duration: 0\.01ms !important/);
    assert.match(reduce, /scroll-behavior: auto !important/);
    assert.match(reduce, /\.reveal, \.ticker, \.notice-fade \{ animation: none !important; \}/);
  });

  test("decorative motion only runs when motion is allowed", () => {
    assert.match(css, /@utility ticker \{ @media \(prefers-reduced-motion: no-preference\)/);
    assert.match(css, /@utility reveal \{ @media \(prefers-reduced-motion: no-preference\)/);
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.notice-fade/);
  });

  test("the notice bar stops rotating and scripted smooth scrolls become instant", () => {
    const header = read("../components/site-header.tsx");
    assert.match(header, /if \(reduced \|\| paused \|\| held\) return;/);
    assert.match(header, /media\.addEventListener\("change", onChange\)/);
    for (const file of ["../components/bottom-nav.tsx", "../routes/checkout.tsx"]) {
      const source = read(file);
      assert.ok(!source.includes('behavior: "smooth"'), file);
      assert.match(source, /prefers-reduced-motion: reduce\)"\)\.matches \? "auto" : "smooth"/);
    }
  });
});

describe("print styles for order receipts", () => {
  const print = block(css, "@media print");

  test("hides site chrome and interactive controls", () => {
    for (const selector of ["header.sticky", "div:has(+ header.sticky)", "footer", ".mobile-bottom-nav", "[data-whatsapp-fab]", "[data-buy-bar]", "[data-checkout-bar]", "main button", "main form"]) {
      assert.ok(print.includes(selector), selector);
      assert.ok(selector !== "header", "bare header selector would hide content headings");
    }
    const printSelectors = print.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/(^|[\s,}{])header\s*[,{]/.test(printSelectors), "content headings use <header> and must stay visible");
    assert.match(print, /display: none !important/);
  });

  test("prints black text on white with wrapping receipt text", () => {
    assert.match(print, /background: #fff !important/);
    assert.match(print, /color: #000 !important/);
    assert.match(print, /white-space: pre-wrap !important/);
    assert.match(print, /overflow: visible !important/);
  });

  test("receipt actions and chrome already carry print:hidden", () => {
    assert.match(read("../components/site-header.tsx"), /print:hidden/);
    assert.match(read("../components/site-footer.tsx"), /print:hidden/);
    assert.match(read("../components/bottom-nav.tsx"), /print:hidden/);
    assert.match(read("../components/order-timeline-receipt.tsx"), /flex flex-wrap gap-2 print:hidden/);
  });
});
