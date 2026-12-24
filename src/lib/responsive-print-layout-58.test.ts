import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const css = read("../styles.css");
const hero = read("../components/home/hero-carousel.tsx");
const art = read("../components/product-art.tsx");

function printBlocks(source: string): string[] {
  const blocks: string[] = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf("@media print", from);
    if (start < 0) return blocks;
    let depth = 0;
    let end = start;
    for (let i = source.indexOf("{", start); i < source.length; i++) {
      if (source[i] === "{") depth++;
      if (source[i] === "}") {
        depth--;
        if (depth === 0) { end = i + 1; break; }
      }
    }
    blocks.push(source.slice(start, end));
    from = end;
  }
}

const prints = printBlocks(css).join("\n");

describe("homepage hero on tablets", () => {
  test("hides the large slide art between the md and lg breakpoints so the fixed-height card does not clip its text", () => {
    const tag = hero.match(/<div data-hero-art=""[^>]*>/);
    assert.ok(tag, "hero art wrapper");
    assert.match(tag[0], /md:max-lg:hidden/);
  });

  test("keeps the slide art on phones and large screens", () => {
    const tag = hero.match(/<div data-hero-art=""[^>]*>/)![0];
    assert.doesNotMatch(tag, /(^|\s)hidden(\s|")/);
    assert.doesNotMatch(tag, /(^|\s)(md|lg):hidden/);
  });
});

describe("product art SVG ids", () => {
  test("gives every rendered brand art its own gradient and pattern id", () => {
    assert.match(art, /import \{ useId \} from "react"/);
    assert.match(art, /const instanceId = useId\(\)/);
    assert.match(art, /brandArtSvg\(art, \{ id: `\$\{product\.slug\}-\$\{instanceId\}` \}\)/);
    assert.doesNotMatch(art, /brandArtSvg\(art, \{ id: product\.slug \}\)/);
  });

  test("calls useId before any early return so hook order stays stable", () => {
    const hook = art.indexOf("const instanceId = useId()");
    const branch = art.indexOf("if (usesCodedArt(");
    assert.ok(hook > 0 && branch > hook);
  });

  test("strips characters that brandArtSvg would drop from the id", () => {
    assert.match(art, /useId\(\)\.replace\(\/\[\^a-zA-Z0-9_-\]\/g, ""\)/);
  });
});

describe("print styles for cards and rails", () => {
  test("shows full clamped or truncated text on paper", () => {
    assert.match(prints, /main :is\(\[class\*="line-clamp-"\], \.truncate\) \{[^}]*-webkit-line-clamp: unset !important/);
    assert.match(prints, /main :is\(\[class\*="line-clamp-"\], \.truncate\) \{[^}]*white-space: normal !important/);
    assert.match(prints, /main :is\(\[class\*="line-clamp-"\], \.truncate\) \{[^}]*overflow: visible !important/);
  });

  test("wraps sideways rails and keeps them inside the printed page width", () => {
    const rule = prints.match(/main :is\(\.scrollbar-hidden, \.overflow-x-auto\) \{[^}]*\}/);
    assert.ok(rule, "rail print rule");
    assert.match(rule[0], /flex-wrap: wrap !important/);
    assert.match(rule[0], /overflow: visible !important/);
    assert.match(rule[0], /margin-left: 0 !important/);
    assert.match(rule[0], /margin-right: 0 !important/);
  });

  test("still hides site chrome when printing", () => {
    assert.match(prints, /header\.sticky/);
    assert.match(prints, /\.mobile-bottom-nav/);
    assert.match(prints, /\[data-whatsapp-fab\]/);
  });
});
