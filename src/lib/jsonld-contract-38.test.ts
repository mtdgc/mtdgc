import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { SITE_URL } from "./format";
import { breadcrumbLd, faqLd, itemListLd, ldScript, organizationLd, pageLd, serializeJsonLd, websiteLd } from "./seo";
import { productJsonLd, productJsonLdImage, type ProductSeoProduct } from "./product-seo";
import { fixtureCatalog, fixtureCategory, fixtureProduct } from "./catalog-fixture";
import { LANDINGS, landingPath } from "./landings";
import { orderableItemList, orderableOnly } from "./storefront-lists";
import { organizationJson } from "./brand";

const SRC = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

type Json = Record<string, unknown>;

/** Parses serialized JSON-LD the way a browser does: the text must be valid JSON and contain no raw "<". */
function parseScript(children: string): Json {
  assert.ok(!children.includes("<"), "raw < in JSON-LD script text");
  assert.ok(!/<\/script/i.test(children), "script close in JSON-LD");
  const parsed = JSON.parse(children) as Json;
  assert.equal(parsed["@context"], "https://schema.org");
  return parsed;
}

const URL_KEYS = new Set(["url", "item", "logo", "image", "target", "merchantReturnLink", "sameAs", "contentUrl"]);

function walk(node: unknown, path: string, problems: string[], key = ""): void {
  if (node === null) return;
  if (typeof node === "number") {
    if (!Number.isFinite(node)) problems.push(`${path}: non-finite number`);
    return;
  }
  if (typeof node === "string") {
    if (/\b(undefined|NaN)\b/.test(node)) problems.push(`${path}: literal ${node}`);
    if (URL_KEYS.has(key) || key === "@id") {
      const probe = node.replace(/\{search_term_string\}/g, "x");
      if (!/^https:\/\//.test(probe)) problems.push(`${path}: not absolute https: ${node}`);
      else if (/^https:\/\/www\.mtdgc\.com/i.test(probe)) problems.push(`${path}: www host: ${node}`);
      else if (/^https:\/\/mtdgc\.com/i.test(probe) && !probe.startsWith("https://mtdgc.com/") && probe !== "https://mtdgc.com") problems.push(`${path}: ${node}`);
      else {
        try {
          new URL(probe);
        } catch {
          problems.push(`${path}: unparsable URL ${node}`);
        }
      }
    }
    if (/^http:\/\//i.test(node)) problems.push(`${path}: insecure http URL ${node}`);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => walk(item, `${path}[${i}]`, problems, key));
    return;
  }
  if (typeof node === "object") {
    const obj = node as Json;
    if ("@type" in obj && (typeof obj["@type"] !== "string" || !(obj["@type"] as string).trim())) problems.push(`${path}: invalid @type`);
    if (path !== "$" && "@context" in obj) problems.push(`${path}: nested @context`);
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) problems.push(`${path}.${k}: undefined`);
      walk(v, `${path}.${k}`, problems, k);
    }
  }
}

function assertContract(label: string, children: string, options: { allowReviews?: boolean } = {}): Json {
  const parsed = parseScript(children);
  const problems: string[] = [];
  if (typeof parsed["@type"] !== "string" || !(parsed["@type"] as string).trim()) problems.push("missing @type");
  walk(parsed, "$", problems);
  const text = JSON.stringify(parsed);
  if (!options.allowReviews && /"(AggregateRating|Review)"/.test(text)) problems.push("unexpected review or rating markup");
  assert.deepEqual(problems, [], `${label}: ${problems.join("; ")}`);
  return parsed;
}

const catalog = fixtureCatalog();

function seoProduct(slug: string): ProductSeoProduct {
  const product = fixtureProduct(slug).product;
  assert.ok(product, `fixture product ${slug}`);
  return product as unknown as ProductSeoProduct;
}

describe("JSON-LD emitters use safe serialization", () => {
  test("every application/ld+json script in src is built with serializeJsonLd or an ld helper", () => {
    const offenders: string[] = [];
    let emitters = 0;
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      const rel = relative(SRC, file);
      const inline = [...text.matchAll(/type: "application\/ld\+json",\s*children: ([^,\n]+)/g)];
      emitters += inline.length;
      for (const m of inline) if (!m[1]!.startsWith("serializeJsonLd(")) offenders.push(`${rel}: ${m[1]}`);
      if (/application\/ld\+json/.test(text) && rel !== "lib/seo.ts") {
        const count = (text.match(/application\/ld\+json/g) ?? []).length;
        if (count !== inline.length) offenders.push(`${rel}: ld+json emitted outside a head scripts entry`);
      }
      if (/dangerouslySetInnerHTML[^\n]*ld\+json|ld\+json[^\n]*dangerouslySetInnerHTML/.test(text)) offenders.push(`${rel}: raw HTML JSON-LD`);
    }
    assert.deepEqual(offenders, []);
    assert.ok(emitters >= 6, `expected inline emitters, found ${emitters}`);
  });

  test("serializeJsonLd escapes <, >, & and line separators and round-trips", () => {
    const payload = { "@context": "https://schema.org", "@type": "Thing", name: "</script><script>alert(1)</script> & \u2028 \u2029" };
    const out = serializeJsonLd(payload);
    assert.ok(!out.includes("<"));
    assert.ok(!out.includes(">"));
    assert.ok(!out.includes("&"));
    assert.ok(!out.includes("\u2028") && !out.includes("\u2029"));
    assert.ok(out.includes("\\u003c/script"));
    assert.deepEqual(JSON.parse(out), payload);
  });

  test("serializeJsonLd drops undefined properties instead of emitting them", () => {
    assert.equal(serializeJsonLd({ a: undefined, b: 1 }), '{"b":1}');
  });
});

describe("shared JSON-LD builders meet the schema contract", () => {
  test("sitewide Organization and WebSite", () => {
    assertContract("organization", organizationLd().children);
    assertContract("website", websiteLd().children);
  });

  test("breadcrumbs, pages, item lists and FAQs", () => {
    assertContract("breadcrumb", breadcrumbLd([{ name: "Home", path: "/" }, { name: "FAQ", path: "/faq" }]).children);
    assertContract("page", pageLd("AboutPage", "About MTDGC", "/about", "About", { mainEntity: organizationJson() }).children);
    assertContract("itemList", itemListLd("Catalog", "/catalog", "Catalog", orderableItemList(catalog.products)).children);
    assertContract("faq", faqLd([{ q: "How do I pay?", a: "On the order page." }]).children);
  });

  test("hostile catalog text cannot break out of the script element", () => {
    const attack = "</script><img src=x onerror=alert(1)>";
    const blocks = [
      breadcrumbLd([{ name: attack, path: "/" }]).children,
      faqLd([{ q: attack, a: attack }]).children,
      itemListLd(attack, "/catalog", attack, [{ name: attack, path: "/products/x" }]).children,
    ];
    for (const block of blocks) {
      assert.ok(!block.includes("<"));
      assert.equal(JSON.stringify(JSON.parse(block)).includes(attack), true);
    }
  });
});

describe("product JSON-LD", () => {
  test("every fixture product has valid Product markup with absolute https URLs", () => {
    for (const product of catalog.products) {
      const ld = assertContract(`product ${product.slug}`, serializeJsonLd(productJsonLd(product as unknown as ProductSeoProduct, `${SITE_URL}/products/${product.slug}`)));
      assert.equal(ld["@type"], "Product");
      assert.equal(ld["url"], `${SITE_URL}/products/${product.slug}`);
    }
  });

  test("products that cannot be ordered keep no offers", () => {
    const closed = catalog.products.filter((p) => orderableOnly([p]).length === 0);
    assert.ok(closed.length > 0, "fixture has a non-orderable product");
    for (const product of closed) {
      const ld = productJsonLd(product as unknown as ProductSeoProduct, `${SITE_URL}/products/${product.slug}`);
      assert.equal("offers" in ld, false, product.slug);
    }
  });

  test("no reviews means no AggregateRating or Review", () => {
    const p = seoProduct("pubg-mobile-uc");
    for (const reviews of [undefined, null, []]) {
      const ld = productJsonLd(p, `${SITE_URL}/products/pubg-mobile-uc`, reviews as never);
      assert.equal("aggregateRating" in ld, false);
      assert.equal("review" in ld, false);
    }
  });

  test("approved reviews are still published as ratings", () => {
    const p = seoProduct("pubg-mobile-uc");
    const ld = assertContract(
      "product with reviews",
      serializeJsonLd(productJsonLd(p, `${SITE_URL}/products/pubg-mobile-uc`, [{ body: "Worked as described.", rating: 5, created_at: "2026-12-01T00:00:00Z" }] as never)),
      { allowReviews: true },
    );
    assert.ok("aggregateRating" in ld);
  });

  test("product images are absolute https URLs", () => {
    assert.equal(productJsonLdImage(null), undefined);
    assert.equal(productJsonLdImage("/images/products/a.webp"), "https://mtdgc.com/images/products/a.webp");
    assert.equal(productJsonLdImage("images/products/a.webp"), "https://mtdgc.com/images/products/a.webp");
    assert.equal(productJsonLdImage("//cdn.example.com/a.png"), "https://cdn.example.com/a.png");
    assert.equal(productJsonLdImage("http://cdn.example.com/a.png"), "https://cdn.example.com/a.png");
    assert.equal(productJsonLdImage("https://www.mtdgc.com/a.png"), "https://mtdgc.com/a.png");
    assert.equal(productJsonLdImage("javascript:alert(1)"), undefined);
    const ld = productJsonLd({ ...seoProduct("pubg-mobile-uc"), image_url: "http://www.mtdgc.com/x.jpg" }, `${SITE_URL}/products/pubg-mobile-uc`);
    assert.equal(ld["image"], "https://mtdgc.com/x.jpg");
  });

  test("hostile product names cannot break out of the script element", () => {
    const p = { ...seoProduct("pubg-mobile-uc"), name: "</script><script>alert(1)</script>" };
    const out = serializeJsonLd(productJsonLd(p, `${SITE_URL}/products/pubg-mobile-uc`));
    assert.ok(!out.includes("<"));
    assert.equal((JSON.parse(out) as Json)["name"], p.name);
  });
});

describe("route-level JSON-LD blocks mirror the contract", () => {
  test("home ItemList and FAQ", () => {
    const featured = orderableOnly(catalog.products);
    assertContract("home list", serializeJsonLd({
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "Featured products from MTDGC",
      itemListElement: featured.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.name, url: `${SITE_URL}/products/${p.slug}` })),
    }));
  });

  test("category breadcrumbs and CollectionPage", () => {
    const { category, products: categoryProducts } = fixtureCategory("game-top-ups");
    assert.ok(category);
    const url = `${SITE_URL}/categories/game-top-ups`;
    assertContract("category breadcrumb", serializeJsonLd({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Catalog", item: `${SITE_URL}/catalog` },
        { "@type": "ListItem", position: 3, name: category.name, item: url },
      ],
    }));
    const items = orderableItemList(categoryProducts);
    assertContract("category page", serializeJsonLd({
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: category.name,
      description: category.description,
      url,
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: items.length,
        itemListElement: items.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.name, url: `${SITE_URL}${p.path}` })),
      },
    }));
  });

  test("product breadcrumbs", () => {
    const p = seoProduct("pubg-mobile-uc");
    assertContract("product breadcrumb", serializeJsonLd({
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Catalog", item: `${SITE_URL}/catalog` },
        ...(p.category ? [{ "@type": "ListItem", position: 3, name: p.category.name, item: `${SITE_URL}/categories/${p.category.slug}` }] : []),
        { "@type": "ListItem", position: p.category ? 4 : 3, name: p.name, item: `${SITE_URL}/products/${p.slug}` },
      ],
    }));
  });

  test("every guide page, FAQ and breadcrumb", () => {
    assert.ok(LANDINGS.some((l) => landingPath(l.slug) === "/guides/pubg-uc-nepal"));
    for (const landing of LANDINGS) {
      const path = landingPath(landing.slug);
      assertContract(`guide ${path}`, pageLd("WebPage", landing.h1, path, landing.description, { about: { "@type": "Organization", name: "MTDGC" } }).children);
      assertContract(`guide faq ${path}`, faqLd(landing.faqs).children);
      assertContract(`guide breadcrumb ${path}`, breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "Guides", path: landingPath(LANDINGS[0]!.slug) },
        { name: landing.h1, path },
      ]).children);
    }
  });

  test("the route files still emit the blocks covered here", () => {
    const has = (rel: string, needle: string) => assert.ok(readFileSync(join(SRC, rel), "utf8").includes(needle), `${rel} missing ${needle}`);
    has("routes/index.tsx", '"@type": "ItemList"');
    has("routes/index.tsx", "faqLd(");
    has("routes/categories.$slug.tsx", '"@type": "CollectionPage"');
    has("routes/categories.$slug.tsx", '"@type": "BreadcrumbList"');
    has("routes/products.$slug.tsx", "serializeJsonLd(productJsonLd(product, url, loaded.reviews))");
    has("routes/products.$slug.tsx", '"@type": "BreadcrumbList"');
    has("routes/faq.tsx", '"@type": "FAQPage"');
    has("routes/guides.$slug.tsx", "pageLd(\"WebPage\"");
    has("routes/__root.tsx", "scripts: [organizationLd(), websiteLd()]");
  });
});
