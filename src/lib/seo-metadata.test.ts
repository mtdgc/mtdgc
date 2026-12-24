import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { BRAND_DESCRIPTION } from "./brand";
import { breadcrumbLd, canonicalLinks, faqLd, itemListLd, ldScript, pageLd, serializeJsonLd } from "./seo";
import { SITE_URL } from "./format";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const PUBLIC_ROUTES: Record<string, string> = {
  "/": "routes/index.tsx",
  "/catalog": "routes/catalog.tsx",
  "/products/$slug": "routes/products.$slug.tsx",
  "/about": "routes/about.tsx",
  "/faq": "routes/faq.tsx",
  "/how-it-works": "routes/how-it-works.tsx",
  "/policies": "routes/policies/index.tsx",
  "/policies/privacy": "routes/policies/privacy.tsx",
  "/policies/refunds": "routes/policies/refunds.tsx",
  "/policies/terms": "routes/policies/terms.tsx",
  "/support": "routes/support.tsx",
  "/track-order": "routes/track-order.tsx",
};

describe("JSON-LD serialization", () => {
  test("round-trips through JSON.parse", () => {
    const data = { "@type": "Product", name: "PUBG Mobile UC", offers: [{ price: "155.00", priceCurrency: "NPR" }] };
    assert.deepEqual(JSON.parse(serializeJsonLd(data)), data);
  });

  test("escapes characters that could close the script element, without changing the parsed data", () => {
    const data = { name: "</script><script>alert(1)</script>", note: "Tom & Jerry", sep: "a\u2028b\u2029c" };
    const out = serializeJsonLd(data);
    assert.equal(/[<>&]/.test(out), false);
    assert.equal(out.includes("\\u2028") && out.includes("\\u2029"), true);
    assert.equal(/[\u2028\u2029]/.test(out), false);
    assert.deepEqual(JSON.parse(out), data);
  });

  test("ldScript helpers emit schema.org context and parseable JSON", () => {
    const scripts = [
      ldScript({ "@type": "Thing" }),
      pageLd("WebPage", "Policies", "/policies", "Policies."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Catalog", path: "/catalog" }]),
      faqLd([{ q: "How do I pay?", a: "Pay the NPR total." }]),
      itemListLd("Catalog", "/catalog", "Catalog.", [{ name: "PUBG", path: "/products/pubg-mobile-uc" }]),
    ];
    for (const script of scripts) {
      assert.equal(script.type, "application/ld+json");
      const parsed = JSON.parse(script.children) as Record<string, unknown>;
      assert.equal(parsed["@context"], "https://schema.org");
    }
    const crumbs = JSON.parse(scripts[2]!.children) as { itemListElement: { item: string; position: number }[] };
    assert.deepEqual(crumbs.itemListElement.map((c) => c.item), [`${SITE_URL}/`, `${SITE_URL}/catalog`]);
  });

  test("route files never inline raw JSON.stringify into a JSON-LD script", () => {
    const files = readdirSync(join(SRC, "routes"), { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
    for (const file of files) {
      assert.equal(read(join("routes", file)).includes("children: JSON.stringify("), false, file);
    }
  });
});

describe("canonical URLs", () => {
  test("canonical links point at the absolute site URL and share it with the hreflang alternates", () => {
    const links = canonicalLinks(`${SITE_URL}/catalog`);
    assert.deepEqual(links[0], { rel: "canonical", href: `${SITE_URL}/catalog` });
    assert.equal(links.length, 4);
    for (const link of links) assert.equal(link.href, `${SITE_URL}/catalog`);
    assert.match(SITE_URL, /^https:\/\/[^/]+$/);
  });

  test("every audited public route declares a canonical link, a title and a description", () => {
    for (const [route, file] of Object.entries(PUBLIC_ROUTES)) {
      const source = read(file);
      assert.match(source, /links:\s*canonicalLinks\(/, route);
      assert.match(source, /\{ title[,:]/, route);
      assert.match(source, /name: "description"/, route);
    }
  });
});

describe("public route metadata stays accurate", () => {
  test("the about page has its own description and does not repeat the Organization JSON-LD", () => {
    const about = read("routes/about.tsx");
    assert.equal(/name: "description", content: BRAND_DESCRIPTION/.test(about), false);
    assert.notEqual(BRAND_DESCRIPTION, "");
    assert.equal(about.includes("ldScript(organizationJson())"), false);
    assert.match(about, /const ABOUT_DESCRIPTION =/);
  });

  test("breadcrumb Home items use the same trailing-slash URL as the other breadcrumbs", () => {
    for (const file of ["routes/products.$slug.tsx", "routes/categories.$slug.tsx"]) {
      assert.equal(/name: "Home", item: SITE_URL \}/.test(read(file)), false, file);
    }
  });

  test("head metadata carries no ratings, review counts, delivery times, addresses or payment wallets that are not enabled", () => {
    const banned = /aggregateRating|ratingValue|reviewCount|"address"|PostalAddress|within \d+ ?(minutes?|hours?|days?)|\b\d+ ?(minutes?|hours?) delivery|esewa|khalti|fonepay|\bABN\b|\bPAN\b/i;
    for (const file of Object.values(PUBLIC_ROUTES)) {
      const source = read(file);
      const head = source.slice(source.indexOf("head:"), source.indexOf("component:") > 0 ? source.indexOf("component:") : undefined);
      assert.equal(banned.test(head), false, file);
    }
  });

  test("product offers keep the variant currency, NPR or AUD", () => {
    const product = read("lib/product-seo.ts");
    assert.match(product, /priceCurrency: variant\.currency/);
    assert.match(product, /"product:price:currency", content: lowest\.currency === "AUD" \? "AUD" : "NPR"/);
  });
});
