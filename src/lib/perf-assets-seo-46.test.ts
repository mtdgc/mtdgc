import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const ROOT = join(import.meta.dirname, "..", "..");
const SRC = join(ROOT, "src");
const PUBLIC = join(ROOT, "public");
const SITE_URL = "https://mtdgc.com";

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, pattern));
    else if (pattern.test(entry)) out.push(full);
  }
  return out;
}

const sourceFiles = () => walk(SRC, /\.(ts|tsx)$/).filter((f) => !/\.test\.tsx?$/.test(f));
const read = (file: string) => readFileSync(file, "utf8");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

type PngInfo = { width: number; height: number; colorType: number };

/** Strictly walks PNG chunks: every length, CRC and the IDAT zlib stream must be valid, and IEND must end the file. */
function parsePng(buffer: Buffer, label: string): PngInfo {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buffer.subarray(0, 8).equals(signature), label + " is not a PNG");
  let offset = 8;
  let info: PngInfo | null = null;
  const idat: Buffer[] = [];
  let sawEnd = false;
  while (offset < buffer.length) {
    assert.ok(offset + 12 <= buffer.length, label + " has a truncated chunk header");
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("latin1");
    const end = offset + 12 + length;
    assert.ok(end <= buffer.length, label + " chunk " + type + " runs past the end of the file");
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    const stored = buffer.readUInt32BE(offset + 8 + length);
    assert.equal(crc32(buffer.subarray(offset + 4, offset + 8 + length)), stored, label + " chunk " + type + " has a bad CRC");
    if (type === "IHDR") info = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), colorType: body[9] ?? 0 };
    if (type === "IDAT") idat.push(body);
    offset = end;
    if (type === "IEND") {
      sawEnd = true;
      break;
    }
  }
  assert.ok(info, label + " has no IHDR");
  assert.ok(sawEnd, label + " has no IEND");
  assert.equal(offset, buffer.length, label + " has trailing bytes after IEND");
  assert.ok(idat.length > 0, label + " has no IDAT");
  assert.ok(inflateSync(Buffer.concat(idat)).length > 0, label + " pixel data is empty");
  return info as PngInfo;
}

function jpegSize(buffer: Buffer, label: string): { width: number; height: number } {
  assert.ok(buffer[0] === 0xff && buffer[1] === 0xd8, label + " is not a JPEG");
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  throw new Error(label + " has no JPEG frame header");
}

function webpOk(buffer: Buffer): boolean {
  return buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP";
}

/** Maps a site-relative or absolute mtdgc.com URL to a file under public/, or null when it is not a static asset. */
function publicFileFor(url: string): string | null {
  let path = url;
  if (path.startsWith(SITE_URL)) path = path.slice(SITE_URL.length);
  if (!path.startsWith("/")) return null;
  path = path.split(/[?#]/)[0] ?? "";
  return join(PUBLIC, path);
}

const OG_FILES = ["mtdgc", "game-top-ups", "gift-cards", "subscriptions"].map((name) => "og/" + name + ".png");

describe("share images (og:image / twitter:image)", () => {
  for (const file of OG_FILES) {
    test("public/" + file + " is a decodable 1200x630 PNG", () => {
      const info = parsePng(readFileSync(join(PUBLIC, file)), file);
      assert.equal(info.width, 1200, file + " width");
      assert.equal(info.height, 630, file + " height");
    });
  }

  test("every /og/ share image referenced in source exists and is a raster PNG", () => {
    const refs = new Set<string>();
    for (const file of sourceFiles()) {
      for (const match of read(file).matchAll(/\/og\/([a-z0-9-]+)\.(png|jpe?g|webp|svg)/g)) refs.add(match[0]);
      assert.doesNotMatch(read(file), /\/og\/[a-z0-9-]+\.svg/, relative(ROOT, file) + " references an SVG share image");
    }
    for (const slug of ["game-top-ups", "gift-cards", "subscriptions"]) refs.add("/og/" + slug + ".png");
    assert.ok(refs.size >= 4, "expected the brand share images to be referenced");
    for (const ref of refs) {
      assert.match(ref, /\.png$/, ref + " must be a PNG share image");
      const file = join(PUBLIC, ref);
      assert.ok(existsSync(file), ref + " is missing under public/");
      parsePng(readFileSync(file), ref);
    }
  });

  test("no og:image or twitter:image in source points at an SVG", () => {
    for (const file of sourceFiles()) {
      const source = read(file);
      for (const match of source.matchAll(/(?:property|name):\s*"(?:og:image|twitter:image)",\s*content:\s*([^,}]+)/g)) {
        assert.doesNotMatch(match[1] ?? "", /\.svg/i, relative(ROOT, file) + " uses an SVG social image");
      }
    }
  });

  test("brand share cards declare PNG type and 1200x630 dimensions next to og:image", () => {
    const routes = walk(join(SRC, "routes"), /\.tsx$/);
    let checked = 0;
    for (const file of routes) {
      const source = read(file);
      if (!/property:\s*"og:image",\s*content:\s*(`\$\{SITE_URL\}\/og\/|shareImage)/.test(source)) continue;
      checked += 1;
      const label = relative(ROOT, file);
      assert.match(source, /property:\s*"og:image:type",\s*content:\s*"image\/png"/, label + " og:image:type");
      assert.match(source, /property:\s*"og:image:width",\s*content:\s*"1200"/, label + " og:image:width");
      assert.match(source, /property:\s*"og:image:height",\s*content:\s*"630"/, label + " og:image:height");
    }
    assert.ok(checked >= 14, "expected brand share cards on the public routes, found " + checked);
  });

  test("product pages do not hardcode share image dimensions that differ from the real product art", () => {
    const source = read(join(SRC, "routes", "products.$slug.tsx"));
    assert.doesNotMatch(source, /og:image:(width|height)/, "product og:image dimensions must not be hardcoded");
  });
});

describe("icons and manifest", () => {
  const root = read(join(SRC, "routes", "__root.tsx"));
  const iconLinks = [...root.matchAll(/rel:\s*"(icon|apple-touch-icon|manifest)",\s*href:\s*"([^"]+)"/g)].map((m) => ({ rel: m[1] ?? "", href: m[2] ?? "" }));

  test("root head links icons, apple touch icon and the manifest", () => {
    assert.ok(iconLinks.some((l) => l.rel === "icon"), "no rel=icon");
    assert.ok(iconLinks.some((l) => l.rel === "apple-touch-icon"), "no apple-touch-icon");
    assert.ok(iconLinks.some((l) => l.rel === "manifest"), "no manifest");
  });

  for (const link of iconLinks.filter((l) => l.rel !== "manifest")) {
    test(link.rel + " " + link.href + " exists and decodes", () => {
      const file = publicFileFor(link.href);
      assert.ok(file && existsSync(file), link.href + " missing under public/");
      const buffer = readFileSync(file as string);
      assert.ok(buffer.length > 0, link.href + " is empty");
      if (link.href.endsWith(".png")) parsePng(buffer, link.href);
      else if (link.href.endsWith(".svg")) assert.match(buffer.toString("utf8"), /<svg[\s>]/, link.href + " is not SVG");
      else if (link.href.endsWith(".ico")) {
        assert.equal(buffer.readUInt16LE(0), 0, link.href + " ico reserved");
        assert.equal(buffer.readUInt16LE(2), 1, link.href + " ico type");
        assert.ok(buffer.readUInt16LE(4) >= 1, link.href + " ico has no images");
      }
    });
  }

  test("site.webmanifest is valid JSON and every manifest icon exists and decodes at its declared size", () => {
    const manifest = JSON.parse(read(join(PUBLIC, "site.webmanifest"))) as { name?: string; icons?: { src: string; sizes: string; type: string }[] };
    assert.ok(manifest.name, "manifest name");
    assert.ok(manifest.icons && manifest.icons.length >= 2, "manifest icons");
    for (const icon of manifest.icons ?? []) {
      const file = publicFileFor(icon.src);
      assert.ok(file && existsSync(file), icon.src + " missing");
      const info = parsePng(readFileSync(file as string), icon.src);
      assert.equal(icon.type, "image/png", icon.src + " type");
      assert.equal(info.width + "x" + info.height, icon.sizes, icon.src + " declared sizes");
    }
  });

  test("apple touch icon is 180x180", () => {
    const info = parsePng(readFileSync(join(PUBLIC, "apple-touch-icon.png")), "apple-touch-icon.png");
    assert.deepEqual([info.width, info.height], [180, 180]);
  });
});

describe("robots.txt and sitemap", () => {
  const robots = read(join(PUBLIC, "robots.txt"));

  test("robots.txt points at the absolute sitemap", () => {
    assert.match(robots, /^Sitemap:\s*https:\/\/mtdgc\.com\/sitemap\.xml\s*$/m);
  });

  test("robots.txt disallows private routes but never public assets", () => {
    const disallowed = [...robots.matchAll(/^Disallow:\s*(\S*)\s*$/gm)].map((m) => m[1] ?? "");
    for (const path of ["/admin", "/account", "/auth", "/checkout", "/cart", "/order", "/wishlist"]) {
      assert.ok(disallowed.includes(path), "robots.txt should disallow " + path);
    }
    for (const rule of disallowed) {
      if (!rule) continue;
      for (const asset of ["/assets/", "/__l5e/", "/og/", "/fonts/", "/images/", "/favicon", "/icon-", "/apple-touch-icon", "/site.webmanifest", "/sitemap.xml"]) {
        assert.ok(!asset.startsWith(rule) && !rule.startsWith(asset), "Disallow " + rule + " would block " + asset);
      }
      assert.notEqual(rule, "/", "Disallow / blocks the whole site");
    }
  });
});

describe("fonts", () => {
  test("every @font-face uses font-display: swap or optional", () => {
    const cssFiles = [...walk(SRC, /\.css$/)];
    let faces = 0;
    for (const file of cssFiles) {
      for (const match of read(file).matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        faces += 1;
        assert.match(match[1] ?? "", /font-display:\s*(swap|optional)/, relative(ROOT, file) + " @font-face without font-display swap");
      }
    }
    assert.ok(faces >= 3, "expected local @font-face rules");
    const pkg = JSON.parse(read(join(ROOT, "package.json"))) as { dependencies: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies).filter((d) => d.startsWith("@fontsource/"))) {
      const dir = join(ROOT, "node_modules", dep);
      for (const css of readdirSync(dir).filter((f) => /^latin-\d+-normal\.css$/.test(f))) {
        assert.match(read(join(dir, css)), /font-display:\s*swap/, dep + "/" + css);
      }
    }
  });

  test("preloaded fonts exist under public/ or the built assets", () => {
    const root = read(join(SRC, "routes", "__root.tsx"));
    for (const match of root.matchAll(/rel:\s*"preload",\s*href:\s*"(\/[^"]+)"/g)) {
      assert.ok(existsSync(join(PUBLIC, match[1] ?? "")), (match[1] ?? "") + " preload target missing");
    }
  });
});

describe("image hygiene", () => {
  const tsx = walk(SRC, /\.tsx$/).filter((f) => !/\.test\.tsx?$/.test(f));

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

  test("every <img> has alt, decoding, and width/height (or a fixed-size class)", () => {
    let count = 0;
    for (const file of tsx) {
      if (file.endsWith("safe-image.tsx")) continue; // wrapper forwards alt/decoding/size props from each call site
      for (const tag of imgTags(read(file))) {
        count += 1;
        const label = relative(ROOT, file) + " " + tag.slice(0, 80).replace(/\s+/g, " ");
        assert.match(tag, /\salt=/, label + " missing alt");
        assert.match(tag, /\sdecoding=/, label + " missing decoding");
        const sized = /\swidth=/.test(tag) && /\sheight=/.test(tag);
        const boxed = /max-h-\d+/.test(tag) && /w-full/.test(tag);
        assert.ok(sized || boxed, label + " missing width/height");
      }
    }
    assert.ok(count >= 8, "expected to find the img tags, found " + count);
  });

  test("product art keeps the LCP image eager with high priority and lazy-loads the rest", () => {
    const art = read(join(SRC, "components", "product-art.tsx"));
    assert.match(art, /loading=\{priority || eager \? "eager" : "lazy"\}/);
    assert.match(art, /fetchPriority=\{priority \? "high" : "auto"\}/);
    assert.match(art, /decoding="async"/);
    assert.match(art, /width=\{320\}/);
    assert.match(art, /height=\{320\}/);
    assert.match(read(join(SRC, "routes", "products.$slug.tsx")), /<ProductArt product=\{product\} priority/);
  });
});

describe("product art assets", () => {
  test("every local product image asset decodes", () => {
    const dir = join(PUBLIC, "__l5e", "assets-v1");
    const files = walk(dir, /\.(png|jpe?g|webp)$/);
    assert.ok(files.length >= 10, "expected product art assets");
    for (const file of files) {
      const buffer = readFileSync(file);
      const label = relative(ROOT, file);
      if (file.endsWith(".png")) parsePng(buffer, label);
      else if (/\.jpe?g$/.test(file)) {
        const size = jpegSize(buffer, label);
        assert.ok(size.width > 0 && size.height > 0, label);
      } else assert.ok(webpOk(buffer), label + " is not WebP");
    }
  });
});
