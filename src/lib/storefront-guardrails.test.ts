import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { brandDescription } from "./brand";
import { LANDINGS, landingForPayId } from "./landings";
import {
  buyerPaymentLine,
  currencyTrustPoint,
  GIFT_NOT_REMITTANCE,
  homePriceLine,
  marketJourneyCopy,
  marketPricingLine,
  ORDER_RECEIPT_SUMMARY,
  ORDER_TRACKING_TIMELINE,
  REFUND_NO_CREDENTIALS,
  REFUND_REVIEW_PROCESS,
} from "./trust-copy";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const EM_DASH = "\u2014";
const BANNED_PLATFORM = new RegExp(["lov", "able"].join(""), "i");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const TEXT_FILE = /\.(tsx?|css|txt|xml|webmanifest|json|md|svg|html)$/;

const PUBLIC_COPY_FILES = [
  "src/routes/index.tsx",
  "src/routes/about.tsx",
  "src/routes/how-it-works.tsx",
  "src/routes/faq.tsx",
  "src/routes/support.tsx",
  "src/routes/track-order.tsx",
  "src/routes/catalog.tsx",
  "src/routes/policies/index.tsx",
  "src/routes/policies/terms.tsx",
  "src/routes/policies/privacy.tsx",
  "src/routes/policies/refunds.tsx",
  "src/routes/policies/delivery.tsx",
  "src/routes/guides.$slug.tsx",
  "src/routes/__root.tsx",
  "src/routes/sitemap[.]xml.ts",
  "src/components/site-footer.tsx",
  "src/components/site-header.tsx",
  "src/components/trust-band.tsx",
  "src/components/buyer-protection.tsx",
  "src/lib/brand.ts",
  "src/lib/customer-copy.ts",
  "src/lib/landings.ts",
  "src/lib/seo.ts",
  "src/lib/trust-copy.ts",
  "public/robots.txt",
  "public/site.webmanifest",
];

describe("storefront guardrails", () => {
  test("no em dashes in public policy, trust and SEO copy", () => {
    for (const file of PUBLIC_COPY_FILES) assert.equal(read(file).includes(EM_DASH), false, file);
  });

  test("no em dashes anywhere in src or public text files", () => {
    const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "public"))].filter((file) => TEXT_FILE.test(file));
    assert.ok(files.length > 50);
    const offenders = files.filter((file) => readFileSync(file, "utf8").includes(EM_DASH));
    assert.deepEqual(offenders, []);
  });

  test("the banned platform name appears nowhere in src or public", () => {
    const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "public"))];
    const offenders = files.filter((file) => BANNED_PLATFORM.test(readFileSync(file).toString("latin1")) || BANNED_PLATFORM.test(file));
    assert.deepEqual(offenders, []);
  });
});

describe("robots.txt", () => {
  const robots = read("public/robots.txt");
  test("is well formed with one group and points at the https sitemap", () => {
    assert.deepEqual(robots.match(/^User-agent:.*$/gim), ["User-agent: *"]);
    assert.match(robots, /^Allow: \/$/m);
    assert.match(robots, /^Sitemap: https:\/\/mtdgc\.com\/sitemap\.xml$/m);
    for (const line of robots.split("\n").filter(Boolean)) {
      assert.match(line, /^(User-agent: \*|Allow: \/\S*|Disallow: \/\S*|Sitemap: https:\/\/mtdgc\.com\/\S*)$/, line);
    }
  });
  test("keeps private, auth, checkout and order routes out and leaves storefront pages open", () => {
    const disallowed = [...robots.matchAll(/^Disallow: (\S+)$/gm)].map((m) => m[1]!);
    for (const path of ["/admin", "/auth", "/account", "/checkout", "/cart", "/order", "/orders", "/wishlist"]) {
      assert.ok(disallowed.includes(path), path);
    }
    for (const path of ["/", "/catalog", "/policies", "/faq", "/about", "/track-order", "/support", "/guides"]) {
      assert.equal(disallowed.some((rule) => path.startsWith(rule)), false, path);
    }
  });
});

/** Route files to URL paths, following TanStack file conventions used in src/routes. */
function routePaths(): Set<string> {
  const files = walk(join(ROOT, "src/routes")).filter((file) => file.endsWith(".tsx") || file.endsWith(".ts"));
  const paths = new Set<string>();
  for (const file of files) {
    let rel = file.slice(join(ROOT, "src/routes").length + 1).replace(/\.(tsx|ts)$/, "");
    rel = rel.replace(/\[\.]/g, ".");
    const segments = rel.split("/").filter((segment) => !/^_/.test(segment));
    const last = segments[segments.length - 1];
    // products.index.tsx and categories.index.tsx map to /products and /categories.
    if (last === "index") segments.pop();
    else if (last?.endsWith(".index")) segments[segments.length - 1] = last.slice(0, -".index".length);
    if (segments.length === 1 && segments[0] === "__root") continue;
    paths.add("/" + segments.join("/"));
  }
  return paths;
}

function sitemapStaticPaths(): string[] {
  const source = read("src/routes/sitemap[.]xml.ts");
  const block = source.slice(source.indexOf("const STATIC_PAGES"), source.indexOf("];", source.indexOf("const STATIC_PAGES")));
  return [...block.matchAll(/\["(\/[^"]*)", "[0-9.]+"\]/g)].map((m) => m[1]!);
}

describe("sitemap.xml", () => {
  const paths = sitemapStaticPaths();
  const routes = routePaths();
  test("lists the public policy index and every public trust page", () => {
    for (const path of ["/", "/catalog", "/products", "/categories", "/about", "/how-it-works", "/faq", "/support", "/track-order", "/policies", "/policies/terms", "/policies/privacy", "/policies/refunds", "/policies/delivery"]) {
      assert.ok(paths.includes(path), path);
    }
    assert.equal(new Set(paths).size, paths.length, "duplicate sitemap paths");
  });
  test("only lists real routes and no private or redirect-only routes", () => {
    for (const path of paths) assert.ok(routes.has(path), path);
    for (const path of ["/admin", "/auth", "/account", "/checkout", "/cart", "/orders", "/wishlist", "/terms", "/privacy", "/refund", "/delivery", "/track", "/sitemap.xml"]) {
      assert.equal(paths.includes(path), false, path);
    }
  });
  test("uses https://mtdgc.com and never lists sample listings", () => {
    assert.match(read("src/lib/format.ts"), /return "https:\/\/mtdgc\.com";/);
    assert.match(read("src/routes/sitemap[.]xml.ts"), /productListedInSitemap\(/);
    assert.match(read("src/lib/product-seo.ts"), /!isSampleListing\(product\)/);
    assert.match(read("src/routes/sitemap[.]xml.ts"), /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  });
});

describe("market journey and trust copy", () => {
  const allCopy = (payId: boolean) => [
    brandDescription(payId),
    marketPricingLine(payId),
    buyerPaymentLine(payId),
    homePriceLine(payId),
    currencyTrustPoint(payId).title,
    currencyTrustPoint(payId).body,
    ...marketJourneyCopy(payId).flatMap((journey) => [journey.title, journey.body]),
    GIFT_NOT_REMITTANCE,
    ORDER_TRACKING_TIMELINE,
    ORDER_RECEIPT_SUMMARY,
    REFUND_REVIEW_PROCESS,
    REFUND_NO_CREDENTIALS,
    ...LANDINGS.flatMap((landing) => {
      const view = landingForPayId(landing, payId);
      return [view.description, ...view.paragraphs, ...view.steps.flatMap((s) => [s.title, s.body]), ...view.faqs.map((f) => f.a)];
    }),
  ].join("\n");

  test("describes all three journeys and says the gift option is not a money transfer", () => {
    for (const payId of [true, false]) {
      const journeys = marketJourneyCopy(payId);
      assert.deepEqual(journeys.map((j) => j.title), ["Nepal (NPR)", "Australia (AUD)", "Australia to Nepal gift (AUD)"]);
    }
    assert.match(GIFT_NOT_REMITTANCE, /digital gifts only/);
    assert.match(GIFT_NOT_REMITTANCE, /not a money transfer or remittance/);
  });

  test("never calls PayID coming soon once PayID is live, and never says AUD is only a guide", () => {
    const live = allCopy(true);
    // Only PayID / AUD "coming soon" wording matters; product listings labelled coming soon are unrelated.
    const payIdComingSoon = /payid[^.!?]{0,60}coming soon|coming soon[^.!?]{0,60}payid|(aud|australian)[^.!?]{0,40}coming soon|coming soon[^.!?]{0,40}(aud\b|australian)/i;
    assert.equal(payIdComingSoon.test(live), false, live.match(payIdComingSoon)?.[0]);
    assert.equal(payIdComingSoon.test("PayID (AUD) is coming soon."), true);
    assert.equal(payIdComingSoon.test("Australian products (AUD) are coming soon."), true);
    assert.equal(/guide/i.test(marketPricingLine(true) + buyerPaymentLine(true) + homePriceLine(true) + brandDescription(true)), false);
    assert.equal(/checkout stays in NPR|not a second checkout currency|does not charge a separate AUD total/i.test(live), false);
    assert.match(live, /PayID/);
  });

  test("keeps the earlier guide wording while PayID is off", () => {
    assert.match(brandDescription(false), /approximate AUD conversion/);
    assert.doesNotMatch(brandDescription(false), /guide/i);
    assert.match(homePriceLine(false), /approximate AUD conversion/);
    assert.doesNotMatch(homePriceLine(false), /guide/i);
    const australia = LANDINGS.find((landing) => landing.slug === "game-top-up-australia")!;
    assert.equal(landingForPayId(australia, false), australia);
  });

  test("PayID replacements match real guide text, so no stale line is silently kept", () => {
    const australia = LANDINGS.find((landing) => landing.slug === "game-top-up-australia")!;
    const live = landingForPayId(australia, true);
    assert.notEqual(live.description, australia.description);
    assert.equal(live.paragraphs.some((p) => /not a second checkout currency/.test(p)), false);
    assert.match(live.paragraphs.join(" "), /not a money transfer or remittance/);
  });

  test("contains no em dashes, banned names, delivery times, response times or superlatives", () => {
    for (const payId of [true, false]) {
      const copy = allCopy(payId);
      assert.equal(copy.includes(EM_DASH), false);
      assert.equal(BANNED_PLATFORM.test(copy), false);
      assert.equal(/\binstant(ly)?\b|\bofficial\b|\bbest\b|\bfastest\b|\bcheapest\b|within \d+ ?(minutes?|hours?|days?)|\d+ ?(minutes?|hours?) (delivery|response)|\b24\/7\b|business hours/i.test(copy), false, copy);
      assert.equal(/esewa|khalti|fonepay/i.test(copy), false);
    }
  });

  test("refund review copy points to support, WhatsApp and tracking without promising a time", () => {
    assert.match(REFUND_REVIEW_PROCESS, /support page/);
    assert.match(REFUND_REVIEW_PROCESS, /WhatsApp/);
    assert.match(REFUND_REVIEW_PROCESS, /Track order page/);
    assert.match(REFUND_NO_CREDENTIALS, /never asks/);
  });
});

describe("public pages carry the trust copy", () => {
  test("terms, about and how it works explain the order options", () => {
    for (const file of ["src/routes/policies/terms.tsx", "src/routes/about.tsx", "src/routes/how-it-works.tsx"]) {
      assert.match(read(file), /marketJourneyCopy\(isPayIdEnabled\(\)\)/, file);
      assert.match(read(file), /GIFT_NOT_REMITTANCE/, file);
    }
  });
  test("refund policy and track order explain the timeline, receipt and review process", () => {
    assert.match(read("src/routes/policies/refunds.tsx"), /REFUND_REVIEW_PROCESS/);
    assert.match(read("src/routes/track-order.tsx"), /ORDER_TRACKING_TIMELINE/);
    assert.match(read("src/routes/track-order.tsx"), /ORDER_RECEIPT_SUMMARY/);
  });
  test("internal links added on trust pages point at real routes", () => {
    const routes = routePaths();
    for (const file of ["src/routes/policies/refunds.tsx", "src/routes/track-order.tsx", "src/routes/about.tsx", "src/routes/how-it-works.tsx", "src/routes/faq.tsx", "src/routes/support.tsx", "src/components/site-footer.tsx"]) {
      for (const m of read(file).matchAll(/\bto="(\/[^"$]*)"/g)) {
        assert.ok(routes.has(m[1]!.replace(/\/$/, "") || "/"), file + " -> " + m[1]);
      }
    }
  });
});

describe("a11y, security and performance guardrails", () => {
  test("every target=_blank link in src includes both noopener and noreferrer", () => {
    const files = walk(join(ROOT, "src")).filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"));
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gs)) {
        const tag = match[0];
        const rel = tag.match(/\brel="([^"]+)"/)?.[1] ?? "";
        const tokens = rel.split(/\s+/);
        if (!tokens.includes("noopener") || !tokens.includes("noreferrer")) {
          offenders.push(`${file.slice(ROOT.length)}: ${tag.replace(/\s+/g, " ")}`);
        }
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("root layout provides skip-to-content and main landmarks for not-found and error views", () => {
    const root = read("src/routes/__root.tsx");
    assert.match(root, /href="#main-content"[^>]*>Skip to main content</);
    const mainMatches = root.match(/<main\s+id="main-content"/g) ?? [];
    assert.equal(mainMatches.length, 2, "expected <main id=\"main-content\"> in NotFoundComponent and ErrorComponent");
  });

  test("catalog server functions never leak raw database error.message and bound slug input", () => {
    const source = read("src/lib/catalog.functions.ts");
    assert.equal(/throw new Error\([^)]*\.message\)/.test(source), false, "raw error.message thrown in catalog.functions.ts");
    assert.match(source, /parseSlugInput/);
    assert.match(source, /MAX_CACHE_ENTRIES/);
  });

  test("admin route lazy-loads tab panels instead of bundling them eagerly", () => {
    const admin = read("src/routes/_authenticated/admin.tsx");
    assert.match(admin, /lazy\(/);
    assert.match(admin, /<Suspense\b/);
  });
});
