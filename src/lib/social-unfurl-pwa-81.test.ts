import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { productListingSeo, productPriceMetaSentence } from "./listing-seo";

/**
 * Sprint 81: social share unfurl tags and PWA install metadata.
 * - Product meta descriptions no longer call the AUD conversion a "guide".
 * - twitter:image:alt matches og:image:alt on every page that overrides the brand card alt.
 * - Category share cards are the same brand artwork, so their alt text describes that card.
 * - /auth and /checkout use the large share card like every other page.
 * - iOS home-screen label is the short brand name.
 * - The maskable manifest icon keeps the M inside the maskable safe zone, and the Apple touch icon is opaque.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const PUBLIC = join(ROOT, "public");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const BRAND_CARD_ALT = "MTDGC, the digital marketplace for Nepal and Australia";

type Png = { width: number; height: number; colorType: number; pixels: Uint8Array; channels: number };

function decodePng(buf: Buffer, label: string): Png {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], label + " signature");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("latin1", offset + 4, offset + 8);
    const body = buf.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8] ?? 0;
      colorType = body[9] ?? 0;
      assert.equal(body[12], 0, label + " interlaced PNG not supported by this check");
    } else if (type === "PLTE") palette = Buffer.from(body);
    else if (type === "tRNS") trns = Buffer.from(body);
    else if (type === "IDAT") idat.push(Buffer.from(body));
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  assert.ok(bitDepth === 8 || (bitDepth === 4 && colorType === 3), label + " expected 8-bit samples or a 4-bit palette");
  const packed = bitDepth === 4;
  const stride = packed ? Math.ceil(width / 2) : width * channels;
  const filterBpp = packed ? 1 : channels;
  const out = new Uint8Array(height * stride);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= filterBpp ? cur[x - filterBpp]! : 0;
      const b = prev[x]!;
      const c = x >= filterBpp ? prev[x - filterBpp]! : 0;
      let v = line[x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    out.set(cur, y * stride);
    prev = cur;
  }
  if (colorType === 3) {
    assert.ok(palette, label + " palette");
    const indices = new Uint8Array(width * height);
    if (packed) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const byte = out[y * stride + (x >> 1)]!;
          indices[y * width + x] = x % 2 === 0 ? byte >> 4 : byte & 0x0f;
        }
      }
    } else {
      indices.set(out.subarray(0, width * height));
    }
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const idx = indices[i]!;
      rgba[i * 4] = palette![idx * 3] ?? 0;
      rgba[i * 4 + 1] = palette![idx * 3 + 1] ?? 0;
      rgba[i * 4 + 2] = palette![idx * 3 + 2] ?? 0;
      rgba[i * 4 + 3] = trns && idx < trns.length ? trns[idx]! : 255;
    }
    return { width, height, colorType: 6, pixels: rgba, channels: 4 };
  }
  return { width, height, colorType, pixels: out, channels };
}

function alphaAt(png: Png, x: number, y: number): number {
  const i = (y * png.width + x) * png.channels;
  if (png.colorType === 6) return png.pixels[i + 3]!;
  if (png.colorType === 4) return png.pixels[i + 1]!;
  return 255;
}

function rgbAt(png: Png, x: number, y: number): [number, number, number] {
  const i = (y * png.width + x) * png.channels;
  return [png.pixels[i]!, png.pixels[i + 1]!, png.pixels[i + 2]!];
}

describe("sprint 81: product meta descriptions do not call the AUD conversion a guide", () => {
  test("NPR product price sentence uses an approximate AUD conversion", () => {
    assert.equal(
      productPriceMetaSentence("NPR"),
      "Priced in NPR, with an approximate AUD conversion. Delivered after payment is verified.",
    );
    assert.equal(productPriceMetaSentence(null), productPriceMetaSentence("NPR"));
    assert.doesNotMatch(productPriceMetaSentence("NPR"), /guide/i);
    assert.equal(productPriceMetaSentence("AUD"), "Priced in AUD and paid by PayID. Delivered after payment is verified.");
  });

  test("orderable NPR product descriptions carry the replacement and never the stale guide phrase", () => {
    const seo = productListingSeo({ slug: "pubg-mobile-uc", name: "PUBG Mobile UC", currency: "NPR" });
    assert.match(seo.description, /Priced in NPR, with an approximate AUD conversion\./);
    assert.doesNotMatch(seo.description, /dollar guide/i);
    assert.doesNotMatch(read("src/lib/listing-seo.ts"), /dollar guide/i);
  });
});

describe("sprint 81: share image alt text is consistent", () => {
  const pages = [
    "src/routes/index.tsx",
    "src/routes/catalog.tsx",
    "src/routes/faq.tsx",
    "src/routes/how-it-works.tsx",
    "src/routes/products.index.tsx",
    "src/routes/support.tsx",
    "src/routes/policies/delivery.tsx",
    "src/routes/policies/privacy.tsx",
    "src/routes/policies/refunds.tsx",
    "src/routes/policies/terms.tsx",
  ];

  test("pages that set the brand-card og:image:alt also set the same twitter:image:alt", () => {
    for (const file of pages) {
      const source = read(file);
      assert.ok(source.includes('{ property: "og:image:alt", content: "' + BRAND_CARD_ALT + '" }'), file + " og alt");
      assert.equal(
        source.split('{ name: "twitter:image:alt", content: "' + BRAND_CARD_ALT + '" }').length - 1,
        1,
        file + " twitter alt",
      );
    }
  });

  test("category share images are the brand card, so their alt describes that card", () => {
    const brand = readFileSync(join(PUBLIC, "og/mtdgc.png"));
    for (const name of ["game-top-ups", "gift-cards", "subscriptions"]) {
      assert.ok(readFileSync(join(PUBLIC, "og", name + ".png")).equals(brand), name + " share card differs from the brand card");
    }
    const source = read("src/routes/categories.$slug.tsx");
    assert.ok(!source.includes("category.name} from MTDGC"), "category alt still names the category");
    assert.equal(source.split('content: "' + BRAND_CARD_ALT + '"').length - 1, 2);
  });
});

describe("sprint 81: twitter card type and install metadata", () => {
  test("auth and checkout use summary_large_image for the 1200x630 brand card", () => {
    for (const file of ["src/routes/auth.tsx", "src/routes/checkout.tsx"]) {
      const source = read(file);
      assert.match(source, /\{ name: "twitter:card", content: "summary_large_image" \}/, file);
      assert.doesNotMatch(source, /\{ name: "twitter:card", content: "summary" \}/, file);
    }
  });

  test("root head sets the short Apple home-screen title and the dark theme colour", () => {
    const root = read("src/routes/__root.tsx");
    assert.match(root, /\{ name: "apple-mobile-web-app-title", content: BRAND_NAME \}/);
    assert.match(root, /\{ name: "theme-color", content: "#070b09" \}/);
    assert.match(root, /rel: "apple-touch-icon", href: "\/apple-touch-icon\.png"/);
    assert.match(root, /rel: "manifest", href: "\/site\.webmanifest"/);
  });
});

describe("sprint 81: manifest icons and Apple touch icon", () => {
  type Manifest = {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    background_color: string;
    theme_color: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  const manifest = JSON.parse(read("public/site.webmanifest")) as Manifest;

  test("manifest identity, scope and colours match the dark MTDGC theme", () => {
    assert.equal(manifest.name, "MTDGC");
    assert.equal(manifest.short_name, "MTDGC");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.scope, "/");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.background_color, "#070b09");
    assert.equal(manifest.theme_color, "#070b09");
  });

  test("every manifest icon exists, is a PNG, and matches its declared size and type", () => {
    assert.ok(manifest.icons.length >= 3);
    for (const icon of manifest.icons) {
      const file = join(PUBLIC, icon.src);
      assert.ok(existsSync(file), icon.src);
      const png = decodePng(readFileSync(file), icon.src);
      assert.equal(icon.type, "image/png");
      assert.equal(png.width + "x" + png.height, icon.sizes, icon.src);
    }
    const maskable = manifest.icons.filter((icon) => icon.purpose === "maskable");
    assert.equal(maskable.length, 1);
    assert.equal(maskable[0]!.src, "/icon-512-maskable.png");
    assert.ok(manifest.icons.some((icon) => icon.src === "/icon-512.png" && icon.purpose !== "maskable"));
  });

  test("maskable icon keeps the bright M inside the central safe circle and is fully opaque", () => {
    const png = decodePng(readFileSync(join(PUBLIC, "icon-512-maskable.png")), "maskable");
    assert.equal(png.width, 512);
    assert.equal(png.height, 512);
    const safe = 0.4 * png.width;
    let farthest = 0;
    let bright = 0;
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        assert.equal(alphaAt(png, x, y), 255, "maskable icon must be opaque");
        const [r, g] = rgbAt(png, x, y);
        if (g > 150 && g > r + 60) {
          bright++;
          farthest = Math.max(farthest, Math.hypot(x + 0.5 - png.width / 2, y + 0.5 - png.height / 2));
        }
      }
    }
    assert.ok(bright > 1000, "maskable icon should still contain the M");
    assert.ok(farthest <= safe, "bright artwork reaches radius " + farthest.toFixed(1) + ", safe radius " + safe);
  });

  test("the unpadded 512 icon would not fit the maskable safe circle, which is why the padded file exists", () => {
    const png = decodePng(readFileSync(join(PUBLIC, "icon-512.png")), "icon-512");
    let farthest = 0;
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const [r, g] = rgbAt(png, x, y);
        if (alphaAt(png, x, y) > 128 && g > 150 && g > r + 60) {
          farthest = Math.max(farthest, Math.hypot(x + 0.5 - png.width / 2, y + 0.5 - png.height / 2));
        }
      }
    }
    assert.ok(farthest > 0.4 * png.width);
  });

  test("apple touch icon is 180x180 and fully opaque", () => {
    const png = decodePng(readFileSync(join(PUBLIC, "apple-touch-icon.png")), "apple-touch-icon");
    assert.deepEqual([png.width, png.height], [180, 180]);
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        assert.equal(alphaAt(png, x, y), 255, "transparent pixel at " + x + "," + y);
      }
    }
  });

  test("the maskable icon is cached like the other app icons", () => {
    assert.ok(read("vercel.json").includes("icon-512-maskable"));
  });
});

describe("sprint 81: PayID-off list meta descriptions use an approximate AUD conversion", () => {
  test("catalog, products and deals meta descriptions no longer say Australian dollar guide", async () => {
    const { listPriceMetaClause } = await import("./trust-copy");
    assert.equal(listPriceMetaClause(false), "Prices in NPR, with an approximate AUD conversion.");
    assert.doesNotMatch(listPriceMetaClause(false), /dollar guide/i);
    assert.doesNotMatch(listPriceMetaClause(true), /dollar guide/i);

    const catalog = read("src/routes/catalog.tsx");
    assert.match(catalog, /listPriceMetaClause\(isPayIdEnabled\(\)\)/);
    assert.doesNotMatch(catalog, /dollar guide/i);

    const products = read("src/routes/products.index.tsx");
    assert.doesNotMatch(products, /dollar guide/i);
    assert.equal(products.split("priced in NPR with an approximate AUD conversion").length - 1, 3);

    const deals = read("src/routes/deals.tsx");
    assert.doesNotMatch(deals, /dollar guide/i);
    assert.match(deals, /Prices stay in NPR, with an approximate AUD conversion on each listing\./);
  });
});
