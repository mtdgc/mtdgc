import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  normalizeOrderReferenceInput,
  ORDER_REFERENCE_RAW_MAX_LENGTH,
  orderReferenceInput,
} from "./order-input-validation";
import { generateOrderReference, normalizeOrderReference } from "./order-reference";

const orders = readFileSync(new URL("./orders.functions.ts", import.meta.url), "utf8");

function section(start: string, end?: string): string {
  const from = orders.indexOf(start);
  assert.notEqual(from, -1, "missing " + start);
  const to = end ? orders.indexOf(end, from + start.length) : orders.length;
  assert.notEqual(to, -1, "missing " + end);
  return orders.slice(from, to);
}

const generated = "MT" + "A1B2C3D4".repeat(4);

describe("server-side order reference normalization", () => {
  test("strips a leading # and uppercases lowercase references", () => {
    assert.equal(normalizeOrderReferenceInput("#mt-1234"), null, "MT-1234 is not a supported format");
    assert.equal(normalizeOrderReferenceInput("#mt123456"), "MT123456");
    assert.equal(normalizeOrderReferenceInput("#" + generated.toLowerCase()), generated);
    assert.equal(normalizeOrderReferenceInput("##mtdgc-abcd"), "MTDGC-ABCD");
  });

  test("removes surrounding and inner whitespace, including non-breaking spaces", () => {
    assert.equal(normalizeOrderReferenceInput("  mt123456  "), "MT123456");
    assert.equal(normalizeOrderReferenceInput("\t mt 123456 \n"), "MT123456");
    assert.equal(normalizeOrderReferenceInput("\u00a0#\u00a0" + generated.toLowerCase() + "\u00a0"), generated);
    assert.equal(normalizeOrderReferenceInput("  #mtd-abcd  "), "MTD-ABCD");
  });

  test("folds full-width characters and a full-width leading hash", () => {
    const fullWidth = generated.replace(/[A-Z0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
    assert.equal(normalizeOrderReferenceInput(fullWidth), generated);
    assert.equal(normalizeOrderReferenceInput("\uff03\uff4d\uff54123456"), "MT123456");
    assert.equal(normalizeOrderReferenceInput("\uff4d\uff54\uff11\uff12\uff13\uff14\uff15\uff16"), "MT123456");
  });

  test("keeps already valid references unchanged", () => {
    for (const reference of [generateOrderReference(), "MT123456", "MTD-ABCD", "MTDGC-ABCD"]) {
      assert.equal(normalizeOrderReferenceInput(reference), reference);
      assert.equal(orderReferenceInput.parse(reference), reference);
    }
  });

  test("matches the client-side /track-order normalization", () => {
    for (const raw of ["#mt-1234", "  mt123456  ", "\uff03mt123456", "mtdgc-abcd"]) {
      assert.equal(orderReferenceInput.parse(raw), normalizeOrderReference(raw));
    }
  });

  test("rejects invalid, oversized and non-string references", () => {
    for (const bad of ["", "   ", "####", "123456", "MT12345", "MT" + "G".repeat(32), "<script>", "MT123456%", "MT 12'34"]) {
      assert.equal(normalizeOrderReferenceInput(bad), null, JSON.stringify(bad));
    }
    assert.equal(normalizeOrderReferenceInput("MT123456".padEnd(ORDER_REFERENCE_RAW_MAX_LENGTH + 1, " ")), null);
    assert.equal(orderReferenceInput.safeParse("x".repeat(ORDER_REFERENCE_RAW_MAX_LENGTH + 1)).success, false);
    for (const bad of [undefined, null, 12345678, {}, ["MT123456"]]) {
      assert.equal(normalizeOrderReferenceInput(bad), null, String(bad));
    }
  });

  test("accepts a padded valid reference whose raw length exceeds the old 40 character cap", () => {
    const padded = "   #" + generated + "   ";
    assert.ok(padded.length > 40);
    assert.equal(normalizeOrderReferenceInput(padded), generated);
  });

  test("lookup, viewer and payment-proof server functions normalize before the plausibility check", () => {
    const lookup = section("export const lookupOrder", "export const getOrderForViewer");
    const viewer = section("export const getOrderForViewer", "export const getPaymentSettings");
    const proof = section("export const submitPaymentProof");
    for (const handler of [lookup, viewer, proof]) {
      assert.match(handler, /orderNumber: orderReferenceInput,/);
      assert.match(handler, /const orderNumber = normalizeOrderReference\(data\.orderNumber\);/);
      assert.ok(handler.indexOf("normalizeOrderReference(data.orderNumber)") < handler.indexOf("isPlausibleOrderNumber(orderNumber)"));
      assert.ok(handler.indexOf("isPlausibleOrderNumber(orderNumber)") < handler.indexOf('.from("orders")'));
      assert.doesNotMatch(handler, /orderNumber: z\.string\(\)\.trim\(\)\.min\(4\)\.max\(40\)/);
    }
  });
});
