import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  checkPaymentProofFile,
  hasBoundedOrderLineFields,
  isPlausibleOrderNumber,
  MAX_ORDER_LINE_FIELDS,
  PAYMENT_PROOF_EMPTY_MESSAGE,
  PAYMENT_PROOF_INVALID_TYPE_MESSAGE,
  PAYMENT_PROOF_TOO_LARGE_MESSAGE,
} from "./order-input-validation";
import { generateOrderReference } from "./order-reference";
import { customerContactFields } from "./customer-contact-schema";

const orders = readFileSync(new URL("./orders.functions.ts", import.meta.url), "utf8");

function section(start: string, end?: string): string {
  const from = orders.indexOf(start);
  assert.notEqual(from, -1, "missing " + start);
  const to = end ? orders.indexOf(end, from + start.length) : orders.length;
  assert.notEqual(to, -1, "missing " + end);
  return orders.slice(from, to);
}

describe("order line detail bounds", () => {
  test("accepts up to the maximum number of detail fields", () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < MAX_ORDER_LINE_FIELDS; i += 1) fields["Field " + i] = "value";
    assert.equal(hasBoundedOrderLineFields(fields), true);
    assert.equal(hasBoundedOrderLineFields({}), true);
    fields["one too many"] = "value";
    assert.equal(hasBoundedOrderLineFields(fields), false);
  });

  test("rejects missing or non-object field maps", () => {
    assert.equal(hasBoundedOrderLineFields(null), false);
    assert.equal(hasBoundedOrderLineFields(undefined), false);
  });

  test("placeOrder line schema enforces the detail bound and keeps quantity bounds", () => {
    assert.match(orders, /hasBoundedOrderLineFields\(line\.fields\)/);
    assert.match(orders, /quantity: z\.number\(\)\.int\(\)\.min\(1\)\.max\(10\)/);
    assert.match(orders, /lines: z\.array\(lineSchema\)\.min\(1\)\.max\(20\)/);
  });
});

describe("customer contact bounds", () => {
  test("keeps name, phone, email and note length limits", () => {
    assert.equal(customerContactFields.safeParse({ name: "a".repeat(80), phone: "9800000000" }).success, true);
    assert.equal(customerContactFields.safeParse({ name: "a".repeat(81), phone: "9800000000" }).success, false);
    assert.equal(customerContactFields.safeParse({ name: "Sam", email: "a".repeat(110) + "@example.com" }).success, false);
    assert.equal(customerContactFields.safeParse({ name: "Sam", email: "not-an-email" }).success, false);
    assert.equal(customerContactFields.safeParse({ name: "Sam", phone: "1".repeat(25) }).success, false);
    assert.match(orders, /note: z\.string\(\)\.trim\(\)\.max\(500\)\.optional\(\)/);
    assert.match(orders, /recipientName: z\.string\(\)\.trim\(\)\.max\(80\)\.optional\(\)/);
    assert.match(orders, /recipientContact: z\.string\(\)\.trim\(\)\.max\(120\)\.optional\(\)/);
    assert.match(orders, /giftNote: z\.string\(\)\.trim\(\)\.max\(240\)\.optional\(\)/);
    assert.match(orders, /marketJourney: z\.enum\(MARKET_JOURNEYS\)\.optional\(\)/);
  });
});

describe("order number checks", () => {
  test("accepts generated and historical references, case-insensitively", () => {
    const generated = generateOrderReference();
    assert.equal(isPlausibleOrderNumber(generated), true);
    assert.equal(isPlausibleOrderNumber(generated.toLowerCase()), true);
    assert.equal(isPlausibleOrderNumber("  mt123456 "), true);
    assert.equal(isPlausibleOrderNumber("MTD-ABCD"), true);
    assert.equal(isPlausibleOrderNumber("MTDGC-ABCD"), true);
  });

  test("rejects malformed, oversized and non-string values", () => {
    for (const bad of ["", "abc", "MT12345", "123456", "MT" + "G".repeat(32), "<script>", "MT" + "A".repeat(40), null, undefined, 42]) {
      assert.equal(isPlausibleOrderNumber(bad), false, String(bad));
    }
  });

  test("lookup, viewer and payment proof handlers reject malformed references before querying", () => {
    const lookup = section("export const lookupOrder", "export const listMyOrders");
    const viewer = section("export const getOrderForViewer", "export const getPaymentSettings");
    const proof = section("export const submitPaymentProof");
    assert.match(lookup, /if \(!isPlausibleOrderNumber\(orderNumber\)\) return \{ status: "not_found" as const \};/);
    assert.match(viewer, /if \(!isPlausibleOrderNumber\(orderNumber\)\) return \{ status: "locked" as const \};/);
    assert.match(proof, /if \(!isPlausibleOrderNumber\(orderNumber\)\) return \{ ok: false as const, error: "We could not open this order\." \};/);
    for (const handler of [lookup, viewer, proof]) {
      assert.ok(handler.indexOf("isPlausibleOrderNumber(orderNumber)") < handler.indexOf('.from("orders")'));
    }
  });
});

describe("payment proof file checks", () => {
  test("accepts JPG, PNG and WebP screenshots within 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "IMAGE/PNG"]) {
      assert.deepEqual(checkPaymentProofFile({ size: 1024, type }), { ok: true }, type);
    }
    assert.deepEqual(checkPaymentProofFile({ size: 5 * 1024 * 1024, type: "image/png" }), { ok: true });
  });

  test("leaves an empty declared type to the decoder", () => {
    assert.deepEqual(checkPaymentProofFile({ size: 1024, type: "" }), { ok: true });
    assert.deepEqual(checkPaymentProofFile({ size: 1024 }), { ok: true });
  });

  test("rejects empty, oversized and non-image uploads with clear messages", () => {
    assert.deepEqual(checkPaymentProofFile({ size: 0, type: "image/png" }), { ok: false, error: PAYMENT_PROOF_EMPTY_MESSAGE });
    assert.deepEqual(checkPaymentProofFile({ size: 5 * 1024 * 1024 + 1, type: "image/png" }), { ok: false, error: PAYMENT_PROOF_TOO_LARGE_MESSAGE });
    for (const type of ["image/svg+xml", "image/gif", "application/pdf", "text/html"]) {
      assert.deepEqual(checkPaymentProofFile({ size: 1024, type }), { ok: false, error: PAYMENT_PROOF_INVALID_TYPE_MESSAGE }, type);
    }
  });

  test("payment proof storage paths are built server-side from the order id and a random nonce", () => {
    const access = readFileSync(new URL("./order-access.ts", import.meta.url), "utf8");
    assert.ok(access.includes("storagePath: `${order.id}/${nonce}.${extension}`"));
    assert.match(orders, /buildPaymentProofAssociation\(order, rand, normalized\.extension, data\.transactionRef\)/);
    assert.match(orders, /checkPaymentProofFile\(file\)/);
  });
});

describe("safe order-flow errors", () => {
  test("orders.functions never forwards raw database error messages to clients", () => {
    assert.doesNotMatch(orders, /throw new Error\([^)]*\berror\??\.message/);
    assert.doesNotMatch(orders, /error:\s*\w*[eE]rror\??\.message/);
    assert.doesNotMatch(orders, /message:\s*\w*[eE]rror\??\.message/);
    assert.doesNotMatch(orders, /String\(\w*[eE]rror\)/);
  });

  test("database failures map to fixed customer-safe messages", () => {
    assert.match(orders, /if \(error\) throw new Error\("Could not load products"\);/);
    assert.match(orders, /throw new Error\("Could not save order"\);/);
    assert.match(orders, /throw new Error\("Could not save order lines"\);/);
    assert.match(orders, /if \(error\) throw new Error\("We could not load your orders\."\);/);
    assert.match(orders, /if \(up\.error\) return \{ ok: false as const, error: "Upload failed\. Please try again\." \};/);
  });

  test("a failed payment proof record insert is not reported as success", () => {
    const proof = section("export const submitPaymentProof");
    assert.match(proof, /const \{ error: proofInsertError \} = await supabaseAdmin\.from\("payment_proofs"\)\.insert/);
    assert.match(proof, /if \(proofInsertError\) \{/);
  });
});
