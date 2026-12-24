import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { z } from "zod";

import { compareCatalogProducts, matchesCatalogPriceBand } from "./catalog-search";
import { NPR_PER_AUD_GUIDE } from "./format";
import {
  LISTING_CURRENCIES, alignedVariantCurrency, isListingCurrency, normalizeListingCurrency, parseVariantDraft,
} from "./product-admin-form";
import {
  lowestPurchasableNprEquivalent, lowestPurchasableVariant, priceMinorInNprEquivalent,
} from "./product-availability";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type V = { name: string; sku: string; status: string; price_minor: number; currency: string; sort_order?: number };
type P = {
  name: string; brand: string; summary: string; region: string; category: { name: string } | null; tags: string[];
  currency: string; variants: V[]; slug: string; status: string; featured_rank: number | null; created_at: string;
};

const item = (slug: string, currency: string, price: number, featured: number | null = null): P => ({
  name: slug, brand: "Brand", summary: "", region: "Global", category: null, tags: [], currency,
  variants: [{ name: "Default", sku: slug.toUpperCase(), status: "available", price_minor: price, currency }],
  slug, status: "available", featured_rank: featured, created_at: "2026-12-01T00:00:00Z",
});

const rs155 = item("npr-155", "NPR", 15500);
const aud20 = item("aud-20", "AUD", 2000);
const rs2500 = item("npr-2500", "NPR", 250000);
const order = (list: P[], sort: string) => [...list].sort((a, b) => compareCatalogProducts(a, b, sort, "", lowestPurchasableNprEquivalent)).map((p) => p.slug);

describe("mixed NPR and AUD catalog price sorting", () => {
  test("A$20.00 is about Rs 1,800 in NPR-equivalent paisa", () => {
    assert.equal(NPR_PER_AUD_GUIDE, 90);
    assert.equal(priceMinorInNprEquivalent(2000, "AUD"), 180000);
    assert.equal(priceMinorInNprEquivalent(15500, "NPR"), 15500);
    assert.equal(priceMinorInNprEquivalent(15500, null), 15500);
    assert.equal(priceMinorInNprEquivalent(15500), 15500);
  });

  test("price low-high puts Rs 155, then A$20.00, then Rs 2,500", () => {
    assert.deepEqual(order([rs2500, aud20, rs155], "price-asc"), ["npr-155", "aud-20", "npr-2500"]);
    assert.deepEqual(order([aud20, rs155, rs2500], "price-asc"), ["npr-155", "aud-20", "npr-2500"]);
  });

  test("price high-low puts Rs 2,500, then A$20.00, then Rs 155", () => {
    assert.deepEqual(order([rs155, aud20, rs2500], "price-desc"), ["npr-2500", "aud-20", "npr-155"]);
  });

  test("raw minor units would have put A$20.00 (2000) before Rs 155 (15500), which is the bug", () => {
    const raw = (p: P) => lowestPurchasableVariant(p)?.price_minor ?? null;
    const wrong = [rs155, aud20].sort((a, b) => compareCatalogProducts(a, b, "price-asc", "", raw)).map((p) => p.slug);
    assert.deepEqual(wrong, ["aud-20", "npr-155"]);
  });

  test("listings without a purchasable price still sort last in both directions", () => {
    const soon = { ...item("soon", "AUD", 500), status: "coming_soon" };
    assert.equal(lowestPurchasableNprEquivalent(soon), null);
    assert.deepEqual(order([soon, rs2500, aud20, rs155], "price-asc"), ["npr-155", "aud-20", "npr-2500", "soon"]);
    assert.deepEqual(order([soon, rs155, rs2500, aud20], "price-desc"), ["npr-2500", "aud-20", "npr-155", "soon"]);
  });

  test("the lowest price helper keeps the winning option's own currency and minor units for display", () => {
    const lowest = lowestPurchasableVariant(aud20);
    assert.equal(lowest?.currency, "AUD");
    assert.equal(lowest?.price_minor, 2000);
    const multi = { ...aud20, variants: [
      { name: "Big", sku: "B", status: "available", price_minor: 5000, currency: "AUD" },
      { name: "Small", sku: "S", status: "available", price_minor: 1000, currency: "AUD" },
      { name: "Mismatch", sku: "M", status: "available", price_minor: 100, currency: "NPR" },
    ] };
    assert.equal(lowestPurchasableVariant(multi)?.sku, "S");
    assert.equal(lowestPurchasableVariant(multi)?.currency, "AUD");
    assert.equal(lowestPurchasableNprEquivalent(multi), 90000);
    assert.equal(lowestPurchasableVariant(rs155)?.currency, "NPR");
  });

  test("/catalog sorts and filters with the NPR-equivalent helper", () => {
    const route = read("routes/catalog.tsx");
    assert.match(route, /compareCatalogProducts\(a, b, sort, query, lowestPurchasableNprEquivalent\)/);
    assert.match(route, /matchesCatalogPriceBand\(lowestPurchasableNprEquivalent\(product\), price\)/);
  });
});

describe("NPR price bands across NPR and AUD listings", () => {
  const band = (p: P, price: string) => matchesCatalogPriceBand(lowestPurchasableNprEquivalent(p), price);

  test("A$20.00 does not match Under Rs 1,000 and does match Rs 1,000 to 3,000", () => {
    assert.equal(band(aud20, "under-1000"), false);
    assert.equal(band(aud20, "1000-3000"), true);
    assert.equal(band(aud20, "over-3000"), false);
    assert.equal(band(aud20, "all"), true);
  });

  test("NPR listings keep their existing bands and AUD listings follow their NPR value", () => {
    assert.equal(band(rs155, "under-1000"), true);
    assert.equal(band(rs2500, "1000-3000"), true);
    assert.equal(band(rs2500, "over-3000"), false);
    assert.equal(band(item("npr-3500", "NPR", 350000), "over-3000"), true);
    // A$5.00 is about Rs 450; A$40.00 is about Rs 3,600.
    assert.equal(band(item("aud-5", "AUD", 500), "under-1000"), true);
    assert.equal(band(item("aud-40", "AUD", 4000), "over-3000"), true);
    assert.equal(band(item("aud-40", "AUD", 4000), "1000-3000"), false);
    // Band edges: Rs 1,000 and Rs 3,000 belong to the middle band.
    assert.equal(matchesCatalogPriceBand(100000, "1000-3000"), true);
    assert.equal(matchesCatalogPriceBand(300000, "1000-3000"), true);
    assert.equal(matchesCatalogPriceBand(99999, "under-1000"), true);
  });

  test("listings with no purchasable price match only All prices", () => {
    assert.equal(matchesCatalogPriceBand(null, "all"), true);
    assert.equal(matchesCatalogPriceBand(null, "under-1000"), false);
    assert.equal(matchesCatalogPriceBand(null, "over-3000"), false);
  });
});

describe("admin listing currency validation", () => {
  const listingCurrency = z.enum(LISTING_CURRENCIES, { message: "Choose NPR or AUD as the listing currency." });

  test("accepts NPR and AUD, defaults to NPR, rejects USD and EUR", () => {
    assert.deepEqual([...LISTING_CURRENCIES], ["NPR", "AUD"]);
    assert.equal(normalizeListingCurrency("NPR"), "NPR");
    assert.equal(normalizeListingCurrency("AUD"), "AUD");
    assert.equal(normalizeListingCurrency(" aud "), "AUD");
    assert.equal(normalizeListingCurrency(undefined), "NPR");
    assert.equal(normalizeListingCurrency(null), "NPR");
    assert.equal(normalizeListingCurrency(""), "NPR");
    for (const bad of ["USD", "EUR", "gbp", 5, {}]) assert.equal(normalizeListingCurrency(bad), null, String(bad));
    assert.equal(isListingCurrency("aud"), false);
    assert.equal(listingCurrency.safeParse("NPR").success, true);
    assert.equal(listingCurrency.safeParse("AUD").success, true);
    assert.equal(listingCurrency.safeParse("EUR").success, false);
    assert.equal(listingCurrency.safeParse("USD").success, false);
  });

  test("options inherit the product currency and mismatched pairs are rejected", () => {
    assert.equal(alignedVariantCurrency("AUD"), "AUD");
    assert.equal(alignedVariantCurrency("AUD", undefined), "AUD");
    assert.equal(alignedVariantCurrency("AUD", "AUD"), "AUD");
    assert.equal(alignedVariantCurrency("NPR"), "NPR");
    assert.equal(alignedVariantCurrency(null), "NPR");
    assert.equal(alignedVariantCurrency("AUD", "NPR"), null);
    assert.equal(alignedVariantCurrency("NPR", "AUD"), null);
    assert.equal(alignedVariantCurrency("AUD", "USD"), null);
    assert.equal(alignedVariantCurrency("USD", "USD"), null);
  });

  test("option price errors name the product currency", () => {
    const draft = { sku: "", name: "20 AUD", price: "", stock: "", sort_order: "0" };
    const npr = parseVariantDraft(draft, "steam");
    assert.equal(npr.ok, false);
    if (!npr.ok) assert.equal(npr.error, "Add a price in NPR for 20 AUD.");
    const aud = parseVariantDraft(draft, "steam", "AUD");
    assert.equal(aud.ok, false);
    if (!aud.ok) assert.equal(aud.error, "Add a price in AUD for 20 AUD.");
    const ok = parseVariantDraft({ ...draft, price: "20.00" }, "steam", "AUD");
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.value.price_minor, 2000);
  });

  test("server mutations accept NPR or AUD and keep product and option currencies aligned", () => {
    const admin = read("lib/admin.functions.ts");
    assert.match(admin, /const listingCurrency = z\.enum\(LISTING_CURRENCIES/);
    assert.match(admin, /currency: listingCurrency\.optional\(\)/);
    assert.match(admin, /const nextCurrency = currency \?\? \(id \? undefined : "NPR"\)/);
    assert.match(admin, /from\("product_variants"\)\.update\(\{ currency: nextCurrency \}\)\.eq\("product_id", saved\.id as string\)/);
    assert.equal((admin.match(/insert\(\{ \.\.\.row, currency: "NPR" \}\)/g) ?? []).length, 0);
    assert.equal((admin.match(/currency: "NPR" \}\)/g) ?? []).length, 2);
    assert.match(admin, /const currency = alignedVariantCurrency\(productCurrency, requestedCurrency\)/);
    assert.match(admin, /insert\(\{ \.\.\.row, currency \}\)/);
    // CSV import stays NPR-only and skips AUD-priced products instead of rewriting them.
    assert.match(admin, /if \(existingCurrency !== undefined && existingCurrency !== "NPR"\)/);
    const csv = read("lib/catalog-csv.ts");
    assert.match(csv, /\["price_npr", "Price \(NPR\)"\]/);
    assert.doesNotMatch(csv, /"currency"/);
  });

  test("admin editor offers a Listing currency choice and labels option prices with it", () => {
    const form = read("components/admin/product-form.tsx");
    assert.match(form, /aria-label="Listing currency"/);
    assert.match(form, /currency: filled\.currency/);
    assert.match(form, /currency=\{savedCurrency\}/);
    const editor = read("components/admin/variants-editor.tsx");
    assert.match(editor, /listingCurrencySymbol\(currency\)/);
    assert.doesNotMatch(editor, /Price \(NPR\)/);
  });
});
