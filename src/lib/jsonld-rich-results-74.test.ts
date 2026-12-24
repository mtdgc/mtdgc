import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { SITE_URL } from "./format";
import { itemListLd, serializeJsonLd } from "./seo";
import { productJsonLd, type ProductSeoProduct } from "./product-seo";
import { publishedReviews, reviewStructuredData } from "./reviews";
import { AUD_PAYMENT_NOTE_COMING_SOON, audPaymentNote } from "./customer-copy";
import { fixtureProduct } from "./catalog-fixture";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type Variant = ProductSeoProduct["variants"][number];
const variant = (sku: string, price: number, status = "available", sort = 0, currency = "NPR"): Variant =>
  ({ sku, name: sku, status, price_minor: price, currency, sort_order: sort }) as Variant;

const product = (over: Partial<ProductSeoProduct> = {}): ProductSeoProduct => ({
  slug: "pubg-mobile-uc",
  name: "PUBG Mobile UC",
  brand: "Krafton",
  summary: "UC packs for PUBG Mobile.",
  image_url: "/images/pubg.jpg",
  status: "available",
  currency: "NPR",
  tags: [],
  category: { slug: "game-top-ups", name: "Game Top-Ups" },
  variants: [variant("PUBG-60", 15500)],
  ...over,
});
const URL_PUBG = SITE_URL + "/products/pubg-mobile-uc";

type Json = Record<string, unknown>;

describe("sprint 74: serializeJsonLd escapes inline script breakouts", () => {
  test("<, >, &, <!-- and line/paragraph separators are escaped and the JSON round-trips", () => {
    const payload = {
      "@context": "https://schema.org",
      "@type": "Product",
      name: "</script><script>alert(1)</script>",
      description: "<!-- <img src=x onerror=alert(1)> & more \u2028 \u2029",
    };
    const out = serializeJsonLd(payload);
    assert.ok(!out.includes("<"));
    assert.ok(!out.includes(">"));
    assert.ok(!out.includes("&"));
    assert.ok(!out.toLowerCase().includes('<' + '/script'));
    assert.ok(!out.includes("\u2028") && !out.includes("\u2029"));
    assert.ok(out.includes("\\u003c!--"));
    assert.deepEqual(JSON.parse(out), payload);
  });

  test("hostile product, offer and review text stays inside the script element", () => {
    const attack = "</script><!--\u2028";
    const p = product({ name: attack, summary: attack, variants: [variant(attack, 15500)] });
    const out = serializeJsonLd(productJsonLd(p, URL_PUBG, [{ body: attack, rating: 5, created_at: "2026-12-01T00:00:00Z" }] as never));
    assert.ok(!out.includes("<") && !out.includes("\u2028"));
    assert.equal((JSON.parse(out) as Json)["name"], attack);
  });

  test("every ld+json emitter in src serializes through serializeJsonLd or a shared ld helper", () => {
    const helpers = /^(serializeJsonLd\(|breadcrumbLd\(|pageLd\(|faqLd\(|itemListLd\(|organizationLd\(|websiteLd\()/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSyncSafe(dir)) {
        if (entry.dir) walk(entry.path);
        else if (/[.](ts|tsx)$/.test(entry.path) && !/[.]test[.]tsx?$/.test(entry.path)) {
          const text = readFileSync(entry.path, "utf8");
          for (const m of text.matchAll(/type: "application\/ld\+json",\s*children: ([^,\n]+)/g)) {
            if (!helpers.test(m[1]!)) offenders.push(entry.path + ": " + m[1]);
          }
        }
      }
    };
    walk(SRC);
    assert.deepEqual(offenders, []);
  });
});

function readdirSyncSafe(dir: string): { path: string; dir: boolean }[] {
  return readdirSync(dir).map((name) => {
    const path = join(dir, name);
    return { path, dir: statSync(path).isDirectory() };
  });
}

describe("sprint 74: Product JSON-LD carries no invalid review markup", () => {
  const reviews = [
    { id: "1", rating: 5, body: "Fast top-up", created_at: "2026-11-01T00:00:00.000Z", is_verified_purchase: true },
    { id: "2", rating: 3, body: "Code arrived", created_at: "2026-11-02T00:00:00.000Z", is_verified_purchase: false },
  ];

  test("approved reviews add neither Review (no stored author) nor AggregateRating (average not shown)", () => {
    for (const p of [product(), product({ status: "coming_soon" })]) {
      const ld = productJsonLd(p, URL_PUBG, reviews as never);
      const text = serializeJsonLd(ld);
      assert.equal("review" in ld, false);
      assert.equal("aggregateRating" in ld, false);
      assert.doesNotMatch(text, /"@type":"(Review|AggregateRating)"/);
    }
  });

  test("review helpers still report whether approved reviews exist, without markup", () => {
    assert.equal(reviewStructuredData([]), null);
    assert.equal(reviewStructuredData(undefined), null);
    assert.deepEqual(reviewStructuredData(reviews as never), { published: true });
    assert.equal(publishedReviews([...reviews, { ...reviews[0]!, body: "  " }, { ...reviews[0]!, rating: 0 }] as never).length, 2);
  });

  test("the visible reviews component still lists approved reviews", () => {
    const src = read("components/approved-reviews.tsx");
    assert.match(src, /Customer reviews/);
    assert.match(src, /review\.body/);
  });
});

describe("sprint 74: Product sku names an orderable option", () => {
  test("the fixture product whose first option is out of stock uses the first orderable option sku", () => {
    const pubg = fixtureProduct("pubg-mobile-uc").product as unknown as ProductSeoProduct;
    assert.equal(pubg.variants[0]?.status, "out_of_stock");
    const ld = productJsonLd(pubg, URL_PUBG);
    const offers = ld["offers"] as { sku: string }[];
    assert.ok(offers.length > 0);
    assert.equal(ld["sku"], offers[0]!.sku);
    assert.notEqual(ld["sku"], pubg.variants[0]!.sku);
  });

  test("coming soon, unavailable and zero-price leading options are skipped", () => {
    const ld = productJsonLd(product({
      variants: [
        variant("SOON", 0, "coming_soon", 0),
        variant("GONE", 9000, "out_of_stock", 1),
        variant("FREE", 0, "available", 2),
        variant("LIVE-B", 20000, "low_stock", 4),
        variant("LIVE-A", 15000, "available", 3),
      ],
    }), URL_PUBG);
    assert.equal(ld["sku"], "LIVE-A");
  });

  test("a listing with no orderable option falls back to its first variant sku, then the slug", () => {
    const closed = product({ status: "coming_soon", variants: [variant("STEAM-1", 0, "coming_soon")] });
    assert.equal(productJsonLd(closed, SITE_URL + "/products/steam-wallet-code")["sku"], "STEAM-1");
    assert.equal(productJsonLd(product({ variants: [] }), URL_PUBG)["sku"], "pubg-mobile-uc");
  });

  test("the fixture coming-soon Steam listing still has no offers", () => {
    const steam = fixtureProduct("steam-wallet-code").product as unknown as ProductSeoProduct;
    assert.equal("offers" in productJsonLd(steam, SITE_URL + "/products/steam-wallet-code"), false);
  });
});

describe("sprint 74: merchant return policy covers both served markets", () => {
  test("applicableCountry lists Nepal and Australia", () => {
    for (const p of [product(), product({ status: "coming_soon" }), product({ currency: "AUD", variants: [variant("AUD-1", 2500, "available", 0, "AUD")] })]) {
      const policy = productJsonLd(p, URL_PUBG)["hasMerchantReturnPolicy"] as Json;
      assert.deepEqual(policy["applicableCountry"], ["NP", "AU"]);
      assert.equal(policy["merchantReturnLink"], SITE_URL + "/policies/refunds");
    }
  });
});

describe("sprint 74: empty item lists are omitted", () => {
  test("itemListLd leaves out mainEntity when there are no items", () => {
    const ld = JSON.parse(itemListLd("MTDGC Catalog", "/catalog", "Catalog", []).children) as Json;
    assert.equal(ld["@type"], "CollectionPage");
    assert.equal("mainEntity" in ld, false);
    assert.equal(ld["url"], SITE_URL + "/catalog");
  });

  test("itemListLd still lists items with sequential positions and absolute URLs", () => {
    const ld = JSON.parse(itemListLd("MTDGC Catalog", "/catalog", "Catalog", [
      { name: "PUBG Mobile UC", path: "/products/pubg-mobile-uc" },
      { name: "Free Fire Diamonds", path: "/products/free-fire-diamonds" },
    ]).children) as Json;
    const list = ld["mainEntity"] as { numberOfItems: number; itemListElement: { position: number; url: string }[] };
    assert.equal(list.numberOfItems, 2);
    assert.deepEqual(list.itemListElement.map((i) => i.position), [1, 2]);
    assert.deepEqual(list.itemListElement.map((i) => i.url), [SITE_URL + "/products/pubg-mobile-uc", SITE_URL + "/products/free-fire-diamonds"]);
  });

  test("the home page emits its featured ItemList only when there are featured products", () => {
    const src = read("routes/index.tsx");
    assert.match(src, /\.\.\.\(featured\.length\s*\?/);
    assert.doesNotMatch(src, /itemListElement: orderableOnly\(/);
  });
});

describe("sprint 74: PayID-off AUD note calls the A$ figure an approximate conversion", () => {
  test("the coming-soon note no longer calls the A$ figure a guide", () => {
    assert.equal(audPaymentNote(false), AUD_PAYMENT_NOTE_COMING_SOON);
    assert.doesNotMatch(AUD_PAYMENT_NOTE_COMING_SOON, /guide/i);
    assert.match(AUD_PAYMENT_NOTE_COMING_SOON, /The A\$ figure is an approximate conversion; you pay the NPR total\./);
    assert.match(AUD_PAYMENT_NOTE_COMING_SOON, /PayID is coming soon/);
  });
});

describe("sprint 74: offers stay accurate", () => {
  test("orderable offers use the variant currency, two-decimal prices and stock-aware availability", () => {
    const ld = productJsonLd(product({ variants: [variant("A", 15500), variant("B", 75050, "low_stock", 1), variant("C", 9000, "out_of_stock", 2)] }), URL_PUBG);
    const offers = ld["offers"] as Json[];
    assert.deepEqual(offers.map((o) => [o["priceCurrency"], o["price"], o["availability"], o["url"]]), [
      ["NPR", "155.00", "https://schema.org/InStock", URL_PUBG],
      ["NPR", "750.50", "https://schema.org/LimitedAvailability", URL_PUBG],
    ]);
    const aud = productJsonLd(product({ currency: "AUD", variants: [variant("AUD-1", 2500, "available", 0, "AUD")] }), URL_PUBG);
    assert.equal((aud["offers"] as Json[])[0]!["priceCurrency"], "AUD");
    assert.equal((aud["offers"] as Json[])[0]!["price"], "25.00");
  });
});
