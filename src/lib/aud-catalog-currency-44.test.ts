import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { formatAudGuide, formatMoney } from "./format";
import { productListingSeo, productPriceMetaSentence } from "./listing-seo";
import { checkoutMetaDescription, faqMetaDescription } from "./meta-descriptions";
import { isPurchasable, lowestPurchasableVariant, purchasableVariants } from "./product-availability";
import { productJsonLd, productPriceMeta, type ProductSeoProduct } from "./product-seo";
import { SITE_URL } from "./format";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type Variant = ProductSeoProduct["variants"][number];
const variant = (sku: string, price: number, currency = "NPR", status = "available"): Variant =>
  ({ sku, name: sku, status, price_minor: price, currency }) as Variant;

const product = (over: Partial<ProductSeoProduct> = {}): ProductSeoProduct => ({
  slug: "steam-gift-card-au",
  name: "Steam Gift Card AU",
  brand: "Valve",
  summary: "Steam wallet codes for Australian accounts.",
  image_url: null,
  status: "available",
  currency: "AUD",
  tags: [],
  category: { slug: "gift-cards", name: "Gift Cards" },
  variants: [variant("AU-20", 2000, "AUD")],
  ...over,
});

/** Mirrors the storefront rule: the AUD guide is shown only under a price that is not already in AUD. */
const guideFor = (minor: number, currency: string) => (currency === "AUD" ? null : formatAudGuide(minor));

describe("AUD-priced catalog items", () => {
  test("AUD variants are purchasable in their own currency, and unsupported currencies stay closed", () => {
    const aud = product();
    assert.equal(isPurchasable(aud), true);
    assert.equal(lowestPurchasableVariant(aud)?.sku, "AU-20");
    assert.equal(purchasableVariants(product({ currency: "USD", variants: [variant("U", 1000, "USD")] })).length, 0);
    // A variant whose currency differs from its product is not sold.
    assert.equal(purchasableVariants(product({ currency: "AUD", variants: [variant("N", 1000, "NPR")] })).length, 0);
    assert.equal(isPurchasable(product({ currency: "NPR", variants: [variant("P", 15500, "NPR")] })), true);
  });

  test("formatMoney shows A$ amounts for AUD and Rs amounts for NPR", () => {
    assert.equal(formatMoney(2000, "AUD"), "A$20.00");
    assert.equal(formatMoney(2550, "AUD"), "A$25.50");
    assert.equal(formatMoney(15500, "NPR"), "Rs 155");
    assert.equal(formatMoney(15500, undefined), "Rs 155");
  });

  test("the AUD guide is suppressed for AUD items and kept, rounded up to A$0.50, for NPR items", () => {
    assert.equal(guideFor(2000, "AUD"), null);
    assert.equal(formatAudGuide(15500), "≈ A$2.00");
    assert.equal(formatAudGuide(120 * 90), "≈ A$1.50");
    assert.match(guideFor(15500, "NPR") ?? "", /A\$2\.00$/);
  });

  test("JSON-LD and Open Graph price tags use AUD for AUD listings and NPR for NPR listings", () => {
    const aud = product();
    const offers = productJsonLd(aud, SITE_URL + "/products/steam-gift-card-au")["offers"] as { price: string; priceCurrency: string }[];
    assert.deepEqual(offers.map((o) => [o.price, o.priceCurrency]), [["20.00", "AUD"]]);
    assert.deepEqual(productPriceMeta(aud), [
      { property: "product:price:amount", content: "20.00" },
      { property: "product:price:currency", content: "AUD" },
    ]);
    const npr = product({ slug: "pubg-mobile-uc", currency: "NPR", variants: [variant("P", 15500, "NPR")] });
    const nprOffers = productJsonLd(npr, SITE_URL + "/products/pubg-mobile-uc")["offers"] as { priceCurrency: string }[];
    assert.deepEqual(nprOffers.map((o) => o.priceCurrency), ["NPR"]);
    assert.equal(productPriceMeta(npr)[1]?.content, "NPR");
  });
});

describe("currency-aware meta descriptions", () => {
  test("product descriptions name AUD for AUD listings and NPR with an approximate AUD conversion otherwise", () => {
    assert.equal(productPriceMetaSentence("AUD"), "Priced in AUD and paid by PayID. Delivered after payment is verified.");
    assert.equal(productPriceMetaSentence("NPR"), "Priced in NPR, with an approximate AUD conversion. Delivered after payment is verified.");
    const aud = productListingSeo({ slug: "steam-gift-card-au", name: "Steam Gift Card AU", currency: "AUD" });
    assert.match(aud.description, /Priced in AUD and paid by PayID\./);
    assert.doesNotMatch(aud.description, /NPR/);
    const explicit = productListingSeo({ slug: "x", name: "X" }, true, "AUD");
    assert.match(explicit.description, /Priced in AUD/);
    const npr = productListingSeo({ slug: "pubg-mobile-uc", name: "PUBG Mobile UC", currency: "NPR" });
    assert.match(npr.description, /Priced in NPR, with an approximate AUD conversion\./);
    const closed = productListingSeo({ slug: "steam-wallet-code", name: "Steam Wallet Code", currency: "AUD" }, false);
    assert.doesNotMatch(closed.description, /Priced in/);
  });

  test("FAQ and checkout descriptions mention PayID only when PayID is live", () => {
    assert.match(faqMetaDescription(true), /NPR payment by QR or bank transfer, AUD payment by PayID/);
    assert.equal(faqMetaDescription(false), "Answers from MTDGC, Matrix Digital Goods & Commerce, on delivery times, NPR payment, player IDs, gift card regions, refunds and account security.");
    assert.match(checkoutMetaDescription(true), /pay NPR by QR or bank transfer or AUD by PayID/);
    assert.equal(checkoutMetaDescription(false), "Place your MTDGC order, then pay by QR or bank transfer and upload your payment screenshot for verification.");
    for (const text of [faqMetaDescription(true), faqMetaDescription(false), checkoutMetaDescription(true), checkoutMetaDescription(false)]) {
      assert.ok(text.length <= 200, text);
      assert.doesNotMatch(text, /\u2014/);
    }
  });

  test("routes wire the currency-aware descriptions", () => {
    assert.match(read("routes/products.$slug.tsx"), /productListingSeo\(product, isPurchasable\(product\), product\.currency\)/);
    const faq = read("routes/faq.tsx");
    assert.equal((faq.match(/faqMetaDescription\(isPayIdEnabled\(\)\)/g) ?? []).length, 3);
    const checkout = read("routes/checkout.tsx");
    assert.equal((checkout.match(/checkoutMetaDescription\(isPayIdEnabled\(\)\)/g) ?? []).length, 3);
  });
});

describe("static guardrails for currency-aware prices", () => {
  test("product cards format with formatMoney and guard the AUD guide", () => {
    const card = read("components/product-card.tsx");
    assert.doesNotMatch(card, /formatNpr\(/);
    assert.match(card, /formatMoney\(deal \? deal\.variant\.price_minor : price, currency\)/);
    assert.match(card, /formatMoney\(deal\.was, currency\)/);
    assert.match(card, /formatMoney\(price, currency\)/);
    assert.match(card, /currency === "AUD"[^\n]*\? null : formatAudGuide/);
  });

  test("product pages format with formatMoney and guard the AUD guide", () => {
    const page = read("routes/products.$slug.tsx");
    assert.doesNotMatch(page, /formatNpr\(/);
    assert.match(page, /const priceCurrency = variant\?\.currency \?\? product\.currency;/);
    assert.match(page, /!priceAud \? formatAudGuide\(variant\.price_minor\) : null/);
    assert.match(page, /\(item\.currency \?\? product\.currency\) !== "AUD" && <span[^>]*>\{formatAudGuide\(item\.price_minor\)\}/);
    assert.match(page, /priceAud \? "Pay the AUD total by PayID/);
    assert.match(page, /enabledProviders\(priceAud \? "AUD" : "NPR"\)/);
  });

  test("admin catalog views format variant prices in their own currency", () => {
    const bulk = read("components/admin/product-bulk-list.tsx");
    assert.doesNotMatch(bulk, /formatNpr\(/);
    assert.match(bulk, /formatMoney\(lowest\.price_minor, lowest\.currency \?\? product\.currency\)/);
    const econ = read("components/admin/suppliers-economics-panel.tsx");
    assert.match(econ, /Sell: \{formatMoney\(variant\.price_minor, variant\.currency\)\}/);
    assert.match(econ, /variant\.currency === "AUD" \? null : formatAudGuide\(variant\.price_minor\)/);
  });
});
