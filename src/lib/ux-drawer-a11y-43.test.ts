import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { cartCurrency } from "./checkout-region";
import { formatMoney } from "./format";
import { GIFT_CARD_PRICE_DISCLOSURE } from "./gift-card-pricing";
import {
  cartCurrencyBreakdown,
  keepCurrencyLabel,
  keepLinesInCurrency,
  MIXED_CART_EXPLANATION,
} from "./mixed-cart";
import { audAmountForCopy } from "./payments";
import { headerNotices, listPriceMetaClause, listPriceSentence } from "./trust-copy";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const npr = { sku: "np-1", currency: undefined, priceMinor: 15500, quantity: 1 };
const aud = { sku: "au-1", currency: "AUD" as const, priceMinor: 2000, quantity: 2 };

describe("mixed NPR + AUD cart recovery", () => {
  test("a cart with NPR and AUD lines is detected as mixed", () => {
    assert.equal(cartCurrency([npr, aud]), "mixed");
    assert.equal(cartCurrency([npr]), "NPR");
    assert.equal(cartCurrency([aud]), "AUD");
  });

  test("the breakdown keeps each currency's subtotal separate and never adds them", () => {
    const breakdown = cartCurrencyBreakdown([npr, aud]);
    assert.deepEqual(breakdown, [
      { currency: "NPR", count: 1, subtotalMinor: 15500 },
      { currency: "AUD", count: 2, subtotalMinor: 4000 },
    ]);
    assert.equal(formatMoney(breakdown[0]!.subtotalMinor, "NPR"), "Rs 155");
    assert.equal(formatMoney(breakdown[1]!.subtotalMinor, "AUD"), "A$40.00");
    // The old bug: 15500 + 4000 shown as "Rs 195".
    assert.notEqual(formatMoney(breakdown[0]!.subtotalMinor, "NPR"), "Rs 195");
  });

  test("single-currency carts give one group, and damaged numbers are skipped", () => {
    assert.deepEqual(cartCurrencyBreakdown([npr]), [{ currency: "NPR", count: 1, subtotalMinor: 15500 }]);
    assert.deepEqual(cartCurrencyBreakdown([]), []);
    const damaged = { sku: "x", priceMinor: Number.NaN, quantity: 1 };
    assert.deepEqual(cartCurrencyBreakdown([damaged, aud]), [
      { currency: "NPR", count: 0, subtotalMinor: 0 },
      { currency: "AUD", count: 2, subtotalMinor: 4000 },
    ]);
  });

  test("keepLinesInCurrency keeps only the chosen currency", () => {
    assert.deepEqual(keepLinesInCurrency([npr, aud], "NPR"), [npr]);
    assert.deepEqual(keepLinesInCurrency([npr, aud], "AUD"), [aud]);
    assert.equal(cartCurrency(keepLinesInCurrency([npr, aud], "AUD")), "AUD");
  });

  test("recovery button labels name the region and currency", () => {
    assert.equal(keepCurrencyLabel("NPR"), "Keep Nepal (NPR) items");
    assert.equal(keepCurrencyLabel("AUD"), "Keep Australia (AUD) items");
    assert.match(MIXED_CART_EXPLANATION, /one currency/);
  });

  test("the cart provider exposes keepCurrency and the three cart surfaces use the recovery panel", () => {
    assert.match(read("src/lib/cart.ts"), /keepCurrency: \(currency: PaymentCurrency\) => void;/);
    assert.match(read("src/components/cart-provider.tsx"), /keepLinesInCurrency\(current, currency\)/);
    for (const file of ["src/components/cart-drawer.tsx", "src/routes/cart.tsx", "src/routes/checkout.tsx"]) {
      assert.match(read(file), /<MixedCartRecovery/, file);
    }
  });

  test("checkout never shows one combined total or Rs labels for a mixed cart", () => {
    const checkout = read("src/routes/checkout.tsx");
    assert.match(checkout, /const mixedCart = !placed && cartCur === "mixed";/);
    assert.equal((checkout.match(/mixedCart \? MIXED_TOTAL_LABEL : money\(totalMinor\)/g) ?? []).length, 3);
    assert.match(checkout, /placed \? money\(minor\) : formatMoney\(minor, lineCurrency\(line\)\)/);
    assert.doesNotMatch(checkout, /money\(line\.priceMinor/);
  });
});

describe("PayID and AUD copy", () => {
  test("the copied AUD amount is a plain two-decimal number", () => {
    assert.equal(audAmountForCopy(4000), "40.00");
    assert.equal(audAmountForCopy(1550), "15.50");
    assert.equal(audAmountForCopy(0), "0.00");
  });

  test("PayID rows wrap long values and copy buttons are named", () => {
    const payid = read("src/components/payid-instructions.tsx");
    assert.match(payid, /break-all/);
    // The copy button moved into the shared CopyButton component, which PayID rows must use.
    const copyButton = read("src/components/copy-button.tsx");
    assert.match(payid, /import \{ CopyButton \} from "@\/components\/copy-button"/);
    assert.match(payid, /<CopyButton label=\{label\} value=\{copyValue\} \/>/);
    assert.match(copyButton, /aria-label=\{\x60Copy \$\{label\}\x60\}/);
    assert.match(copyButton, /role="status" aria-live="polite"/);
    assert.match(copyButton, /min-h-11 min-w-11/);
    assert.match(copyButton, /copyTextSafely\(/);
    assert.doesNotMatch(payid + copyButton, /navigator\.clipboard|execCommand/);
    assert.match(payid, /label="Order number \(reference\)"/);
  });

  test("header notices and list copy follow the PayID setting", () => {
    assert.ok(headerNotices(true).some((n) => /AUD by PayID/.test(n)));
    assert.ok(!headerNotices(true).some((n) => /You pay in NPR/.test(n)));
    assert.ok(headerNotices(false).some((n) => /You pay in NPR/.test(n)));
    assert.match(listPriceSentence(true), /AUD/);
    assert.equal(listPriceSentence(false), "Prices are in Nepalese rupees.");
    assert.match(listPriceMetaClause(true), /PayID/);
    assert.equal(listPriceMetaClause(false), "Prices in NPR, with an approximate AUD conversion.");
  });

  test("the gift card price note does not claim the selling price is always in NPR", () => {
    assert.doesNotMatch(GIFT_CARD_PRICE_DISCLOSURE, /amount in NPR/i);
    assert.match(GIFT_CARD_PRICE_DISCLOSURE, /selling price/);
  });

  test("storefront list pages no longer hard-code NPR-only price copy", () => {
    for (const file of ["src/components/site-header.tsx", "src/routes/catalog.tsx", "src/routes/products.index.tsx", "src/routes/deals.tsx"]) {
      const source = read(file);
      assert.doesNotMatch(source, /You pay in NPR\./, file);
      assert.doesNotMatch(source, /Prices are in Nepalese rupees\./, file);
      assert.doesNotMatch(source, /Prices in NPR, with an Australian dollar guide\./, file);
      if (/Prices stay in NPR/.test(source)) assert.match(source, /isPayIdEnabled\(\)/, file);
    }
  });
});

describe("storefront drawer and keyboard accessibility guardrails", () => {
  test("the cart drawer is a modal dialog with Escape close, focus trap, focus return and scroll lock", () => {
    const drawer = read("src/components/cart-drawer.tsx");
    assert.match(drawer, /role="dialog"/);
    assert.match(drawer, /aria-modal="true"/);
    assert.match(drawer, /aria-label="Shopping cart"/);
    assert.match(drawer, /event\.key === "Escape"/);
    assert.match(drawer, /returnFocusRef\.current\?\.focus\(\)/);
    assert.match(drawer, /body\.style\.overflow = "hidden";/);
    assert.match(drawer, /body\.style\.overflow = previousOverflow;/);
    assert.match(drawer, /aria-label="Close cart"/);
  });

  test("the mobile menu is named Menu, and returns focus to its trigger", () => {
    const header = read("src/components/site-header.tsx");
    assert.match(header, /<SheetTitle className="sr-only">Menu<\/SheetTitle>/);
    assert.match(header, /menuTriggerRef\.current\?\.focus\(\)/);
    assert.match(header, /aria-label="Open menu"/);
    assert.match(header, /aria-label="Close menu"/);
  });

  test("AU-to-Nepal gift recipient inputs do not autofill the buyer's own details", () => {
    const checkout = read("src/routes/checkout.tsx");
    const name = checkout.slice(checkout.indexOf('aria("co-recipient-name")'), checkout.indexOf('aria("co-recipient-name")') + 300);
    const contact = checkout.slice(checkout.indexOf('aria("co-recipient-contact")'), checkout.indexOf('aria("co-recipient-contact")') + 320);
    assert.match(name, /autoComplete="off"/);
    assert.match(contact, /autoComplete="off"/);
    assert.match(contact, /spellCheck=\{false\}/);
  });

  test("icon-only buttons in storefront components have an accessible name", () => {
    const files = [
      ...walk(join(ROOT, "src/components")).filter((f) => f.endsWith(".tsx") && !f.includes("/admin/") && !f.includes("/ui/")),
      ...walk(join(ROOT, "src/routes")).filter((f) => f.endsWith(".tsx") && !f.includes("_authenticated") && !f.includes("/admin")),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const re = /<(button|Button)\b([^>]*?)>([\s\S]*?)<\/\1>/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(source))) {
        const attrs = match[2] ?? "";
        const inner = match[3] ?? "";
        const iconOnly = /size="icon"|size-icon/.test(attrs);
        if (!iconOnly) continue;
        const named = /aria-label=|aria-labelledby=|title=/.test(attrs);
        const text = inner
          .replace(/<[^>]*>/g, " ")
          .replace(/\{[^}]*\}/g, " ")
          .trim();
        const srOnly = /sr-only/.test(inner);
        if (!named && !text && !srOnly) offenders.push(file.replace(ROOT, "") + ": " + match[0].slice(0, 80));
      }
    }
    assert.deepEqual(offenders, []);
  });
});
