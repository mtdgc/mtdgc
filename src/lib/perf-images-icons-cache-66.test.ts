import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "..");
const ROOT = join(SRC, "..");
const PUBLIC = join(ROOT, "public");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const readRoot = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const CALL_SITES = [
  "components/product-art.tsx",
  "routes/cart.tsx",
  "components/cart-drawer.tsx",
  "routes/checkout.tsx",
  "routes/_authenticated/wishlist.tsx",
  "components/copy-button.tsx",
  "components/admin/verify-panel.tsx",
  "components/admin/order-detail-panel.tsx",
  "components/admin/payments-panel.tsx",
];

describe("Sprint 66: SafeImage broken-image fallbacks", () => {
  test("SafeImage swaps in the fallback on error and when the image failed before hydration", () => {
    const safe = read("components/safe-image.tsx");
    assert.match(safe, /onError=\{\(\) => setFailedSrc\(src\)\}/);
    assert.match(safe, /img\.complete && img\.naturalWidth === 0/);
    assert.match(safe, /if \(failedSrc === src\) return <>\{fallback\}<\/>/);
    assert.match(safe, /useEffect\(\(\) => \{[\s\S]*\}, \[src\]\)/);
  });

  test("every product, cart, QR and proof image goes through SafeImage", () => {
    for (const site of CALL_SITES) {
      const text = read(site);
      assert.match(text, /import \{ SafeImage \} from "@\/components\/safe-image"/, `${site} imports SafeImage`);
      assert.match(text, /<SafeImage\b/, `${site} renders SafeImage`);
      assert.doesNotMatch(text, /<img\b/, `${site} still renders a raw <img>`);
    }
  });

  test("SafeImage is the only component that renders a raw img, and it always has an error handler", () => {
    const safe = read("components/safe-image.tsx");
    assert.equal((safe.match(/<img\b/g) ?? []).length, 1);
  });

  test("every SafeImage call site provides a fallback and keeps explicit dimensions", () => {
    for (const site of CALL_SITES) {
      const text = read(site);
      for (const tag of text.match(/<SafeImage[\s\S]*?\/>/g) ?? []) {
        assert.match(tag, /fallback=\{/, `${site}: SafeImage without fallback`);
        assert.match(tag, /\balt=/, `${site}: SafeImage without alt`);
        assert.match(tag, /decoding="async"/, `${site}: SafeImage without async decoding`);
        const sized = /\bwidth=\{?\d/.test(tag) && /\bheight=\{?\d/.test(tag);
        assert.ok(sized || /aspect-/.test(tag), `${site}: SafeImage without dimensions`);
      }
    }
  });

  test("product art falls back to the coded tile", () => {
    const art = read("components/product-art.tsx");
    assert.match(art, /fallback=\{codedArt\(\)\}/);
    assert.match(art, /usesCodedArt\(product\.slug, product\.image_url\) \|\| !sources\.src/);
  });

  test("cart, drawer, checkout and wishlist fall back to the same neutral placeholder used when no image exists", () => {
    for (const site of ["routes/cart.tsx", "components/cart-drawer.tsx", "routes/checkout.tsx", "routes/_authenticated/wishlist.tsx"]) {
      const text = read(site);
      const tag = (text.match(/<SafeImage[\s\S]*?\/>/) ?? [""])[0];
      assert.match(tag, /fallback=\{<span aria-hidden="true" className="[^"]*bg-secondary"/, site);
    }
  });

  test("QR and screenshot fallbacks show readable text instead of a broken icon", () => {
    assert.match(read("components/copy-button.tsx"), /The QR code could not be loaded\./);
    assert.match(read("components/admin/verify-panel.tsx"), /The screenshot could not be displayed here\./);
    assert.match(read("components/admin/order-detail-panel.tsx"), /The screenshot could not be displayed here\./);
    assert.match(read("components/admin/payments-panel.tsx"), /This image could not be previewed\./);
  });
});

describe("Sprint 66: above-the-fold eager loading", () => {
  test("product art loads priority or eager art immediately, high priority only for priority", () => {
    const art = read("components/product-art.tsx");
    assert.match(art, /loading=\{priority \|\| eager \? "eager" : "lazy"\}/);
    assert.match(art, /fetchPriority=\{priority \? "high" : "auto"\}/);
    assert.match(art, /eager = false/);
  });

  test("every tile of the first hero slide loads eagerly", () => {
    const hero = read("components/home/hero-carousel.tsx");
    assert.match(hero, /<ProductArt product=\{product\} sizes="140px" priority=\{priority && i === 0\} eager=\{priority\} \/>/);
    assert.match(hero, /<SlideArt art=\{slide\.art\} priority=\{i === 0\} \/>/);
  });

  test("the first row of catalog, products and category grids (up to 4 columns) loads eagerly", () => {
    const catalog = read("routes/catalog.tsx");
    assert.match(catalog, /grid-cols-2 gap-2\.5 sm:grid-cols-3 lg:grid-cols-4/);
    assert.match(catalog, /priority=\{index < 4\}/);
    assert.doesNotMatch(catalog, /priority=\{index < 2\}/);
    const listing = read("components/orderable-listing.tsx");
    assert.match(listing, /grid-cols-2 gap-2\.5 sm:grid-cols-3 md:grid-cols-4/);
    assert.match(listing, /priority=\{index < 4\}/);
    assert.doesNotMatch(listing, /priority=\{index < 2\}/);
  });

  test("below-the-fold rails and rows stay lazy", () => {
    assert.match(read("components/home/rails.tsx"), /priority=\{i < priorityCount\}/);
    assert.match(read("routes/index.tsx"), /<ProductRail products=\{popular\} \/>/);
    for (const site of ["routes/cart.tsx", "components/cart-drawer.tsx", "routes/checkout.tsx", "routes/_authenticated/wishlist.tsx"]) {
      assert.match(read(site), /<SafeImage[^>]*loading="lazy"/, site);
    }
  });
});

describe("Sprint 66: icons, manifest and fonts", () => {
  const root = read("routes/__root.tsx");

  test("root head links icons, apple touch icon, manifest and font preloads that exist", () => {
    for (const href of ["/icon-512.png", "/icon-192.png", "/favicon-48x48.png", "/favicon-32x32.png", "/favicon.ico", "/favicon.svg", "/apple-touch-icon.png", "/site.webmanifest", "/fonts/jetbrains-mono-latin-400-normal.woff2"]) {
      assert.ok(root.includes(`href: "${href}"`), `root missing ${href}`);
      assert.ok(existsSync(join(PUBLIC, href)), `missing public${href}`);
      assert.ok(statSync(join(PUBLIC, href)).size > 0, `empty public${href}`);
    }
    assert.match(root, /\{ name: "theme-color", content: "#070b09" \}/);
  });

  test("PNG icons match their declared sizes", () => {
    const expected: Record<string, number> = {
      "favicon-32x32.png": 32,
      "favicon-48x48.png": 48,
      "apple-touch-icon.png": 180,
      "icon-192.png": 192,
      "icon-512.png": 512,
    };
    for (const [file, size] of Object.entries(expected)) {
      const buf = readFileSync(join(PUBLIC, file));
      assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], file);
      assert.equal(buf.readUInt32BE(16), size, `${file} width`);
      assert.equal(buf.readUInt32BE(20), size, `${file} height`);
      const pattern = new RegExp(`href: "/${file.replace(/\./g, "\\.")}"[^}]*sizes: "${size}x${size}"`);
      assert.match(root, pattern, `${file} declared size`);
    }
  });

  test("favicon.ico is a valid icon containing 16, 32, 48 and 64 px entries", () => {
    const buf = readFileSync(join(PUBLIC, "favicon.ico"));
    assert.equal(buf.readUInt16LE(0), 0);
    assert.equal(buf.readUInt16LE(2), 1);
    const count = buf.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => buf[6 + 16 * i] || 256);
    for (const size of [16, 32, 48, 64]) assert.ok(sizes.includes(size), `ico missing ${size}`);
  });

  test("favicon.svg is an SVG document", () => {
    assert.match(readRoot("public/favicon.svg"), /<svg[\s\S]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  });

  test("manifest is valid JSON with name, start_url, theme colour and existing icons", () => {
    const manifest = JSON.parse(readRoot("public/site.webmanifest")) as {
      name: string; start_url: string; theme_color: string; icons: { src: string; sizes: string; type: string }[];
    };
    assert.equal(manifest.name, "MTDGC");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.theme_color, "#070b09");
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      const file = join(PUBLIC, icon.src);
      assert.ok(existsSync(file), `manifest icon ${icon.src} missing`);
      const buf = readFileSync(file);
      assert.equal(`${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`, icon.sizes, `${icon.src} sizes`);
    }
  });

  test("font files are real WOFF2 files", () => {
    for (const weight of [400, 500, 700]) {
      const buf = readFileSync(join(PUBLIC, "fonts", `jetbrains-mono-latin-${weight}-normal.woff2`));
      assert.equal(buf.subarray(0, 4).toString("latin1"), "wOF2");
    }
    assert.match(readRoot("src/styles.css"), /url\("\/fonts\/jetbrains-mono-latin-400-normal\.woff2"\)/);
  });
});

describe("Sprint 66: cache headers", () => {
  type Rule = { source: string; headers: { key: string; value: string }[] };
  const config = JSON.parse(readRoot("vercel.json")) as { headers: Rule[] };
  const cacheFor = (source: string) =>
    config.headers.find((rule) => rule.source === source)?.headers.find((h) => h.key.toLowerCase() === "cache-control")?.value;

  test("manifest and robots.txt get explicit short public caching", () => {
    assert.equal(cacheFor("/site.webmanifest"), "public, max-age=86400");
    assert.equal(cacheFor("/robots.txt"), "public, max-age=3600");
  });

  test("existing static asset caching rules are unchanged", () => {
    assert.equal(cacheFor("/__l5e/assets-v1/(.*)"), "public, max-age=31536000, immutable");
    assert.equal(cacheFor("/fonts/(.*)"), "public, max-age=2592000, stale-while-revalidate=86400");
    assert.equal(cacheFor("/og/(.*)"), "public, max-age=86400, stale-while-revalidate=604800");
    assert.equal(cacheFor("/images/(.*)"), "public, max-age=86400, stale-while-revalidate=604800");
  });

  test("vercel.json still pins no region and adds no HSTS includeSubDomains", () => {
    const raw = readRoot("vercel.json");
    assert.doesNotMatch(raw, /"regions?"\s*:/);
    assert.doesNotMatch(raw, /includeSubDomains/i);
  });

  test("the server marks 404 and 5xx responses, including missing /assets files, no-store", () => {
    const server = readRoot("src/server.ts");
    assert.match(server, /function applyErrorNoStore\(response: Response\): Response/);
    assert.match(server, /response\.status !== 404 && response\.status < 500/);
    assert.match(server, /headers\.set\("cache-control", "no-store"\)/);
    assert.match(server, /headers\.delete\("vercel-cdn-cache-control"\)/);
    // Sprint 82 wraps both returns in applySecurityHeaders, so count the calls rather than "return applyErrorNoStore(".
    assert.equal((server.match(/(?<!function )applyErrorNoStore\(/g) ?? []).length, 2, "both success path and catch path");
  });

  test("public and private HTML caching decisions are unchanged", async () => {
    const { decideHtmlCache } = await import("./html-cache");
    const html = (status = 200) => new Response("<!doctype html>", { status, headers: { "content-type": "text/html; charset=utf-8" } });
    assert.equal(decideHtmlCache(new Request("https://mtdgc.com/"), html()).kind, "public");
    assert.equal(decideHtmlCache(new Request("https://mtdgc.com/cart"), html()).kind, "private");
  });
});
