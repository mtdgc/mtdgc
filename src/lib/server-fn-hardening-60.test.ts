import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { z } from "zod";

import { customerText } from "./customer-text";

/**
 * Sprint 60: server function hardening.
 *
 * - Reads (including the admin role check and reads that run before a write) are bounded by withDbTimeout
 *   and pass the timeout signal, while write statements are never wrapped or aborted.
 * - Failed admin reads are reported as safe failures, never masked as empty, already reviewed or not found.
 * - Stored catalog text (products, options, categories) is cleaned of control, zero-width and bidi characters,
 *   with minimum lengths applied to the cleaned text.
 * - stock_quantity and expectedPriceMinor have upper bounds.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const adminSource = read("./admin.functions.ts");
const ordersSource = read("./orders.functions.ts");

/** Source of one top-level declaration, from its start marker up to the next top-level declaration. */
function block(source: string, start: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, "missing declaration: " + start);
  const rest = source.slice(from + start.length);
  const next = rest.search(/\n(?:export const \w+ = createServerFn|(?:async )?function \w+|const \w+ = |export (?:type|interface|const) \w+|type \w+ = )/);
  return start + (next >= 0 ? rest.slice(0, next) : rest);
}

const ZWSP = "\u200b";
const BOM = "\ufeff";
const RLO = "\u202e";
const LRI = "\u2066";
const NUL = "\u0000";
const ZWNJ = "\u200c";

describe("reads are bounded while writes stay unaborted", () => {
  test("the shared admin role check is bounded and abortable, and still fails closed", () => {
    const guard = block(adminSource, "async function assertAdmin");
    assert.match(guard, /await withDbTimeout\(\(signal\) =>\s*context\.supabase\.rpc\("has_role", \{ _user_id: context\.userId, _role: "admin" \}\)\.abortSignal\(signal\)/);
    assert.match(guard, /if \(!isAdminRoleConfirmed\(data, error\)\) throw new Error\("Admin access required"\);/);
  });

  const adminPreWriteReads: Array<[string, RegExp[]]> = [
    ["export const updateOrderStatus", [
      /withDbTimeout\(\(signal\) => context\.supabase\.from\("orders"\)\.select\("id, total_minor, status"\)\.eq\("id", data\.id\)\.abortSignal\(signal\)\.maybeSingle\(\)\)/,
      /withDbTimeout\(\(signal\) => context\.supabase\.from\("payment_proofs"\)\.select\([^)]*\)\.eq\("order_id", data\.id\)\.abortSignal\(signal\)\)/,
    ]],
    ["export const saveProduct", [/withDbTimeout\(\(signal\) => context\.supabase\.from\("products"\)\.select\("currency"\)\.eq\("id", id\)\.abortSignal\(signal\)\.maybeSingle\(\)\)/]],
    ["export const saveVariant", [/withDbTimeout\(\(signal\) => context\.supabase\.from\("products"\)\.select\("currency"\)\.eq\("id", data\.product_id\)\.abortSignal\(signal\)\.maybeSingle\(\)\)/]],
    ["export const reviewPayment", [
      /withDbTimeout\(\(signal\) => supabaseAdmin\.from\("payment_proofs"\)\.select\("id, order_id, status, transaction_ref"\)\.eq\("id", data\.proofId\)\.abortSignal\(signal\)\.maybeSingle\(\)\)/,
      /withDbTimeout\(\(signal\) => supabaseAdmin\.from\("payment_proofs"\)\.select\("order_id, transaction_ref"\)\.order\("id"\)\.range\(offset, offset \+ 499\)\.abortSignal\(signal\)\)/,
    ]],
    ["async function allValues", [/withDbTimeout\(\(signal\) => supabase\.from\(table\)\.select\(column\)\.range\(offset, offset \+ 999\)\.abortSignal\(signal\)\)/]],
    ["export const duplicateProducts", [
      /withDbTimeout\(\(signal\) => context\.supabase\.from\("products"\)\.select\("\*"\)\.eq\("id", id\)\.abortSignal\(signal\)\.maybeSingle\(\)\)/,
      /withDbTimeout\(\(signal\) => context\.supabase\.from\("product_variants"\)\.select\("\*"\)\.eq\("product_id", id\)\.abortSignal\(signal\)\)/,
    ]],
    ["export const createOrderDispute", [/await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("orders"\)[\s\S]*?\.abortSignal\(signal\)\s*\.maybeSingle\(\)\)/]],
    ["export const updateOrderDispute", [/await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("order_disputes"\)[\s\S]*?\.abortSignal\(signal\)\s*\.maybeSingle\(\)\)/]],
  ];

  test("admin reads that run before a write are bounded and abortable", () => {
    for (const [start, patterns] of adminPreWriteReads) {
      const source = block(adminSource, start);
      for (const pattern of patterns) assert.match(source, pattern, start);
    }
  });

  test("placeOrder reads (throttle count, bearer check, variant lookup) are bounded", () => {
    const save = block(ordersSource, "async function saveOrder");
    assert.match(save, /await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("order_lookup_attempts"\)\s*\.select\("id", \{ count: "exact", head: true \}\)[\s\S]*?\.abortSignal\(signal\)\)\.catch\(/);
    assert.match(save, /await withDbTimeout\(\(\) => supabaseAdmin\.auth\.getUser\(data\.bearer\)\)\.catch\(\(\) => null\)/);
    assert.match(save, /await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("product_variants"\)[\s\S]*?\.in\("sku", skus\)\s*\.abortSignal\(signal\)\)/);
  });

  test("payment proof submission reads (order, bearer check, throttle count, latest proof) are bounded", () => {
    const proof = block(ordersSource, "async function savePaymentProof");
    assert.match(proof, /await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("orders"\)[\s\S]*?\.abortSignal\(signal\)\s*\.maybeSingle\(\)\)/);
    assert.match(proof, /await withDbTimeout\(\(\) => supabaseAdmin\.auth\.getUser\(data\.bearer\)\)/);
    assert.match(proof, /await withDbTimeout\(\(signal\) => supabaseAdmin\s*\.from\("order_lookup_attempts"\)[\s\S]*?\.abortSignal\(signal\)\)/);
    assert.match(proof, /await withDbTimeout\(\(signal\) => supabaseAdmin\.from\("payment_proofs"\)\.select\("resubmit_requested"\)[^\n]*\.abortSignal\(signal\)\.maybeSingle\(\)\)/);
  });

  test("query builders finished later still pass the timeout signal", () => {
    // Dashboard, audit log and dispute list queries are built in steps, then awaited inside withDbTimeout with the signal.
    assert.match(adminSource, /\.range\(offset, offset \+ 499\)\.abortSignal\(signal\);\n\s*if \(since\) query = query\.gte/);
    assert.match(adminSource, /const auditQuery = query;\s*const \{ data: rows, count, error \} = await withDbTimeout\(\(signal\) => auditQuery\.abortSignal\(signal\)\);/);
    assert.match(adminSource, /const disputeQuery = query;\s*const \{ data: disputeRows, error: disputeError \} = await withDbTimeout\(\(signal\) => disputeQuery\.abortSignal\(signal\)\);/);
  });

  test("write statements are never wrapped in withDbTimeout or given the timeout signal", () => {
    const writeCall = /\.(insert|update|upsert|delete|upload|remove)\(/;
    for (const [name, source] of [["admin.functions.ts", adminSource], ["orders.functions.ts", ordersSource], ["admin-audit.ts", read("./admin-audit.ts")]] as const) {
      for (const statement of source.split(/;\s*\n/)) {
        if (!writeCall.test(statement)) continue;
        assert.doesNotMatch(statement, /withDbTimeout\(/, name + " wraps a write: " + statement.trim().slice(0, 140));
        assert.doesNotMatch(statement, /\.abortSignal\(/, name + " aborts a write: " + statement.trim().slice(0, 140));
      }
    }
  });
});

describe("failed admin reads are not masked", () => {
  test("listPaymentsToVerify reports a failed proof read as unavailable, not as missing proofs", () => {
    const list = block(adminSource, "export const listPaymentsToVerify");
    assert.match(list, /const \{ data: proofRows, error: proofsError \} = await withDbTimeout\(/);
    assert.match(list, /if \(proofsError \|\| !proofRows\) throw new Error\("Could not load payments to verify"\);/);
    assert.doesNotMatch(list, /abortSignal\(signal\)\)\)\.data \?\? \[\]/);
  });

  test("reviewPayment reports a failed proof read as unavailable, not as already reviewed", () => {
    const review = block(adminSource, "export const reviewPayment");
    const readAt = review.indexOf("error: proofReadError");
    const failAt = review.indexOf('if (proofReadError) throw new Error("Could not load payments to verify");');
    const reviewedAt = review.indexOf('throw new Error("This proof has already been reviewed")');
    assert.ok(readAt >= 0 && failAt > readAt && reviewedAt > failAt);
  });

  test("duplicateProducts reports a failed product read as a read failure, not as Product not found", () => {
    const dup = block(adminSource, "export const duplicateProducts");
    const failAt = dup.indexOf('if (productError) { results.push({ id, name: id, ok: false, message: "Could not read the product" }); continue; }');
    const missingAt = dup.indexOf('message: "Product not found"');
    assert.ok(failAt >= 0 && missingAt > failAt);
  });

  test("the new admin failure messages are plain and name no database or configuration details", () => {
    for (const message of ["Could not load payments to verify", "Could not read the product"]) {
      assert.doesNotMatch(message, /supabase|postgres|constraint|stack|http|key|relation|column/i);
    }
  });
});

describe("stored catalog text is cleaned", () => {
  test("product, option and category text fields use the cleaning admin text helpers", () => {
    const product = block(adminSource, "const productSchema");
    for (const field of [
      "name: adminText(120, 2)", "brand: adminText(80, 1)", "summary: adminText(300, 1)",
      "description: adminText(4000, 1, { multiline: true })", "region: adminText(40, 1)", "platform: adminNullableText(60)",
      "delivery_method: adminText(120, 1)", "delivery_time: adminText(120, 1)", "requirements: z.array(adminText(60, 1)).max(8)",
      "seo_title: adminText(70, 1)", "seo_description: adminText(170, 1)",
      "redemption_instructions: adminNullableText(2000, { multiline: true }).optional()", "refund_eligibility: adminText(300, 1).optional()",
      "tags: z.array(adminText(40, 1)).max(12).optional()",
    ]) assert.ok(product.includes(field), "productSchema missing " + field);
    // Only the image URL (validated by the URL parser and the http(s) check) keeps plain trimming.
    assert.deepEqual(product.match(/\w+: z\.string\(\)\.trim\(\)/g) ?? [], ["image_url: z.string().trim()"]);

    const variant = block(adminSource, "const variantSchema");
    assert.ok(variant.includes("sku: adminText(80, 2)"));
    assert.ok(variant.includes("name: adminText(80, 1)"));
    assert.doesNotMatch(variant, /z\.string\(\)\.trim\(\)/);

    const category = block(adminSource, "const categorySchema");
    assert.ok(category.includes("name: adminText(80, 2)"));
    assert.ok(category.includes("description: adminText(600, 0, { multiline: true })"));
    assert.match(adminSource, /categorySchema\.parse\(d\)/);
  });

  test("the admin text helper cleans first and applies the minimum length to the cleaned text", () => {
    assert.match(adminSource, /const adminText = \(max: number, min = 0, options: \{ multiline\?: boolean \} = \{\}\) => \{\s*const cleaned = customerText\(max, options\);\s*return min > 0 \? cleaned\.pipe\(z\.string\(\)\.min\(min\)\) : cleaned;\s*\};/);
  });

  // Same composition as adminText in admin.functions.ts (the helper itself is module-private).
  const adminText = (max: number, min = 0, options: { multiline?: boolean } = {}) => {
    const cleaned = customerText(max, options);
    return min > 0 ? cleaned.pipe(z.string().min(min)) : cleaned;
  };

  test("control, zero-width and bidi characters are removed from catalog text", () => {
    assert.equal(adminText(120, 2).parse("  Pub" + ZWSP + "g " + RLO + "Mobile" + BOM + NUL + " "), "Pubg Mobile");
    assert.equal(adminText(80, 2).parse(LRI + "SKU" + ZWSP + "-01"), "SKU-01");
    assert.equal(adminText(4000, 1, { multiline: true }).parse("line one" + ZWSP + "\r\nline " + RLO + "two"), "line one\nline two");
  });

  test("text made only of invisible characters fails the minimum length after cleaning", () => {
    assert.throws(() => adminText(120, 2).parse(ZWSP + BOM + RLO + NUL));
    assert.throws(() => adminText(80, 1).parse(" " + ZWSP + " "));
    assert.equal(adminText(600, 0, { multiline: true }).parse(ZWSP + BOM), "");
  });

  test("Nepali joiners are kept", () => {
    const joined = "\u0915" + ZWNJ + "\u0937";
    assert.equal(adminText(120, 2).parse(joined), joined);
  });
});

describe("numeric upper bounds", () => {
  test("stock_quantity is capped at the Postgres integer maximum", () => {
    assert.match(adminSource, /const MAX_PG_INTEGER = 2_147_483_647;/);
    assert.match(block(adminSource, "const variantSchema"), /stock_quantity: z\.number\(\)\.int\(\)\.min\(0\)\.max\(MAX_PG_INTEGER\)\.nullable\(\)/);
  });

  test("expectedPriceMinor is capped at the admin price cap", () => {
    assert.match(ordersSource, /expectedPriceMinor: z\.number\(\)\.int\(\)\.positive\(\)\.max\(100000000\)\.optional\(\)/);
  });
});
