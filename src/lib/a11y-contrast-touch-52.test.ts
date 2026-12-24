import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const css = read("styles.css");
const root = read("routes/__root.tsx");
const product = read("routes/products.$slug.tsx");
const header = read("components/site-header.tsx");
const drawer = read("components/cart-drawer.tsx");

type Rgb = [number, number, number];

/** oklch -> linear sRGB (CSS Color 4), clamped to gamut. */
function oklchToLinear(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [
    clamp(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    clamp(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    clamp(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  ];
}
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a: Rgb, b: Rgb) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Resolve a theme token from the :root block, following `var(--other)` indirections. */
function token(name: string, depth = 0): Rgb {
  assert.ok(depth < 10, "token alias loop at " + name);
  const block = css.slice(css.indexOf(":root, .dark {"), css.indexOf(".legacy-dark"));
  const decl = block.match(new RegExp("\\s--" + name + ":\\s*([^;]+);"));
  assert.ok(decl, "token " + name);
  const value = decl![1]!.trim();
  const alias = value.match(/^var\(--([a-z0-9-]+)\)$/);
  if (alias) return token(alias[1]!, depth + 1);
  const m = value.match(/^oklch\(([0-9.]+) ([0-9.]+) ([0-9.]+)\)$/);
  assert.ok(m, "token " + name + " value " + value);
  return oklchToLinear(Number(m![1]), Number(m![2]), Number(m![3]));
}

describe("sprint 52: colour contrast tokens meet WCAG AA", () => {
  test("body, muted and accent text tokens are at least 4.5:1 on the page and card surfaces", () => {
    for (const fg of ["foreground", "muted-foreground", "primary", "accent", "success", "price", "warn"]) {
      for (const bg of [token("background"), token("card")]) {
        const r = contrast(token(fg), bg);
        assert.ok(r >= 4.5, fg + " contrast " + r.toFixed(2));
      }
    }
  });

  test("filled controls keep at least 4.5:1 between their label and fill", () => {
    assert.ok(contrast(token("primary-foreground"), token("primary")) >= 4.5);
    assert.ok(contrast(token("accent-foreground"), token("accent")) >= 4.5);
    assert.ok(contrast(token("secondary-foreground"), token("secondary")) >= 4.5);
  });

  test("unavailable product options are not dimmed with opacity, so their muted labels stay above 4.5:1", () => {
    assert.doesNotMatch(product, /cursor-not-allowed opacity-\d+/);
    assert.match(product, /itemOrderable \? "cursor-pointer" : "cursor-not-allowed border-dashed"/);
    // Disabled options keep a non-colour cue (dashed border) plus the disabled radio input.
    assert.match(product, /disabled=\{!itemOrderable\}/);
  });
});

describe("sprint 52: skip link and landmarks", () => {
  test("the root layout renders a skip link to #main-content that becomes visible on focus", () => {
    assert.match(root, /<a href="#main-content" className="sr-only[^"]*focus:not-sr-only[^"]*focus:fixed[^"]*">Skip to main content<\/a>/);
  });

  test("main content landmarks use id=main-content and can receive focus", () => {
    const mains = root.match(/<main id="main-content"[^>]*>/g) ?? [];
    assert.ok(mains.length >= 1);
    for (const m of mains) assert.match(m, /tabIndex=\{-1\}/);
  });
});

describe("sprint 52: keyboard focus and Escape", () => {
  test("interactive elements show a visible focus-visible outline", () => {
    assert.match(css, /:is\(a, button, input, select, textarea, summary\):focus-visible \{\s*outline: 2px solid var\(--primary\);/);
  });

  test("the mobile menu returns focus to its trigger when closed", () => {
    assert.match(header, /onCloseAutoFocus=\{\(event\) => \{\s*event\.preventDefault\(\);\s*menuTriggerRef\.current\?\.focus\(\);/);
    assert.match(header, /aria-label="Open menu"/);
  });

  test("the cart drawer closes on Escape, traps Tab, and restores focus to the opener", () => {
    assert.match(drawer, /event\.key === "Escape"\) setDrawerOpen\(false\)/);
    assert.match(drawer, /returnFocusRef\.current\?\.focus\(\)/);
    assert.match(drawer, /event\.key !== "Tab"/);
  });
});

describe("sprint 52: reduced motion", () => {
  test("prefers-reduced-motion: reduce makes animations and transitions instant and stops smooth scrolling", () => {
    const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
    assert.ok(start >= 0);
    const block = css.slice(start, css.indexOf("\n}\n", start));
    assert.match(block, /animation-duration: 0\.01ms !important/);
    assert.match(block, /transition-duration: 0\.01ms !important/);
    assert.match(block, /scroll-behavior: auto !important/);
    assert.match(block, /\.reveal, \.ticker, \.notice-fade \{ animation: none !important; \}/);
  });

  test("decorative motion only runs when the user has no reduced-motion preference", () => {
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.future-hero::before \{ animation: grid-drift/);
    assert.match(css, /@utility reveal \{ @media \(prefers-reduced-motion: no-preference\)/);
    assert.match(css, /@utility ticker \{ @media \(prefers-reduced-motion: no-preference\)/);
  });
});

describe("sprint 52: mobile touch targets", () => {
  test("shared stylesheet keeps buttons, breadcrumbs, footer and sort controls at least 44px", () => {
    assert.match(css, /#main-content nav\[aria-label="Breadcrumb"\] a,\s*#main-content button,[\s\S]*?min-width: 44px;\s*min-height: 44px;/);
    assert.match(css, /footer li a \{\s*display: inline-flex;\s*align-items: center;\s*min-width: 44px;\s*min-height: 44px;/);
    assert.match(css, /#main-content select#sort \{ min-height: 44px; \}/);
  });

  test("header menu and cart buttons are labelled icon buttons", () => {
    assert.match(header, /aria-label="Open menu"/);
    assert.ok(header.includes("aria-label={`Open cart, ${count}"));
  });
});
