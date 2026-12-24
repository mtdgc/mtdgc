import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { formatAudGuide } from "./format";
import { headerSearchQuery, validateCatalogSearch } from "./catalog-query";
import { isPurchasableVariant, selectProductVariant } from "./product-availability";
import { fixtureProduct } from "./catalog-fixture";
import {
  WISHLIST_TOGGLE_FAILED_MESSAGE,
  isDuplicateWishlistError,
  wishlistToggleLabel,
  wishlistToggleStatus,
  wishlistToggleText,
} from "./wishlist-toggle";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const productPage = read("../routes/products.$slug.tsx");
const catalog = read("../routes/catalog.tsx");
const category = read("../routes/categories.$slug.tsx");
const header = read("../components/site-header.tsx");
const wishlistButton = read("../components/wishlist-button.tsx");
const wishlistPage = read("../routes/_authenticated/wishlist.tsx");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) && name !== "routeTree.gen.ts") out.push(path);
  }
  return out;
}

describe("AUD amounts never carry the word guide after the amount", () => {
  test("formatAudGuide shows the rounded A$ amount alone", () => {
    assert.equal(formatAudGuide(15500), "≈ A$2.00");
    assert.equal(formatAudGuide(12500), "≈ A$1.50");
    assert.equal(formatAudGuide(145000), "≈ A$16.50");
    assert.equal(formatAudGuide(0), null);
  });

  test("no source file renders guide directly after an A$ amount", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      if (/A\$[^\n"]{0,40}?\}\s*guide\b/.test(text) || /A\$[0-9][0-9.,]*\s+guide\b/i.test(text)) offenders.push(file);
      if (/\baudGuide\}\s*guide\b/.test(text)) offenders.push(file);
    }
    assert.deepEqual(offenders, []);
    assert.doesNotMatch(read("./format.ts"), /toFixed\(2\)\} guide/);
  });
});

describe("product page variant selection", () => {
  const product = fixtureProduct("pubg-mobile-uc").product!;

  test("the fixture product lists unavailable and purchasable options", () => {
    assert.ok(product.variants.length >= 3);
    assert.ok(product.variants.some((v) => !isPurchasableVariant(product, v)));
  });

  test("opens on a purchasable option even when the default or cheapest option is unavailable", () => {
    const selected = selectProductVariant(product, undefined);
    assert.ok(selected);
    assert.equal(isPurchasableVariant(product, selected), true);
    assert.equal(selected.sku, "pubg-mobile-uc-1");
  });

  test("a requested unavailable option falls back to a purchasable one, a requested purchasable one is kept", () => {
    assert.equal(selectProductVariant(product, "pubg-mobile-uc-60")?.sku, "pubg-mobile-uc-1");
    assert.equal(selectProductVariant(product, "pubg-mobile-uc-660")?.sku, "pubg-mobile-uc-660");
    assert.equal(selectProductVariant(product, "does-not-exist")?.sku, "pubg-mobile-uc-1");
  });

  test("variant options are native radios in a fieldset, with unavailable options disabled", () => {
    assert.match(productPage, /<fieldset>/);
    assert.match(productPage, /<legend/);
    assert.match(productPage, /<input type="radio" name="variant" value=\{item\.sku\} checked=\{selected\} disabled=\{!itemOrderable\}/);
    assert.match(productPage, /has-\[:focus-visible\]:ring-2/);
    assert.match(productPage, /selected \? "border-primary bg-primary\/10"/);
  });

  test("price and AUD amount follow the selected variant and never show an AUD amount on AUD items", () => {
    assert.match(productPage, /!priceAud \? formatAudGuide\(variant\.price_minor\) : null/);
    assert.match(productPage, /\(item\.currency \?\? product\.currency\) !== "AUD" && <span/);
  });

  test("add to cart errors are announced and unorderable products show a disabled action", () => {
    assert.match(productPage, /\{error && <p role="alert"/);
    assert.match(productPage, /disabled aria-disabled="true">\{selectedAvailability\}<\/Button>/);
    assert.match(productPage, /aria-live="polite"/);
  });

  test("breadcrumbs and BreadcrumbList agree on Home, Catalog, category and product", () => {
    assert.match(productPage, /\{ label: "Catalog", to: "\/catalog" \}/);
    assert.match(productPage, /to: "\/categories\/\$slug", params: \{ slug: product\.category\.slug \}/);
    assert.ok(productPage.includes("/categories/${product.category.slug}"));
  });

  test("the wishlist button is shown on phones as well as desktop", () => {
    assert.match(productPage, /<div className="mt-5 flex items-center gap-3">\s*<WishlistButton productId=\{product\.id\} productName=\{product\.name\} \/>/);
    assert.doesNotMatch(productPage, /hidden items-center gap-3 md:flex">\s*<WishlistButton/);
  });
});

describe("header search", () => {
  test("trims, collapses whitespace, caps length and drops blank searches", () => {
    assert.equal(headerSearchQuery("   pubg   "), "pubg");
    assert.equal(headerSearchQuery("pubg    mobile"), "pubg mobile");
    assert.equal(headerSearchQuery("     "), undefined);
    assert.equal(headerSearchQuery(""), undefined);
    assert.equal(headerSearchQuery("x".repeat(300))?.length, 120);
    assert.equal(validateCatalogSearch({ q: "   " }).q, undefined);
  });

  test("submits through headerSearchQuery and offers a 44px clear button", () => {
    assert.match(header, /const q = headerSearchQuery\(query\);/);
    assert.match(header, /navigate\(\{ to: "\/catalog", search: \{ q \} \}\)/);
    assert.match(header, /type="button"\s*aria-label="Clear search text"/);
    assert.match(header, /size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-foreground/);
  });
});

describe("catalog and category zero-result states", () => {
  test("catalog zero results always offer a one-tap reset that clears search and filters", () => {
    assert.match(catalog, /onClick=\{clearAllAndFocus\}>\{query \|\| filterCount \? "Reset filters" : "Browse all products"\}</);
    assert.match(catalog, /title=\{query \? "No products match that search" : "No products match these filters"\}/);
    const clearAll = catalog.slice(catalog.indexOf("const clearAll = () =>"), catalog.indexOf("const focusAfterClear"));
    for (const setter of ['setQuery("")', 'setCategory("all")', 'setPlatform("all")', 'setRegion("all")', "setAvailability(DEFAULT_AVAILABILITY)", 'setPrice("all")']) {
      assert.ok(clearAll.includes(setter), setter);
    }
  });

  test("an empty category links to the full catalog", () => {
    assert.match(category, /No listings in this category[\s\S]{0,400}<Link to="\/catalog">Browse the catalog<\/Link>/);
  });
});

describe("wishlist", () => {
  test("toggle labels name the product and the action", () => {
    assert.equal(wishlistToggleLabel("PUBG Mobile UC", false), "Add PUBG Mobile UC to wishlist");
    assert.equal(wishlistToggleLabel("PUBG Mobile UC", true), "Remove PUBG Mobile UC from wishlist");
    assert.equal(wishlistToggleLabel("  ", true), "Remove from wishlist");
    assert.equal(wishlistToggleLabel(undefined, false), "Add to wishlist");
    assert.equal(wishlistToggleText(true), "Saved to wishlist");
    assert.equal(wishlistToggleStatus("PUBG Mobile UC", true), "PUBG Mobile UC saved to your wishlist.");
    assert.equal(wishlistToggleStatus(null, false), "This product removed from your wishlist.");
  });

  test("a duplicate insert counts as saved and failures have safe copy", () => {
    assert.equal(isDuplicateWishlistError({ code: "23505" }), true);
    assert.equal(isDuplicateWishlistError({ code: "42501" }), false);
    assert.equal(isDuplicateWishlistError(null), false);
    assert.equal(WISHLIST_TOGGLE_FAILED_MESSAGE, "Your wishlist could not be updated. Please try again.");
  });

  test("the button exposes aria-pressed, a polite status, bounded requests and always clears busy", () => {
    assert.match(wishlistButton, /aria-pressed=\{saved\} aria-label=\{wishlistToggleLabel\(productName, saved\)\}/);
    assert.match(wishlistButton, /aria-live="polite"/);
    assert.equal((wishlistButton.match(/withDbTimeout\(/g) ?? []).length, 2);
    assert.match(wishlistButton, /finally \{\s*toggleGuard\.current\.end\(\);\s*setBusy\(false\);/);
    assert.match(wishlistButton, /className="min-h-11"/);
    assert.match(wishlistButton, /search=\{\{ redirect: typeof window !== "undefined" \? window\.location\.pathname : "\/" \}\}/);
  });

  test("the wishlist page keeps remove feedback, focus recovery and an empty-state catalog link", () => {
    assert.match(wishlistPage, /data-wishlist-remove-status/);
    assert.match(wishlistPage, /wishlistFocusAfterRemove/);
    assert.match(wishlistPage, /<Link to="\/catalog">Browse the catalog<\/Link>/);
    assert.match(wishlistPage, /finally \{\s*removeGuard\.current\.end\(\);\s*setRemoving\(null\);/);
  });
});
