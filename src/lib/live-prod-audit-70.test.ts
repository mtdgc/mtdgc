import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "..");
const ROOT = join(SRC, "..");
const css = readFileSync(join(SRC, "styles.css"), "utf8");

describe("Sprint 70: web-font swap layout shift", () => {
  test("defines a metric-matched local fallback face for Space Grotesk", () => {
    const face = css.match(/@font-face \{[^}]*font-family: "Space Grotesk Fallback";[^}]*\}/);
    assert.ok(face, "Space Grotesk Fallback @font-face is missing");
    assert.match(face[0], /src: local\("Arial"\), local\("Liberation Sans"\), local\("Arimo"\);/);
    assert.match(face[0], /size-adjust: 110%;/);
    assert.match(face[0], /ascent-override: 90\.99%;/);
    assert.match(face[0], /descent-override: 27%;/);
    assert.match(face[0], /line-gap-override: 0%;/);
    // Local-only source: no extra font download.
    assert.doesNotMatch(face[0], /url\(/);
  });

  test("puts the fallback directly after Space Grotesk in the display and body stacks", () => {
    assert.match(css, /--font-display: "Space Grotesk", "Space Grotesk Fallback", ui-sans-serif, system-ui, sans-serif;/);
    assert.match(css, /--font-body: "Space Grotesk", "Space Grotesk Fallback", ui-sans-serif, system-ui, sans-serif;/);
  });

  test("keeps Space Grotesk preloaded and swap-displayed", () => {
    const root = readFileSync(join(SRC, "routes/__root.tsx"), "utf8");
    assert.match(root, /rel: "preload", href: displayFont, as: "font"/);
    const pkg = readFileSync(join(ROOT, "node_modules/@fontsource/space-grotesk/latin-400.css"), "utf8");
    assert.match(pkg, /font-display: swap;/);
  });

  test("pins every ch-based max width to Space Grotesk's 0 width", () => {
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          for (const m of readFileSync(full, "utf8").matchAll(/(?:^|[\s"'`:])((?:[a-z]+:)?)max-w-\[(\d+)ch\]/g)) used.add((m[1] ?? "") + (m[2] ?? ""));
        }
      }
    };
    walk(SRC);
    assert.ok(used.size >= 10, "expected the known ch-based max-width utilities, found " + [...used].join(","));
    for (const key of used) {
      const md = key.startsWith("md:");
      const n = Number(key.replace("md:", ""));
      // Hero slide titles are font-bold (700): 0 width 0.648em. Body text is 400: 0.641em.
      const zero = n === 15 || n === 18 ? 0.648 : 0.641;
      const em = String(Math.round(n * zero * 1000) / 1000);
      const selector = md ? ".md\\:max-w-\\[" + n + "ch\\]" : ".max-w-\\[" + n + "ch\\]";
      const rule = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{ max-width: " + em.replace(".", "\\.") + "em; \\}";
      assert.match(css, new RegExp(rule), "missing stable width override for " + key);
      if (md) assert.match(css, new RegExp("@media \\(width >= 48rem\\) \\{ " + rule));
    }
  });
});
