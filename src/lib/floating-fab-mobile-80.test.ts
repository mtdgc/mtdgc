import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Sprint 80: floating WhatsApp support button.
 * - The button keeps one fixed size from the first paint (no delayed label collapse), so it adds no layout shift.
 * - Pages that show it reserve a right gutter below 1280px so it never covers buttons, links or form fields.
 * - Checkout and Support (which leads with its own WhatsApp button) do not render a second floating copy.
 */

const SRC = join(import.meta.dirname, "..");
const fab = readFileSync(join(SRC, "components/whatsapp-fab.tsx"), "utf8");
const css = readFileSync(join(SRC, "styles.css"), "utf8");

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

const phoneCss = mediaBlocks(css, (p) => /^\(\s*max-width:\s*767px\s*\)$/.test(p)).join("\n");
const tabletCss = mediaBlocks(css, (p) => /min-width:\s*768px/.test(p) && /max-width:\s*1279px/.test(p)).join("\n");

describe("Sprint 80: floating support button has a stable size (no load-time layout shift)", () => {
  test("no timer, state or effect changes the button after hydration", () => {
    assert.doesNotMatch(fab, /useState|useEffect|setTimeout|setExpanded|expanded/);
    assert.doesNotMatch(fab, /from "react"/);
  });

  test("no collapsing label or width transition remains", () => {
    assert.doesNotMatch(fab, /max-w-24|max-w-0|transition-all|duration-300/);
    assert.doesNotMatch(fab, />Support<\/span>/);
  });

  test("the button is a fixed 48px square, above the 44px touch target", () => {
    assert.match(fab, /inline-flex size-12 items-center justify-center rounded-full/);
    assert.doesNotMatch(fab, /\bh-12\b/);
  });

  test("keeps a clear accessible name, new-tab rel and support-only link", () => {
    assert.match(fab, /aria-label="Message MTDGC support on WhatsApp \(opens in a new tab\)"/);
    assert.match(fab, /rel="noopener noreferrer"/);
    assert.match(fab, /target="_blank"/);
    assert.match(fab, /data-whatsapp-fab/);
    assert.match(fab, /whatsappLink\(SUPPORT_MESSAGE\)/);
  });

  test("reduced motion still collapses any remaining transition globally", () => {
    const reduce = mediaBlocks(css, (p) => /prefers-reduced-motion:\s*reduce/.test(p)).join("\n");
    assert.match(reduce, /transition-duration: 0\.01ms !important;/);
  });
});

describe("Sprint 80: floating support button is not duplicated over checkout or support", () => {
  test("checkout and the support page (with its own WhatsApp button) skip the floating button", () => {
    assert.match(fab, /if \(!href \|\| path === "\/checkout" \|\| path === "\/support" \|\| pathname\.startsWith\("\/admin"\)\) return null;/);
  });

  test("trailing slashes on /checkout/ and /support/ are normalised before the check", () => {
    assert.match(fab, /const path = pathname\.length > 1 \? pathname\.replace\(/);
  });

  test("the support page keeps its prominent WhatsApp button", () => {
    const support = readFileSync(join(SRC, "routes/support.tsx"), "utf8");
    assert.match(support, /Message MTDGC on WhatsApp/);
  });

  test("phones on product pages still hide the floating button behind the buy bar", () => {
    assert.match(phoneCss, /body:has\(\[data-buy-bar\]\) \[data-whatsapp-fab\] \{\s*display: none;\s*\}/);
  });
});

describe("Sprint 80: content keeps clear of the floating support button", () => {
  test("phones reserve an 80px right gutter on main content and footer where the button shows", () => {
    assert.match(
      phoneCss,
      /body:has\(a\[data-whatsapp-fab\]\):not\(:has\(\[data-buy-bar\]\)\) :is\(#main-content, footer > div\) \{\s*padding-right: 5rem;\s*\}/,
    );
    // 12px edge offset + 48px button + 8px gap = 68px; 5rem (80px) clears it.
    assert.ok(5 * 16 >= 12 + 48 + 8);
  });

  test("tablets and small desktops up to 1279px reserve an 88px right gutter", () => {
    assert.match(tabletCss, /body:has\(a\[data-whatsapp-fab\]\) :is\(#main-content, footer > div\) \{\s*padding-right: 5\.5rem;\s*\}/);
    // 24px edge offset (md:right-6) + 48px button + 8px gap = 80px; 5.5rem (88px) clears it.
    assert.ok(5.5 * 16 >= 24 + 48 + 8);
  });

  test("the gutter only applies where the floating button is rendered", () => {
    assert.equal((css.match(/:is\(#main-content, footer > div\)/g) ?? []).length, 2);
    for (const block of [phoneCss, tabletCss]) {
      for (const rule of block.match(/[^{}]+\{\s*padding-right: 5(?:\.5)?rem;/g) ?? []) {
        assert.match(rule, /body:has\(a\[data-whatsapp-fab\]\)/);
      }
    }
  });

  test("footer bottom clearance above the bottom navigation and floating button is unchanged", () => {
    assert.match(
      phoneCss,
      /body:has\(a\[data-whatsapp-fab\]\):not\(:has\(\[data-buy-bar\]\)\):not\(:has\(\[data-checkout-bar\]\)\) footer \{\s*padding-bottom: calc\(40px \+ env\(safe-area-inset-bottom\)\);\s*\}/,
    );
    assert.match(css, /@media \(max-width: 767px\) \{ body:has\(\.mobile-bottom-nav\) \{ padding-bottom: calc\(76px \+ env\(safe-area-inset-bottom\)\); \} \}/);
  });

  test("the floating button keeps its phone and desktop offsets", () => {
    assert.match(fab, /bottom-\[calc\(84px\+env\(safe-area-inset-bottom\)\)\]/);
    assert.match(fab, /bottom-\[calc\(104px\+env\(safe-area-inset-bottom\)\)\]/);
    assert.match(fab, /md:bottom-6 md:right-6/);
  });
});
