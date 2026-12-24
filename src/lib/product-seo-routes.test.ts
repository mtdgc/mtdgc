import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { LANDINGS } from "./landings";
import { productJsonLd, productListedInSitemap, productPriceMeta, type ProductSeoProduct } from "./product-seo";
import { SITE_URL } from "./format";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type Variant = ProductSeoProduct["variants"][number];
const variant = (sku: string, price: number, status = "available", currency = "NPR"): Variant =>
  ({ sku, name: sku, status, price_minor: price, currency }) as Variant;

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
  variants: [variant("PUBG-60", 15500), variant("PUBG-325", 75000, "low_stock")],
  ...over,
});

const URL_PUBG = `${SITE_URL}/products/pubg-mobile-uc`;
type Offer = { "@type": string; sku: string; price: string; priceCurrency: string; availability: string };

describe("Product JSON-LD for orderable products", () => {
  test("PUBG Mobile UC lists one NPR Offer per orderable variant, with stock state from the variant", () => {
    const ld = productJsonLd(product(), URL_PUBG);
    assert.equal(ld["@type"], "Product");
    assert.equal(ld["name"], "PUBG Mobile UC");
    const offers = ld["offers"] as Offer[];
    assert.deepEqual(offers.map((o) => [o.sku, o.price, o.priceCurrency, o.availability]), [
      ["PUBG-60", "155.00", "NPR", "https://schema.org/InStock"],
      ["PUBG-325", "750.00", "NPR", "https://schema.org/LimitedAvailability"],
    ]);
    for (const offer of offers) assert.equal(offer["@type"], "Offer");
  });

  test("only variants the storefront can sell appear as offers", () => {
    const ld = productJsonLd(product({
      variants: [variant("A", 10000), variant("B", 20000, "coming_soon"), variant("C", 30000, "out_of_stock"), variant("D", 0), variant("E", 40000, "available", "AUD")],
    }), URL_PUBG);
    assert.deepEqual((ld["offers"] as Offer[]).map((o) => o.sku), ["A"]);
  });

  test("price meta carries the lowest orderable NPR price", () => {
    assert.deepEqual(productPriceMeta(product()), [
      { property: "product:price:amount", content: "155.00" },
      { property: "product:price:currency", content: "NPR" },
    ]);
    assert.deepEqual(productPriceMeta(product({ variants: [variant("X", 9000, "out_of_stock"), variant("Y", 12000)] })), [
      { property: "product:price:amount", content: "120.00" },
      { property: "product:price:currency", content: "NPR" },
    ]);
  });

  test("approved reviews add no Review or AggregateRating markup to orderable products", () => {
    const ld = productJsonLd(product(), URL_PUBG, [{ body: "Worked as described.", rating: 5, created_at: "2026-12-01T00:00:00Z" }] as never);
    assert.equal("aggregateRating" in ld, false);
    assert.equal("review" in ld, false);
    assert.ok("offers" in ld);
  });
});

describe("Product JSON-LD for products that cannot be ordered", () => {
  const cases: [string, Partial<ProductSeoProduct>][] = [
    ["coming soon", { slug: "steam-wallet-code", status: "coming_soon", variants: [variant("STEAM-10", 180000, "coming_soon")] }],
    ["coming soon variants on an open product", { variants: [variant("A", 10000, "coming_soon"), variant("B", 20000, "coming_soon")] }],
    ["sample slug", { slug: "sample-adobe-creative-cloud" }],
    ["sample tag", { tags: ["Sample"] }],
    ["temporarily unavailable", { slug: "netflix-subscription", status: "temporarily_unavailable" }],
    ["out of stock", { status: "out_of_stock" }],
    ["archived", { status: "archived" }],
    ["every variant out of stock", { variants: [variant("A", 10000, "out_of_stock"), variant("B", 20000, "temporarily_unavailable")] }],
    ["no variants", { variants: [] }],
    ["zero prices", { variants: [variant("A", 0)] }],
    ["unsupported currency product", { currency: "USD", variants: [variant("A", 10000, "available", "USD")] }],
  ];

  for (const [label, over] of cases) {
    test(`${label}: no offers, no price, no stock claim`, () => {
      const p = product(over);
      const ld = productJsonLd(p, `${SITE_URL}/products/${p.slug}`);
      const text = JSON.stringify(ld);
      assert.equal("offers" in ld, false, label);
      assert.equal(/Offer|InStock|LimitedAvailability|PreOrder|"price"/.test(text), false, label);
      assert.deepEqual(productPriceMeta(p), [], label);
      assert.equal(ld["@type"], "Product");
      assert.equal(ld["name"], p.name);
    });
  }
});

describe("product page and sitemap use the shared helpers", () => {
  test("the product route builds JSON-LD and price meta through product-seo", () => {
    const route = read("routes/products.$slug.tsx");
    assert.match(route, /serializeJsonLd\(productJsonLd\(product, url, loaded.reviews\)\)/);
    assert.match(route, /\.\.\.productPriceMeta\(product\)/);
    assert.equal(route.includes('"@type": "Offer"'), false);
    assert.equal(route.includes("product:price:amount"), false);
  });

  test("sitemap product URLs follow the storefront orderability rules", () => {
    assert.equal(productListedInSitemap(product()), true);
    for (const over of [
      { status: "coming_soon" },
      { slug: "sample-canva-pro" },
      { tags: ["sample"] },
      { status: "temporarily_unavailable" },
      { variants: [variant("A", 10000, "out_of_stock")] },
      { variants: [] },
    ] as Partial<ProductSeoProduct>[]) {
      assert.equal(productListedInSitemap(product(over)), false, JSON.stringify(over));
    }
    assert.match(read("routes/sitemap[.]xml.ts"), /productListedInSitemap\(/);
  });
});

const PUBLIC_ROUTE_FILES: Record<string, string> = {
  "/": "routes/index.tsx",
  "/catalog": "routes/catalog.tsx",
  "/products": "routes/products.index.tsx",
  "/categories": "routes/categories.index.tsx",
  "/deals": "routes/deals.tsx",
  "/about": "routes/about.tsx",
  "/faq": "routes/faq.tsx",
  "/how-it-works": "routes/how-it-works.tsx",
  "/support": "routes/support.tsx",
  "/track-order": "routes/track-order.tsx",
  "/policies": "routes/policies/index.tsx",
  "/policies/terms": "routes/policies/terms.tsx",
  "/policies/privacy": "routes/policies/privacy.tsx",
  "/policies/refunds": "routes/policies/refunds.tsx",
  "/policies/delivery": "routes/policies/delivery.tsx",
};

const BRAND: Record<string, string> = { BRAND_NAME: "MTDGC", BRAND_FULL_NAME: "Matrix Digital Goods & Commerce" };
const literal = (expr: string) =>
  expr.startsWith("`") ? expr.slice(1, -1).replace(/\$\{(\w+)\}/g, (_, key: string) => BRAND[key] ?? key) : expr.slice(1, -1);

function headOf(source: string) {
  const start = source.search(/head:/);
  const end = source.indexOf("component:", start);
  return source.slice(start, end > 0 ? end : undefined);
}

function metaContent(head: string, key: "title" | "description" | "og:title" | "og:description" | "twitter:title" | "twitter:description" | "og:url" | "og:type") {
  let at = -1;
  let rest = "";
  if (key === "title") {
    const shorthand = head.search(/\{ title \}/);
    if (shorthand >= 0) rest = "title";
    else {
      at = head.indexOf("{ title:");
      if (at < 0) return null;
      rest = head.slice(at + "{ title:".length);
    }
  } else {
    const anchor = key === "description" ? 'name: "description",' : `"${key}",`;
    at = head.indexOf(anchor);
    if (at < 0) return null;
    rest = head.slice(at + anchor.length);
  }
  if (key !== "title") {
    const c = rest.search(/content:/);
    if (c < 0) return null;
    rest = rest.slice(c + "content:".length);
  }
  rest = rest.trimStart();
  const ident = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)/);
  if (ident) {
    const def = head.slice(Math.max(0, head.search(new RegExp("(?:const|let) " + ident[1] + " =")))).split(/\n\s*\n/)[0];
    const q = (def ?? "").slice((def ?? "").indexOf("=") + 1).trim();
    return q.startsWith('"') ? literal(q.slice(0, q.indexOf('"', 1) + 1)) : ident[1]!;
  }
  const quote = rest[0];
  if (quote !== '"' && quote !== String.fromCharCode(96)) return null;
  const close = rest.indexOf(quote, 1);
  return close < 0 ? null : literal(rest.slice(0, close + 1));
}

describe("public route titles and descriptions", () => {
  const heads = Object.fromEntries(Object.entries(PUBLIC_ROUTE_FILES).map(([route, file]) => [route, read(file) + headOf(read(file))]));

  test("/track-order title ends with | MTDGC", () => {
    assert.equal(metaContent(heads["/track-order"]!, "title"), "Track your MTDGC order | MTDGC");
  });

  test("every static public route has a title that names MTDGC, a description, canonical, og:url and og:type", () => {
    for (const [route, head] of Object.entries(heads)) {
      const title = metaContent(head, "title");
      assert.ok(title && /MTDGC/.test(title), `${route} title: ${title}`);
      assert.ok(metaContent(head, "description"), `${route} description`);
      assert.match(head, /links:\s*canonicalLinks\(/, route);
      assert.ok(metaContent(head, "og:url"), `${route} og:url`);
      assert.match(head, /og:type/, route);
    }
  });

  test("static public route titles and descriptions are unique", () => {
    const titles = Object.entries(heads).map(([route, head]) => [route, metaContent(head, "title")] as const);
    const descriptions = Object.entries(heads).map(([route, head]) => [route, metaContent(head, "description")] as const);
    assert.equal(new Set(titles.map(([, t]) => t)).size, titles.length, JSON.stringify(titles));
    assert.equal(new Set(descriptions.map(([, d]) => d)).size, descriptions.length, JSON.stringify(descriptions));
  });

  test("guide titles end with | MTDGC and are unique", () => {
    const titles = LANDINGS.map((landing) => landing.title);
    for (const title of titles) assert.ok(title.endsWith("| MTDGC"), title);
    assert.equal(new Set(titles).size, titles.length);
    assert.equal(new Set(LANDINGS.map((landing) => landing.description)).size, LANDINGS.length);
  });

  test("social titles and descriptions match the page title and description", () => {
    for (const [route, head] of Object.entries(heads)) {
      const title = metaContent(head, "title");
      const description = metaContent(head, "description");
      for (const key of ["og:title", "twitter:title"] as const) {
        const value = metaContent(head, key);
        if (value !== null) assert.equal(value, title, `${route} ${key}`);
      }
      for (const key of ["og:description", "twitter:description"] as const) {
        const value = metaContent(head, key);
        if (value !== null) assert.equal(value, description, `${route} ${key}`);
      }
    }
  });

  test("public head metadata has no em dashes and no invented claims", () => {
    const banned = /\u2014|\b\d+ ?(minutes?|hours?) delivery|within \d+ ?(minutes?|hours?|days?)|\bABN\b|\bPAN\b|esewa|khalti|fonepay/i;
    for (const [route, head] of Object.entries(heads)) assert.equal(banned.test(head), false, route);
  });
});

describe("sitemap and robots guardrails", () => {
  const sitemap = read("routes/sitemap[.]xml.ts");
  const robots = readFileSync(join(SRC, "..", "public", "robots.txt"), "utf8");
  const staticPaths = [...sitemap.slice(sitemap.indexOf("const STATIC_PAGES"), sitemap.indexOf("];", sitemap.indexOf("const STATIC_PAGES"))).matchAll(/\["(\/[^"]*)", "[0-9.]+"\]/g)].map((m) => m[1]!);

  test("no private, auth, cart, checkout, order, wishlist or admin path is listed", () => {
    const all = staticPaths.join("\n") + "\n" + sitemap.slice(sitemap.indexOf("async function buildSitemap"));
    for (const path of ["/admin", "/account", "/auth", "/checkout", "/cart", "/order/", "/orders", "/wishlist", "/api"]) {
      assert.equal(staticPaths.some((p) => p === path.replace(/\/$/, "") || p.startsWith(path)), false, path);
    }
    assert.equal(/\/(admin|account|auth|checkout|cart|orders?|wishlist)\b/.test(all.replace(/sitemap\[\.\]xml/g, "")), false);
  });

  test("every static route file that is public and indexable is in the sitemap or is a dynamic or redirect route", () => {
    const files = readdirSync(join(SRC, "routes")).filter((f) => f.endsWith(".tsx"));
    const missing: string[] = [];
    for (const file of files) {
      const source = read(join("routes", file));
      if (/redirect\(/.test(source) || /noindex/.test(source) || file === "__root.tsx") continue;
      const base = file.replace(/\.tsx$/, "").replace(/\.index$/, "");
      if (base.includes("$")) continue;
      const path = base === "index" ? "/" : `/${base.replace(/\./g, "/")}`;
      if (!staticPaths.includes(path) && path !== "/deals") missing.push(path);
    }
    assert.deepEqual(missing, []);
  });

  test("robots.txt disallows the private areas and points at the sitemap", () => {
    for (const path of ["/admin", "/account", "/auth", "/checkout", "/cart", "/order", "/orders", "/wishlist"]) {
      assert.match(robots, new RegExp(`^Disallow: ${path}$`, "m"), path);
    }
    assert.match(robots, /^Sitemap: https:\/\/mtdgc\.com\/sitemap\.xml$/m);
    for (const path of staticPaths) {
      assert.equal([...robots.matchAll(/^Disallow: (\S+)$/gm)].some((m) => path.startsWith(m[1]!)), false, path);
    }
  });
});
