import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { calculateCartTotals, type CartLine } from "./cart";
import { WHATSAPP_NUMBER, whatsappLink } from "./format";
import { decimalTextToMinorUnits, roundMoney2 } from "./money";
import { validateDisputeInput } from "./order-tracking";
import { parseVariantDraft } from "./product-admin-form";
import { calculateVariantEconomics } from "./unit-economics";

/**
 * Sprint 39 guardrails: external link security (target=_blank rel, window.open features),
 * WhatsApp URL hygiene, and pricing / cart / order / unit-economics arithmetic.
 */

const SRC = join(import.meta.dirname, "..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const sourceFiles = walk(SRC).map((file) => ({ file: relative(SRC, file), source: readFileSync(file, "utf8") }));

/** Return the full JSX opening tag starting at index, respecting braces and quoted strings. */
function openingTag(source: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    else if (ch === ">" && depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

const BLANK_TARGET = /\btarget=(?:"_blank"|'_blank'|\{\s*["'`]_blank["'`]\s*\})/;
const REL_LITERAL = /\brel=(?:"([^"]*)"|'([^']*)'|\{\s*["'`]([^"'`]*)["'`]\s*\})/;

function relTokens(tag: string): string[] | "dynamic" {
  const literal = tag.match(REL_LITERAL);
  if (literal) return (literal[1] ?? literal[2] ?? literal[3] ?? "").split(/\s+/).filter(Boolean);
  if (/\brel=/.test(tag)) return "dynamic";
  return [];
}

function blankLinkOffenders(file: string, source: string): { checked: number; offenders: string[] } {
  const offenders: string[] = [];
  let checked = 0;
  for (const match of source.matchAll(/<(?:a|Link|area)\b/g)) {
    const tag = openingTag(source, match.index);
    if (!BLANK_TARGET.test(tag)) continue;
    checked += 1;
    const tokens = relTokens(tag);
    if (tokens === "dynamic" || !tokens.includes("noopener") || !tokens.includes("noreferrer")) {
      offenders.push(file + ": " + tag.replace(/\s+/g, " "));
    }
  }
  return { checked, offenders };
}

describe("external link security", () => {
  test("every target=_blank anchor in src has rel with noopener and noreferrer", () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const { file, source } of sourceFiles) {
      const result = blankLinkOffenders(file, source);
      checked += result.checked;
      offenders.push(...result.offenders);
    }
    assert.ok(checked >= 10, "expected to find the storefront target=_blank links, found " + checked);
    assert.deepEqual(offenders, []);
  });

  test("every window.open call passes noopener and noreferrer features", () => {
    const offenders: string[] = [];
    for (const { file, source } of sourceFiles) {
      for (const match of source.matchAll(/window\.open\(([^)]*)\)/g)) {
        const args = match[1] ?? "";
        if (!/noopener/.test(args) || !/noreferrer/.test(args)) offenders.push(file + ": " + match[0]);
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("the scanner flags links missing noopener or noreferrer and accepts safe ones", () => {
    const missing = blankLinkOffenders("x.tsx", '<a\n href={x}\n target="_blank"\n rel="noopener"\n>text</a>');
    assert.equal(missing.checked, 1);
    assert.equal(missing.offenders.length, 1);
    const none = blankLinkOffenders("x.tsx", '<a href="https://example.com" target="_blank">text</a>');
    assert.equal(none.offenders.length, 1);
    const dynamic = blankLinkOffenders("x.tsx", "<a href={u} target={'_blank'} rel={rel}>text</a>");
    assert.equal(dynamic.offenders.length, 1);
    const good = blankLinkOffenders("x.tsx", '<a href={x > 1 ? a : b} target="_blank" rel="noopener noreferrer">t</a>');
    assert.deepEqual(good, { checked: 1, offenders: [] });
    const sameTab = blankLinkOffenders("x.tsx", '<a href="/support">Support</a>');
    assert.equal(sameTab.checked, 0);
  });
});

describe("WhatsApp URL hygiene", () => {
  test("the support number is the verified MTDGC number", () => {
    assert.equal(WHATSAPP_NUMBER, "9779740204403");
  });

  test("whatsappLink builds a clean wa.me URL and percent-encodes the prefilled text", () => {
    assert.equal(whatsappLink(), "https://wa.me/9779740204403");
    const message = "Hi MTDGC, I need help with order MTD-1234 & more? #x";
    const url = whatsappLink(message)!;
    assert.equal(url, "https://wa.me/9779740204403?text=" + encodeURIComponent(message));
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("text"), message);
    assert.deepEqual([...parsed.searchParams.keys()], ["text"]);
    assert.equal(whatsappLink(""), "https://wa.me/9779740204403");
  });

  test("every wa.me reference in src goes through the verified support number", () => {
    const offenders: string[] = [];
    for (const { file, source } of sourceFiles) {
      for (const match of source.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\/?\?phone=)([^"'`\s)&]*)/gi)) {
        const target = match[1] ?? "";
        if (target !== "9779740204403" && target !== "${WHATSAPP_NUMBER}") offenders.push(file + ": " + match[0]);
      }
    }
    assert.deepEqual(offenders, []);
    const format = sourceFiles.find((f) => f.file === "lib/format.ts")!.source;
    assert.match(format, /\?text=\$\{encodeURIComponent\(message\)\}/);
  });

  test("WhatsApp prefilled messages only carry an order number or product name, never tokens, emails or phones", () => {
    const calls: string[] = [];
    for (const { file, source } of sourceFiles) {
      if (file === "lib/format.ts") continue;
      for (const match of source.matchAll(/whatsappLink\((.*)\)!?\}?/g)) {
        const arg = match[1] ?? "";
        calls.push(file + ": " + arg);
        assert.doesNotMatch(arg, /token|email|phone|contact|access|hash|address|fields|recipient/i, file + ": " + arg);
      }
    }
    assert.ok(calls.length >= 8, "expected WhatsApp link call sites, found " + calls.length);
  });
});

describe("money rounding", () => {
  test("roundMoney2 rounds half away from zero on the written decimal, unlike Math.round(v * 100) / 100", () => {
    assert.equal(Math.round(1.005 * 100) / 100, 1); // documents the float drift being fixed
    assert.equal(roundMoney2(1.005), 1.01);
    assert.equal(roundMoney2(0.145), 0.15);
    assert.equal(roundMoney2(8.165), 8.17);
    assert.equal(roundMoney2(1.255), 1.26);
    assert.equal(roundMoney2(2.675), 2.68);
    assert.equal(roundMoney2(35.855), 35.86);
    assert.equal(roundMoney2(4.475), 4.48);
    assert.equal(roundMoney2(9.995), 10);
    assert.equal(roundMoney2(0.1 + 0.2), 0.3);
    assert.equal(roundMoney2(-1.005), -1.01);
    assert.equal(roundMoney2(123456.785), 123456.79);
  });

  test("roundMoney2 leaves exact 2-decimal values, zero, and non-finite values unchanged", () => {
    for (let cents = 0; cents <= 200000; cents += 7) assert.equal(roundMoney2(cents / 100), cents / 100);
    assert.equal(roundMoney2(0), 0);
    assert.ok(Object.is(roundMoney2(-0.001), 0));
    assert.ok(Object.is(roundMoney2(-0), 0));
    assert.equal(roundMoney2(1e21), 1e21);
    assert.ok(Number.isNaN(roundMoney2(Number.NaN)));
    assert.equal(roundMoney2(Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  });

  test("roundMoney2 matches decimal half-up for every 3-decimal value up to 1000", () => {
    for (let n = 0; n <= 1000000; n += 1) {
      const value = Number((n / 1000).toFixed(3));
      const expected = (Math.floor(n / 10) + (n % 10 >= 5 ? 1 : 0)) / 100;
      if (roundMoney2(value) !== expected) assert.fail(value + " rounded to " + roundMoney2(value) + ", expected " + expected);
    }
  });

  test("decimalTextToMinorUnits converts typed prices to integer minor units without drift", () => {
    assert.equal(decimalTextToMinorUnits("1.005"), 101);
    assert.equal(decimalTextToMinorUnits("0.145"), 15);
    assert.equal(decimalTextToMinorUnits("8.165"), 817);
    assert.equal(decimalTextToMinorUnits("1250.5"), 125050);
    assert.equal(decimalTextToMinorUnits(".5"), 50);
    assert.equal(decimalTextToMinorUnits("19.99"), 1999);
    for (const bad of ["", "abc", "-1", "1e3", "1,250", "Infinity", "NaN"]) {
      assert.equal(decimalTextToMinorUnits(bad), null, bad);
    }
  });

  test("admin option prices and CSV imports store the correctly rounded minor price", () => {
    const draft = (price: string) => parseVariantDraft({ sku: "SKU-TEST", name: "60 UC", price, stock: "", sort_order: "" }, "pubg");
    const priceOf = (price: string) => {
      const result = draft(price);
      assert.ok(result.ok, price);
      return result.value.price_minor;
    };
    assert.equal(priceOf("1.005"), 101);
    assert.equal(priceOf("8.165"), 817);
    assert.equal(priceOf("0.145"), 15);
    assert.equal(priceOf("1,250.50"), 125050);
    assert.equal(priceOf("165"), 16500);
    assert.equal(draft("-1").ok, false);
    assert.equal(draft("abc").ok, false);
  });

  test("dispute refund amounts round half up to 2 decimals", () => {
    const refund = (refundAmount: number) => {
      const result = validateDisputeInput({ disputeType: "refund_request", reason: "Customer asked for a refund", refundAmount });
      assert.ok(result.ok, String(refundAmount));
      return result.value.refundAmount;
    };
    assert.equal(refund(1.005), 1.01);
    assert.equal(refund(8.165), 8.17);
    assert.equal(refund(1500.5), 1500.5);
    assert.equal(refund(0), 0);
  });
});

const line = (sku: string, priceMinor: number, quantity: number): CartLine => ({
  sku,
  productSlug: "pubg-mobile-uc",
  productName: "PUBG Mobile UC",
  variantName: "60 UC",
  priceMinor,
  image: null,
  quantity,
});

describe("cart and order arithmetic", () => {
  test("cart subtotal is an exact integer minor-unit sum equal to the server order total", () => {
    const lines = [line("A", 1999, 3), line("B", 10, 7), line("C", 20, 1), line("D", 16550, 2)];
    const { count, subtotalMinor } = calculateCartTotals(lines);
    // Server: line_total_minor = price_minor * quantity, subtotal_minor = total_minor = sum of line totals.
    const serverTotal = lines.reduce((sum, l) => sum + l.priceMinor * l.quantity, 0);
    assert.equal(subtotalMinor, serverTotal);
    assert.equal(subtotalMinor, 1999 * 3 + 70 + 20 + 33100);
    assert.equal(count, 13);
    assert.ok(Number.isSafeInteger(subtotalMinor));
  });

  test("cart totals skip NaN, Infinity, negative, zero, and fractional prices or quantities", () => {
    const good = line("OK", 16500, 2);
    const bad = [
      line("NAN", Number.NaN, 1),
      line("INF", Number.POSITIVE_INFINITY, 1),
      line("NEG", -500, 1),
      line("ZERO", 0, 1),
      line("FRAC", 12.5, 1),
      line("QNAN", 100, Number.NaN),
      line("QNEG", 100, -2),
      line("QZERO", 100, 0),
      line("QFRAC", 100, 1.5),
    ];
    assert.deepEqual(calculateCartTotals([good, ...bad]), { count: 2, subtotalMinor: 33000 });
    assert.deepEqual(calculateCartTotals(bad), { count: 0, subtotalMinor: 0 });
    assert.deepEqual(calculateCartTotals([]), { count: 0, subtotalMinor: 0 });
  });

  test("cart totals never exceed the safe integer range", () => {
    const lines = [line("A", Number.MAX_SAFE_INTEGER - 5, 1), line("B", 10, 1)];
    const totals = calculateCartTotals(lines);
    assert.ok(Number.isSafeInteger(totals.subtotalMinor));
    assert.deepEqual(totals, { count: 1, subtotalMinor: Number.MAX_SAFE_INTEGER - 5 });
  });
});

describe("unit economics arithmetic", () => {
  const base = {
    sellPriceNpr: 1000,
    costAmount: 500,
    costCurrency: "NPR" as const,
    fxRateToNpr: 1,
    fxBufferPct: 2,
    paymentFeePct: 0,
    fixedFeeNpr: 0,
  };

  const finiteOnly = (result: object) => {
    for (const value of Object.values(result)) {
      if (typeof value === "number") assert.ok(Number.isFinite(value));
    }
  };

  test("margin amounts round half up on the written decimal", () => {
    const result = calculateVariantEconomics({ ...base, sellPriceNpr: 100, costAmount: 1.005 });
    assert.equal(result.baseCostNpr, 1.01);
    const fee = calculateVariantEconomics({ ...base, sellPriceNpr: 816.5, costAmount: 100, paymentFeePct: 1 });
    assert.equal(fee.paymentFeeNpr, 8.17);
  });

  test("normal margins stay finite, rounded to 2 decimals, and consistent", () => {
    const result = calculateVariantEconomics({ ...base, sellPriceAud: 10, audToNprRate: 90, paymentFeePct: 1.5 });
    assert.equal(result.baseCostNpr, 500);
    assert.equal(result.fxBufferedCostNpr, 510);
    assert.equal(result.paymentFeeNpr, 15);
    assert.equal(result.totalCostNpr, 525);
    assert.equal(result.netMarginNpr, 475);
    assert.equal(result.netMarginPct, 47.5);
    assert.equal(result.status, "healthy");
    assert.ok(result.audSummary);
    finiteOnly(result);
    finiteOnly(result.audSummary!);
  });

  test("overflowing costs or fees report missing instead of Infinity, NaN, or a false negative margin", () => {
    const costOverflow = calculateVariantEconomics({ ...base, costAmount: 1e308, costCurrency: "USD", fxRateToNpr: 1e308 });
    assert.equal(costOverflow.status, "missing");
    assert.equal(costOverflow.netMarginNpr, null);
    const feeOverflow = calculateVariantEconomics({ ...base, sellPriceNpr: 1e308, paymentFeePct: 1e308 });
    assert.equal(feeOverflow.status, "missing");
    assert.equal(feeOverflow.sellPriceNpr, 1e308);
    assert.equal(feeOverflow.totalCostNpr, null);
    finiteOnly(costOverflow);
    finiteOnly(feeOverflow);
  });

  test("negative, NaN, and missing costs or sell prices never produce NaN or negative zero", () => {
    const missing = calculateVariantEconomics({ ...base, costAmount: -5 });
    assert.equal(missing.status, "missing");
    const nanCost = calculateVariantEconomics({ ...base, costAmount: Number.NaN });
    assert.equal(nanCost.status, "missing");
    const negSell = calculateVariantEconomics({ ...base, sellPriceNpr: -100 });
    assert.equal(negSell.sellPriceNpr, 0);
    const negZero = calculateVariantEconomics({ ...base, sellPriceNpr: -0, costAmount: 0, fxBufferPct: 0 });
    assert.ok(!Object.is(negZero.sellPriceNpr, -0));
    assert.ok(!Object.is(negZero.netMarginNpr, -0));
    for (const result of [missing, nanCost, negSell, negZero]) finiteOnly(result);
  });
});
