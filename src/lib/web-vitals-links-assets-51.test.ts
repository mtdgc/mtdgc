import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Sprint 51: Web Vitals (cart/checkout hydration CLS), internal link canonicalization,
// image hygiene, public asset integrity, robots.txt and sitemap guards.

const ROOT = join(import.meta.dirname, "..", "..");
const SRC = join(ROOT, "src");
const PUBLIC = join(ROOT, "public");

const read = (file: string) => readFileSync(file, "utf8");

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, pattern));
    else if (pattern.test(entry)) out.push(full);
  }
  return out;
}

const sourceFiles = () =>
  walk(SRC, /\.(ts|tsx)$/).filter((f) => !/\.test\.tsx?$/.test(f) && !f.endsWith("routeTree.gen.ts"));

describe("cart and checkout hydration CLS guards", () => {
  const cart = read(join(SRC, "routes", "cart.tsx"));
  const checkout = read(join(SRC, "routes", "checkout.tsx"));

  test("cart main keeps a viewport-height guard so the footer stays below the fold while the cart loads", () => {
    assert.match(cart, /<main[^>]*className="[^"]*\bmin-h-screen\b/);
  });

  test("checkout main keeps a viewport-height guard so the footer stays below the fold while the cart loads", () => {
    assert.match(checkout, /<main[^>]*className="[^"]*\bmin-h-screen\b/);
  });

  test("checkout loading, empty and form branches are distinct elements so React never morphs the loading box in place", () => {
    for (const key of ["checkout-loading", "checkout-empty", "checkout-form"]) {
      assert.ok(checkout.includes(`key="${key}"`), `missing key ${key}`);
    }
    // The form starts at the same offset as the loading box.
    assert.match(checkout, /key="checkout-loading" className="mt-8 /);
    assert.match(checkout, /key="checkout-form" className="mt-8 /);
  });

  test("cart and checkout still render the footer and the loading copy", () => {
    assert.match(cart, /<SiteFooter \/>/);
    assert.match(checkout, /<SiteFooter \/>/);
    assert.match(cart, /Loading your cart\./);
    assert.match(checkout, /Loading your order details\./);
  });
});

describe("internal link canonicalization", () => {
  const ALIASES = ["/privacy", "/terms", "/refund", "/refund-policy", "/delivery", "/track"];
  const aliasRe = new RegExp(`(?:\\bto=|\\bhref=)\\{?["'\`](${ALIASES.map((a) => a.replace("/", "\\/")).join("|")})(?:[/"'\`?#]|$)`);

  test("no internal link points at a redirect-only alias", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const text = read(file);
      for (const [i, line] of text.split("\n").entries()) {
        if (aliasRe.test(line)) offenders.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("alias routes stay redirect-only to their canonical destinations", () => {
    const expected: Record<string, string> = {
      "privacy.tsx": "/policies/privacy",
      "terms.tsx": "/policies/terms",
      "refund.tsx": "/policies/refunds",
      "refund-policy.tsx": "/policies/refunds",
      "delivery.tsx": "/policies/delivery",
      "track.tsx": "/track-order",
    };
    for (const [file, target] of Object.entries(expected)) {
      const text = read(join(SRC, "routes", file));
      assert.ok(text.includes(`redirect({ to: "${target}"`), `${file} should redirect to ${target}`);
    }
  });

  test("policy and track links used across the site point at canonical paths", () => {
    const all = sourceFiles().map(read).join("\n");
    for (const path of ["/policies/privacy", "/policies/terms", "/policies/refunds", "/policies/delivery", "/track-order"]) {
      assert.ok(all.includes(`"${path}"`), `expected canonical link to ${path}`);
    }
  });
});

describe("image hygiene", () => {
  function imgTags(source: string): string[] {
    const tags: string[] = [];
    const re = /<(?:img|SafeImage)\b/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(source))) {
      let i = match.index + match[0].length;
      let depth = 0;
      let quote: string | null = null;
      for (; i < source.length; i += 1) {
        const ch = source[i];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
        else if (ch === ">" && depth === 0) break;
      }
      tags.push(source.slice(match.index, i + 1));
    }
    return tags;
  }

  const tsx = walk(SRC, /\.tsx$/).filter((f) => !/\.test\.tsx?$/.test(f));

  test("every img declares alt text and async decoding", () => {
    let count = 0;
    for (const file of tsx) {
      if (file.endsWith("safe-image.tsx")) continue; // wrapper forwards alt/decoding/size props from each call site
      for (const tag of imgTags(read(file))) {
        count += 1;
        const label = relative(ROOT, file);
        assert.match(tag, /\salt=/, `${label}: img missing alt`);
        assert.match(tag, /\sdecoding=/, `${label}: img missing decoding`);
      }
    }
    assert.ok(count >= 8, `expected img tags, found ${count}`);
  });

  test("product art loads the priority image eagerly with high fetch priority and lazy-loads the rest", () => {
    const art = read(join(SRC, "components", "product-art.tsx"));
    assert.match(art, /loading=\{priority || eager \? "eager" : "lazy"\}/);
    assert.match(art, /fetchPriority=\{priority \? "high" : "auto"\}/);
    assert.match(art, /width=\{320\}/);
    assert.match(art, /height=\{320\}/);
    assert.match(read(join(SRC, "routes", "products.$slug.tsx")), /<ProductArt product=\{product\} priority/);
  });

  test("no lazy image is marked high priority", () => {
    for (const file of tsx) {
      if (file.endsWith("safe-image.tsx")) continue; // wrapper forwards alt/decoding/size props from each call site
      for (const tag of imgTags(read(file))) {
        if (/loading="lazy"/.test(tag)) assert.doesNotMatch(tag, /fetchPriority="high"/, relative(ROOT, file));
      }
    }
  });
});

describe("public assets", () => {
  test("every file in public is non-empty", () => {
    const files = walk(PUBLIC, /./);
    assert.ok(files.length >= 10, "expected public assets");
    for (const file of files) assert.ok(statSync(file).size > 0, `${relative(ROOT, file)} is empty`);
  });

  test("icons referenced by the root route, manifest and components exist", () => {
    for (const icon of ["favicon.ico", "favicon.svg", "favicon-32x32.png", "favicon-48x48.png", "apple-touch-icon.png", "icon-192.png", "icon-512.png"]) {
      assert.ok(existsSync(join(PUBLIC, icon)), `missing public/${icon}`);
    }
    const manifest = JSON.parse(read(join(PUBLIC, "site.webmanifest"))) as { icons: { src: string }[] };
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) assert.ok(existsSync(join(PUBLIC, icon.src)), `manifest icon ${icon.src} missing`);
    const root = read(join(SRC, "routes", "__root.tsx"));
    for (const match of root.matchAll(/href: "(\/(?:favicon|icon-|apple-touch-icon|site\.webmanifest)[^"]*)"/g)) {
      assert.ok(existsSync(join(PUBLIC, match[1] ?? "")), `root head references missing ${match[1]}`);
    }
  });

  test("PNG icons and share images carry a valid PNG signature", () => {
    const pngs = walk(PUBLIC, /\.png$/);
    assert.ok(pngs.length >= 5);
    for (const file of pngs) {
      const sig = readFileSync(file).subarray(0, 8);
      assert.deepEqual([...sig], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${relative(ROOT, file)} is not a PNG`);
    }
  });

  test("every asset JSON pointer resolves to a file in public", () => {
    for (const file of walk(join(SRC, "assets"), /\.asset\.json$/)) {
      const { url } = JSON.parse(read(file)) as { url: string };
      assert.ok(existsSync(join(PUBLIC, url)), `${relative(ROOT, file)} points at missing ${url}`);
    }
  });
});

describe("robots and sitemap", () => {
  test("robots.txt points at the sitemap and never blocks public assets", () => {
    const robots = read(join(PUBLIC, "robots.txt"));
    assert.match(robots, /Sitemap: https:\/\/mtdgc\.com\/sitemap\.xml/);
    assert.doesNotMatch(robots, /Disallow: \/(assets|og|fonts|images|__l5e)\b/);
  });

  test("robots.txt keeps private routes disallowed", () => {
    const robots = read(join(PUBLIC, "robots.txt"));
    for (const path of ["/admin", "/account", "/auth", "/checkout", "/cart", "/order", "/orders", "/wishlist"]) {
      assert.match(robots, new RegExp(`^Disallow: ${path}\\s*$`, "m"), `robots.txt should disallow ${path}`);
    }
  });

  test("sitemap lists canonical policy and track paths, never redirect aliases or private routes", () => {
    const sitemap = read(join(SRC, "routes", "sitemap[.]xml.ts"));
    for (const path of ["/policies/privacy", "/policies/terms", "/policies/refunds", "/policies/delivery", "/track-order"]) {
      assert.ok(sitemap.includes(`"${path}"`), `sitemap missing ${path}`);
    }
    for (const path of ["/privacy", "/terms", "/refund", "/refund-policy", "/delivery", "/track", "/admin", "/account", "/checkout", "/cart", "/wishlist", "/orders"]) {
      assert.ok(!sitemap.includes(`"${path}"`), `sitemap should not list ${path}`);
    }
  });
});

describe("document basics", () => {
  test("root shell declares lang=en", () => {
    assert.match(read(join(SRC, "routes", "__root.tsx")), /<html lang="en">/);
  });
});
