import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { formatAudGuide, nprMinorToAudGuide, NPR_PER_AUD_GUIDE, roundUpAudHalfDollar } from "./format";
import { decimalTextToMinorUnits, roundMoney2 } from "./money";
import { lowestPurchasableNprEquivalent, priceMinorInNprEquivalent } from "./product-availability";
import {
  MAX_CART_FIELD_KEY_LENGTH,
  MAX_CART_FIELD_VALUE_LENGTH,
  MAX_CART_LINES,
  MAX_CART_NAME_LENGTH,
  MAX_CART_PRICE_MINOR,
  MAX_CART_SKU_LENGTH,
  MAX_ORDER_LINES,
  MAX_QTY,
  parseStoredCart,
  type CartLine,
} from "./cart-storage";
import { addCartLine, calculateCartTotals, setCartLineQuantity } from "./cart";
import { MAX_ORDER_LINE_FIELDS } from "./order-input-validation";
import { cartCurrencyBreakdown } from "./mixed-cart";
import { catalogQueryParam, headerSearchQuery, resolveCatalogFacet, validateCatalogSearch } from "./catalog-query";
import { compareCatalogProducts, matchesCatalogPriceBand, searchScore } from "./catalog-search";

const line = {
  sku: "PUBG-60",
  productSlug: "pubg-mobile-uc",
  productName: "PUBG Mobile UC",
  variantName: "60 UC",
  priceMinor: 15500,
  image: null,
  quantity: 1,
};

function product(name: string, price: number, currency = "NPR", extra: Record<string, unknown> = {}) {
  return {
    name,
    brand: "",
    summary: "",
    region: "Nepal",
    platform: "Mobile",
    category: { name: "Game top-ups" },
    tags: [] as string[],
    currency,
    variants: [{ name: "Standard", sku: name.toUpperCase().replace(/\W+/g, "-"), status: "available", price_minor: price, currency }],
    slug: name.toLowerCase().replace(/\W+/g, "-"),
    status: "available",
    featured_rank: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

describe("Sprint 64: AUD ceiling rounding and money precision", () => {
  test("rounds up to the closest higher A$0.50 or whole dollar", () => {
    assert.equal(roundUpAudHalfDollar(1.2), 1.5);
    assert.equal(roundUpAudHalfDollar(2.03), 2.5);
    assert.equal(roundUpAudHalfDollar(9.99), 10);
  });

  test("amounts already on a half-dollar step never jump an extra A$0.50", () => {
    for (const step of [0.5, 1, 1.5, 2, 2.5, 3, 10, 99.5, 100]) {
      assert.equal(roundUpAudHalfDollar(step), step, String(step));
      assert.equal(roundUpAudHalfDollar(step + 1e-12), step, "noise above " + step);
    }
    // Exact half-dollar NPR amounts: 45 paisa-blocks of 100.
    for (let halves = 1; halves <= 2000; halves += 1) {
      const paisa = halves * NPR_PER_AUD_GUIDE * 50;
      assert.equal(nprMinorToAudGuide(paisa), halves / 2, String(paisa));
      assert.equal(nprMinorToAudGuide(paisa + 1), (halves + 1) / 2, String(paisa + 1));
    }
  });

  test("integer paisa conversion matches exact ceiling arithmetic across a wide range", () => {
    for (let paisa = 1; paisa <= 2_000_000; paisa += 7) {
      const expected = Math.ceil(paisa / (NPR_PER_AUD_GUIDE * 50)) / 2;
      assert.equal(nprMinorToAudGuide(paisa), expected, String(paisa));
    }
    assert.equal(formatAudGuide(15500), "\u2248 A$2.00");
    assert.equal(formatAudGuide(4500), "\u2248 A$0.50");
    assert.equal(formatAudGuide(9000), "\u2248 A$1.00");
  });

  test("non-finite, zero and negative AUD inputs never produce a misleading amount", () => {
    assert.ok(Number.isNaN(roundUpAudHalfDollar(NaN)));
    assert.equal(roundUpAudHalfDollar(Infinity), Infinity);
    assert.equal(formatAudGuide(NaN), null);
    assert.equal(formatAudGuide(Infinity), null);
    assert.equal(formatAudGuide(0), null);
    assert.equal(formatAudGuide(-500), null);
    assert.ok(Number.isNaN(nprMinorToAudGuide(NaN)));
  });

  test("zero rounds to +0, not -0", () => {
    assert.ok(Object.is(roundUpAudHalfDollar(0), 0));
    assert.ok(Object.is(roundUpAudHalfDollar(-0), 0));
    assert.ok(Object.is(roundUpAudHalfDollar(1e-12), 0));
  });

  test("decimal text to minor units rounds half up exactly as typed", () => {
    assert.equal(decimalTextToMinorUnits("1.005"), 101);
    assert.equal(decimalTextToMinorUnits("8.165"), 817);
    assert.equal(decimalTextToMinorUnits("0.1"), 10);
    assert.equal(decimalTextToMinorUnits("19.99"), 1999);
    for (const bad of ["", "abc", "-1", "1e3", "1,000", "Infinity", "NaN", "9".repeat(30)]) {
      assert.equal(decimalTextToMinorUnits(bad), null, bad);
    }
    assert.equal(roundMoney2(2.675), 2.68);
  });

  test("AUD listings sort and band by their NPR-equivalent value", () => {
    assert.equal(priceMinorInNprEquivalent(2000, "AUD"), 180000);
    assert.equal(priceMinorInNprEquivalent(15500, "NPR"), 15500);
    const aud = product("AUD card", 2000, "AUD");
    const npr = product("NPR pack", 15500, "NPR");
    assert.equal(lowestPurchasableNprEquivalent(aud as never), 180000);
    assert.ok(compareCatalogProducts(npr as never, aud as never, "price-asc", "", lowestPurchasableNprEquivalent as never) < 0);
    assert.ok(compareCatalogProducts(npr as never, aud as never, "price-desc", "", lowestPurchasableNprEquivalent as never) > 0);
    assert.equal(matchesCatalogPriceBand(lowestPurchasableNprEquivalent(aud as never), "1000-3000"), true);
    assert.equal(matchesCatalogPriceBand(lowestPurchasableNprEquivalent(aud as never), "under-1000"), false);
  });
});

describe("Sprint 64: cart quantity, line and storage tampering bounds", () => {
  test("stored quantities 0, -1, 1.5, NaN, Infinity and strings are dropped; huge quantities clamp to MAX_QTY", () => {
    for (const quantity of [0, -1, 1.5, "3", null, true]) {
      assert.deepEqual(parseStoredCart(JSON.stringify([{ ...line, quantity }])), [], String(quantity));
    }
    assert.deepEqual(parseStoredCart('[{"sku":"PUBG-60","productSlug":"pubg-mobile-uc","productName":"P","variantName":"V","priceMinor":15500,"quantity":1e999}]'), []);
    assert.equal(parseStoredCart(JSON.stringify([{ ...line, quantity: 999999 }]))[0]!.quantity, MAX_QTY);
  });

  test("UI quantity updates reject non-finite values and clamp to MAX_QTY", () => {
    const cart = parseStoredCart(JSON.stringify([{ ...line, quantity: 2 }]));
    for (const q of [NaN, Infinity, -Infinity, 0, -1]) assert.deepEqual(setCartLineQuantity(cart, "PUBG-60", q), []);
    assert.equal(setCartLineQuantity(cart, "PUBG-60", 1.5)[0]!.quantity, 1);
    assert.equal(setCartLineQuantity(cart, "PUBG-60", 999999)[0]!.quantity, MAX_QTY);
    assert.deepEqual(addCartLine([], line, NaN), []);
    assert.deepEqual(addCartLine([], line, 0.5), []);
    assert.equal(addCartLine([], line, 999999)[0]!.quantity, MAX_QTY);
    let many = addCartLine([], line, 8);
    many = addCartLine(many, line, 8);
    assert.equal(many[0]!.quantity, MAX_QTY);
  });

  test("missing or non-string identifiers and negative, NaN, fractional or huge prices are dropped", () => {
    for (const bad of [
      { ...line, sku: 5 },
      { ...line, sku: "   " },
      { ...line, productSlug: null },
      { ...line, productName: ["x"] },
      { ...line, variantName: 7 },
      { ...line, priceMinor: -5 },
      { ...line, priceMinor: 10.5 },
      { ...line, priceMinor: "15500" },
      { ...line, priceMinor: MAX_CART_PRICE_MINOR + 1 },
      { ...line, priceMinor: 1e20 },
    ]) {
      assert.deepEqual(parseStoredCart(JSON.stringify([bad])), [], JSON.stringify(bad).slice(0, 80));
    }
    assert.deepEqual(parseStoredCart('[{"sku":"A","productSlug":"p","productName":"P","variantName":"V","priceMinor":null,"quantity":1}]'), []);
    assert.equal(parseStoredCart(JSON.stringify([{ ...line, priceMinor: MAX_CART_PRICE_MINOR }])).length, 1);
  });

  test("SKUs are trimmed like checkout trims them, and SKUs or names beyond checkout limits are dropped", () => {
    assert.equal(parseStoredCart(JSON.stringify([{ ...line, sku: "  PUBG-60 " }]))[0]!.sku, "PUBG-60");
    // Trimmed duplicates merge into one line.
    const merged = parseStoredCart(JSON.stringify([{ ...line, sku: " PUBG-60", quantity: 2 }, { ...line, quantity: 3 }]));
    assert.equal(merged.length, 1);
    assert.equal(merged[0]!.quantity, 5);
    assert.deepEqual(parseStoredCart(JSON.stringify([{ ...line, sku: "s".repeat(MAX_CART_SKU_LENGTH + 1) }])), []);
    assert.equal(parseStoredCart(JSON.stringify([{ ...line, sku: "s".repeat(MAX_CART_SKU_LENGTH) }])).length, 1);
    assert.deepEqual(parseStoredCart(JSON.stringify([{ ...line, productName: "n".repeat(MAX_CART_NAME_LENGTH + 1) }])), []);
    assert.deepEqual(parseStoredCart(JSON.stringify([{ ...line, variantName: "v".repeat(MAX_CART_NAME_LENGTH + 1) }])), []);
  });

  test("huge fields maps are bounded to what checkout accepts", () => {
    const huge = Object.fromEntries(Array.from({ length: 500 }, (_, i) => ["Field " + i, "v"]));
    const [restored] = parseStoredCart(JSON.stringify([{ ...line, fields: huge }]));
    assert.equal(Object.keys(restored!.fields!).length, MAX_ORDER_LINE_FIELDS);
    const [long] = parseStoredCart(JSON.stringify([{
      ...line,
      fields: {
        "Player ID": "123",
        "Too long value": "x".repeat(MAX_CART_FIELD_VALUE_LENGTH + 1),
        ["k".repeat(MAX_CART_FIELD_KEY_LENGTH + 1)]: "y",
        "Zone ID": "z".repeat(MAX_CART_FIELD_VALUE_LENGTH),
      },
    }]));
    assert.deepEqual(long!.fields, { "Player ID": "123", "Zone ID": "z".repeat(MAX_CART_FIELD_VALUE_LENGTH) });
    const [proto] = parseStoredCart('[{"sku":"A","productSlug":"p","productName":"P","variantName":"V","priceMinor":100,"quantity":1,"fields":{"__proto__":"x","Player ID":"1"}}]');
    assert.deepEqual(Object.keys(proto!.fields!), ["Player ID"]);
    assert.equal(Object.getPrototypeOf(proto!.fields!), Object.prototype);
  });

  test("restored and added carts never exceed the 20 distinct lines checkout accepts", () => {
    assert.equal(MAX_ORDER_LINES, 20);
    assert.equal(MAX_CART_LINES, 20);
    const orders = readFileSync(new URL("./orders.functions.ts", import.meta.url), "utf8");
    assert.match(orders, /lines: z\.array\(lineSchema\)\.min\(1\)\.max\(20\)/);
    const many = Array.from({ length: 35 }, (_, i) => ({ ...line, sku: "SKU-" + i }));
    assert.equal(parseStoredCart(JSON.stringify(many)).length, MAX_ORDER_LINES);
    let cart: CartLine[] = [];
    for (let i = 0; i < 25; i += 1) cart = addCartLine(cart, { ...line, sku: "ADD-" + i });
    assert.equal(cart.length, MAX_ORDER_LINES);
    // Existing lines can still change quantity when the cart is full.
    cart = addCartLine(cart, { ...line, sku: "ADD-0" }, 2);
    assert.equal(cart.find((item) => item.sku === "ADD-0")!.quantity, 3);
  });

  test("cart subtotal equals the server order total (sum of unit price times quantity) with no rounding", () => {
    const restored = parseStoredCart(JSON.stringify([
      { ...line, quantity: 3 },
      { ...line, sku: "AUD-20", productSlug: "aud-card", priceMinor: 1999, quantity: MAX_QTY, currency: "AUD" },
      { ...line, sku: "ODD", priceMinor: 1, quantity: 7 },
    ]));
    const serverTotal = restored.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
    const totals = calculateCartTotals(restored);
    assert.equal(totals.subtotalMinor, serverTotal);
    assert.equal(totals.count, 3 + MAX_QTY + 7);
    assert.ok(Number.isSafeInteger(totals.subtotalMinor));
    const breakdown = cartCurrencyBreakdown(restored);
    assert.equal(breakdown.find((g) => g.currency === "NPR")!.subtotalMinor, 15500 * 3 + 7);
    assert.equal(breakdown.find((g) => g.currency === "AUD")!.subtotalMinor, 1999 * MAX_QTY);
  });

  test("damaged in-memory lines cannot make the subtotal NaN, negative or unsafe", () => {
    const totals = calculateCartTotals([
      { ...line, priceMinor: Number.MAX_SAFE_INTEGER, quantity: 10 },
      { ...line, sku: "B", priceMinor: NaN },
      { ...line, sku: "C", quantity: Infinity },
      { ...line, sku: "D", priceMinor: 100, quantity: 2 },
    ] as CartLine[]);
    assert.deepEqual(totals, { count: 2, subtotalMinor: 200 });
  });
});

describe("Sprint 64: catalog search, filter, sort and query-param edge cases", () => {
  const freeFire = product("Free Fire Diamonds", 12500, "NPR", { brand: "Garena" });

  test("regex metacharacters are matched literally and never throw", () => {
    for (const q of ["[", "(", ")", "*", "+", "?", "\\", ".*", "[a-z]+", "(free", "free)", "^$", "{2}", "|"]) {
      assert.doesNotThrow(() => searchScore(freeFire as never, q), q);
    }
    assert.ok(searchScore(freeFire as never, "free (fire)") > 0);
    assert.ok(searchScore(freeFire as never, "free*fire") > 0);
    assert.equal(searchScore(freeFire as never, "free [fire]") > 0, true);
  });

  test("a search made only of punctuation matches nothing instead of listing every product", () => {
    for (const q of ["[", "(", "*", "+", "?", "\\", "[(*+?\\", "...", "?!"]) {
      assert.equal(searchScore(freeFire as never, q), 0, q);
    }
    assert.equal(searchScore(freeFire as never, ""), 1);
    assert.equal(searchScore(freeFire as never, "   "), 1);
  });

  test("full-width letters and digits match the same listings as plain text", () => {
    assert.ok(searchScore(freeFire as never, "\uFF46\uFF52\uFF45\uFF45") > 0);
    assert.ok(searchScore(freeFire as never, "\uFF26\uFF32\uFF25\uFF25 fire") > 0);
    const diamonds = product("100 Diamonds", 5000);
    assert.ok(searchScore(diamonds as never, "\uFF11\uFF10\uFF10") > 0);
  });

  test("extra whitespace in the URL query is collapsed and long queries are capped at 120 characters", () => {
    assert.equal(catalogQueryParam("  free   \t fire  "), "free fire");
    assert.equal(catalogQueryParam("  free   \t fire  "), headerSearchQuery("  free   \t fire  "));
    assert.equal(catalogQueryParam(" \u00a0 free \u00a0 fire "), "free fire");
    assert.equal(catalogQueryParam("x".repeat(5000))!.length, 120);
    assert.equal(catalogQueryParam("   "), undefined);
    assert.ok(searchScore(freeFire as never, "FREE    FIRE") > 0);
  });

  test("unknown sort, availability and price values are dropped; unknown categories and facets resolve to all", () => {
    const parsed = validateCatalogSearch({ sort: "PRICE", availability: "maybe", price: "cheap", category: "Not A Slug!", platform: "Sega", region: "Mars" });
    assert.equal(parsed.sort, undefined);
    assert.equal(parsed.availability, undefined);
    assert.equal(parsed.price, undefined);
    assert.equal(parsed.category, undefined);
    assert.equal(validateCatalogSearch({ sort: ["price-desc", "x"] }).sort, "price-desc");
    assert.equal(validateCatalogSearch({ sort: "PRICE-ASC" }).sort, "price-asc");
    assert.equal(resolveCatalogFacet("Sega", ["Mobile", "PC"]), "all");
    assert.equal(resolveCatalogFacet(undefined, ["Mobile"]), "all");
    assert.equal(resolveCatalogFacet("all", ["Mobile"]), "all");
    assert.equal(resolveCatalogFacet(" pc ", ["Mobile", "PC"]), "PC");
    assert.equal(resolveCatalogFacet("Mobile", []), "all");
    const route = readFileSync(new URL("../routes/catalog.tsx", import.meta.url), "utf8");
    assert.match(route, /resolveCatalogFacet\(search\.platform, platformOptions\)/);
    assert.match(route, /resolveCatalogFacet\(search\.region, regionOptions\)/);
  });

  test("mixed NPR and AUD price sorting orders by value in both directions, unpriced listings last", () => {
    const items = [
      product("Cheap NPR", 15500, "NPR"),
      product("AUD twenty", 2000, "AUD"),
      product("Mid NPR", 50000, "NPR"),
      product("AUD five", 500, "AUD"),
      product("Soon", 0, "NPR", { status: "coming_soon" }),
    ];
    const asc = [...items].sort((a, b) => compareCatalogProducts(a as never, b as never, "price-asc", "", lowestPurchasableNprEquivalent as never)).map((p) => p.name);
    assert.deepEqual(asc, ["Cheap NPR", "AUD five", "Mid NPR", "AUD twenty", "Soon"]);
    const desc = [...items].sort((a, b) => compareCatalogProducts(a as never, b as never, "price-desc", "", lowestPurchasableNprEquivalent as never)).map((p) => p.name);
    assert.deepEqual(desc, ["AUD twenty", "Mid NPR", "AUD five", "Cheap NPR", "Soon"]);
  });

  test("price bands use inclusive NPR boundaries on the NPR-equivalent value", () => {
    assert.equal(matchesCatalogPriceBand(99999, "under-1000"), true);
    assert.equal(matchesCatalogPriceBand(100000, "under-1000"), false);
    assert.equal(matchesCatalogPriceBand(100000, "1000-3000"), true);
    assert.equal(matchesCatalogPriceBand(300000, "1000-3000"), true);
    assert.equal(matchesCatalogPriceBand(300001, "over-3000"), true);
    assert.equal(matchesCatalogPriceBand(null, "over-3000"), false);
    assert.equal(matchesCatalogPriceBand(null, "all"), true);
  });
});
