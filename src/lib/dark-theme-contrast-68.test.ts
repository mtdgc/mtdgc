import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

function sourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== "routeTree.gen.ts") out.push(full);
  }
  return out;
}

type Rgb = [number, number, number];

/** oklch -> gamma-encoded sRGB (CSS Color 4), clamped to gamut. */
function oklchToSrgb(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  const lin: Rgb = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  }) as Rgb;
}
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function contrast(a: Rgb, b: Rgb) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Alpha compositing in gamma-encoded sRGB, as browsers paint translucent backgrounds. */
const over = (top: Rgb, alpha: number, bottom: Rgb): Rgb => top.map((v, i) => v * alpha + bottom[i]! * (1 - alpha)) as Rgb;

const css = read("styles.css");
const themeBlock = css.slice(css.indexOf(":root, .dark {"), css.indexOf(".legacy-dark"));
function token(name: string, depth = 0): { rgb: Rgb; alpha: number } {
  assert.ok(depth < 10, "token alias loop at " + name);
  const decl = themeBlock.match(new RegExp("\\s--" + name + ":\\s*([^;]+);"));
  assert.ok(decl, "token " + name);
  const value = decl![1]!.trim();
  const alias = value.match(/^var\(--([a-z0-9-]+)\)$/);
  if (alias) return token(alias[1]!, depth + 1);
  const m = value.match(/^oklch\(([0-9.]+) ([0-9.]+) ([0-9.]+)(?:\s*\/\s*([0-9.]+)(%)?)?\)$/);
  assert.ok(m, "token " + name + " value " + value);
  const alpha = m![4] === undefined ? 1 : Number(m![4]) / (m![5] ? 100 : 1);
  return { rgb: oklchToSrgb(Number(m![1]), Number(m![2]), Number(m![3])), alpha };
}
const solid = (name: string) => token(name).rgb;

// Tailwind v4 default palette shades used by status badges and notices (oklch).
const PALETTE: Record<string, [number, number, number]> = {
  "amber-200": [0.924, 0.12, 95.746],
  "amber-300": [0.879, 0.169, 91.605],
  "amber-700": [0.555, 0.163, 48.998],
  "amber-800": [0.473, 0.137, 46.201],
  "emerald-300": [0.845, 0.143, 164.978],
  "emerald-700": [0.508, 0.118, 165.612],
  "sky-300": [0.828, 0.111, 230.318],
  "sky-800": [0.443, 0.11, 240.79],
  "red-300": [0.808, 0.114, 19.571],
};
const palette = (name: string) => { const p = PALETTE[name]; assert.ok(p, "palette " + name); return oklchToSrgb(p![0], p![1], p![2]); };

const page = solid("background");
const card = solid("card");
const secondary = solid("secondary");
const glass = over([1, 1, 1], token("glass-bg").alpha, page);
const SURFACES: Record<string, Rgb> = { background: page, card, glass, secondary };

describe("sprint 68: dark: variants are dead on the always-dark site", () => {
  test("Tailwind dark: is class-based while <html> has no dark class", () => {
    assert.match(css, /@custom-variant dark \(&:is\(\.dark \*\)\);/);
    const html = read("routes/__root.tsx").match(/<html[^>]*>/);
    assert.ok(html, "root <html> tag");
    assert.doesNotMatch(html![0], /\bdark\b/);
  });

  test("no component, route, lib or stylesheet relies on a dark: utility", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const rel = relative(SRC, file);
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
        if (rel === "components/ui/chart.tsx" && line.includes('dark: ".dark"')) return; // theme selector map, not a class
        if (/(?<![\w-])dark:/.test(line)) offenders.push(rel + ":" + (i + 1));
      });
    }
    assert.deepEqual(offenders, []);
  });

  test("status badges and notices no longer carry light-theme dark shades", () => {
    for (const file of [
      "components/copy-button.tsx",
      "components/order-timeline-receipt.tsx",
      "components/admin/suppliers-economics-panel.tsx",
      "components/admin/disputes-panel.tsx",
      "components/admin/audit-log-panel.tsx",
    ]) {
      assert.doesNotMatch(read(file), /text-(amber|emerald|sky|red|green|yellow|orange|rose)-(6|7|8|9)00\b/, file);
    }
    assert.match(read("components/order-timeline-receipt.tsx"), /border-emerald-500\/40 bg-emerald-500\/15 text-emerald-300/);
    assert.match(read("components/order-timeline-receipt.tsx"), /border-amber-500\/40 bg-amber-500\/15 text-amber-300/);
    assert.match(read("components/admin/disputes-panel.tsx"), /border-sky-500\/30 bg-sky-500\/10 text-sky-300/);
  });
});

describe("sprint 68: status and notice text meets WCAG AA on dark surfaces", () => {
  const tint = (base: Rgb, colour: Rgb, alpha: number) => over(colour, alpha, base);
  const emerald500 = oklchToSrgb(0.696, 0.17, 162.48);
  const amber500 = oklchToSrgb(0.769, 0.188, 70.08);
  const sky500 = oklchToSrgb(0.685, 0.169, 237.323);
  const cases: Array<[string, string, (s: Rgb) => Rgb]> = [
    ["timeline completed", "emerald-300", (s) => tint(s, emerald500, 0.15)],
    ["timeline attention", "amber-300", (s) => tint(s, amber500, 0.15)],
    ["admin success badge", "emerald-300", (s) => tint(s, emerald500, 0.1)],
    ["admin warning badge", "amber-300", (s) => tint(s, amber500, 0.1)],
    ["dispute investigating", "sky-300", (s) => tint(s, sky500, 0.1)],
    ["supplier compliance notice", "amber-200", (s) => tint(s, amber500, 0.1)],
    ["copy failure text", "amber-300", (s) => s],
  ];
  for (const [label, fg, bg] of cases) {
    test(label + " (" + fg + ") is at least 4.5:1 on every dark surface", () => {
      for (const [name, surface] of Object.entries(SURFACES)) {
        const r = contrast(palette(fg), bg(surface));
        assert.ok(r >= 4.5, label + " on " + name + " = " + r.toFixed(2));
      }
    });
  }

  test("the old light-theme shades that dark: hid were below 4.5:1 (guards the fix)", () => {
    for (const shade of ["amber-700", "amber-800", "emerald-700", "sky-800"]) {
      assert.ok(contrast(palette(shade), card) < 4.5, shade);
    }
  });
});

describe("sprint 68: destructive text and buttons", () => {
  test("text-destructive is at least 4.5:1 on the page, card, glass and secondary surfaces", () => {
    const fg = solid("destructive");
    for (const [name, surface] of Object.entries(SURFACES)) {
      const r = contrast(fg, surface);
      assert.ok(r >= 4.5, "destructive on " + name + " = " + r.toFixed(2));
    }
  });

  test("text-destructive on bg-destructive/10 alerts and badges is at least 4.5:1 on every dark surface", () => {
    const fg = solid("destructive");
    for (const [name, surface] of Object.entries(SURFACES)) {
      const r = contrast(fg, over(fg, 0.1, surface));
      assert.ok(r >= 4.5, "destructive on tinted " + name + " = " + r.toFixed(2));
    }
  });

  test("destructive buttons and badges keep at least 4.5:1 between label and fill", () => {
    const r = contrast(solid("destructive-foreground"), solid("destructive"));
    assert.ok(r >= 4.5, "destructive button = " + r.toFixed(2));
    assert.match(read("components/ui/badge.tsx"), /bg-destructive text-destructive-foreground/);
  });

  test("customer and admin error messages keep using the destructive text token", () => {
    for (const file of ["routes/checkout.tsx", "routes/support.tsx", "routes/track-order.tsx", "routes/auth.tsx", "components/payment-proof-form.tsx"]) {
      assert.match(read(file), /text-destructive/, file);
    }
    assert.match(read("components/admin/admin-load-error.tsx"), /bg-destructive\/10 p-3 text-sm text-destructive/);
  });
});
