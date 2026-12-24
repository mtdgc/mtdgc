import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "..");
const css = readFileSync(join(SRC, "styles.css"), "utf8");
const cart = readFileSync(join(SRC, "routes/cart.tsx"), "utf8");

/** Returns the bodies of every @media block whose prelude satisfies the predicate. */
function mediaBlocks(source: string, match: (prelude: string) => boolean): string[] {
  const out: string[] = [];
  const re = /@media([^{]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < source.length && depth > 0) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
      i++;
    }
    if (match(m[1]!.trim())) out.push(source.slice(re.lastIndex, i - 1));
    re.lastIndex = i;
  }
  return out;
}

const phoneBodies = mediaBlocks(css, (p) => /max-width:\s*767px/.test(p));
const phoneCss = phoneBodies.join("\n");
let outsidePhoneCss = css;
for (const body of phoneBodies) outsidePhoneCss = outsidePhoneCss.replace(body, "");

describe("Sprint 71: mobile scroll clearance above pinned bottom bars", () => {
  test("phones reserve bottom scroll padding so Tab and scrollIntoView stop above the pinned bars", () => {
    assert.match(phoneCss, /html\s*\{\s*scroll-padding-bottom:\s*calc\(10\.5rem \+ env\(safe-area-inset-bottom\)\);\s*\}/);
    // The floating support button sits up to ~152px above the bottom on product pages; 10.5rem = 168px clears it.
    const value = phoneCss.match(/scroll-padding-bottom:\s*calc\(([\d.]+)rem/);
    assert.ok(value && Number(value[1]) * 16 >= 152, "bottom scroll padding must clear the support button above the buy bar");
  });

  test("bottom scroll padding is phone-only and the sticky-header top clearance stays 8rem", () => {
    assert.doesNotMatch(outsidePhoneCss, /scroll-padding-bottom/);
    assert.match(css, /\nhtml \{\n {2}scroll-padding-top: 8rem;\n\}/);
    assert.doesNotMatch(css, /\n\[id\] \{\n {2}scroll-margin-top:/);
  });

  test("form fields keep their existing 180px scroll margin on phones", () => {
    assert.match(phoneCss, /#main-content :is\(input, textarea, select\) \{\s*scroll-margin-block: 180px;\s*\}/);
  });
});

describe("Sprint 71: floating WhatsApp button on mobile product pages", () => {
  test("phones hide the floating support button where the buy bar already offers WhatsApp support", () => {
    assert.match(phoneCss, /body:has\(\[data-buy-bar\]\) \[data-whatsapp-fab\] \{\s*display: none;\s*\}/);
  });

  test("rules outside the phone media query never hide the floating support button through this rule", () => {
    assert.doesNotMatch(outsidePhoneCss, /body:has\(\[data-buy-bar\]\) \[data-whatsapp-fab\]/);
    const fab = readFileSync(join(SRC, "components/whatsapp-fab.tsx"), "utf8");
    assert.match(fab, /data-whatsapp-fab/);
    // The component itself is unchanged: only product pages on phones hide it, through CSS.
    assert.doesNotMatch(fab, /display:\s*none/);
  });

  test("the mobile product buy bar keeps its own WhatsApp support link", () => {
    const product = readFileSync(join(SRC, "routes/products.$slug.tsx"), "utf8");
    const bar = product.slice(product.indexOf("<div data-buy-bar"));
    assert.match(bar, /aria-label="WhatsApp support \(opens in a new tab\)"/);
  });
});

describe("Sprint 71: compact mobile cart line layout", () => {
  test("cart lines put the image beside the details on phones and keep the wider tablet layout", () => {
    assert.match(cart, /<li key=\{line\.sku\} className="grid grid-cols-\[auto_minmax\(0,1fr\)\] gap-3 py-4 sm:grid-cols-\[auto_1fr_auto\] sm:items-start">/);
  });

  test("the quantity controls span both columns on phones and return to the third column from sm", () => {
    assert.match(cart, /<div className="col-span-2 flex items-center gap-1 sm:col-span-1">/);
    assert.ok(cart.includes("Reduce quantity of ${line.productName}"));
    assert.ok(cart.includes("Increase quantity of ${line.productName}"));
  });

  test("the cart keeps its Continue to checkout link", () => {
    assert.match(cart, /<Button asChild size="lg"><Link to="\/checkout">Continue to checkout<\/Link><\/Button>/);
  });
});
