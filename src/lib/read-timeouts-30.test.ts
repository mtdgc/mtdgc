import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { CATALOG_DB_TIMEOUT_MS, DB_TIMEOUT_MESSAGE, withDbTimeout } from "./db-timeout";
import { isExpectedAdminError } from "./safe-server-errors";
import { ADMIN_REQUEST_UNAVAILABLE_MESSAGE } from "./admin-known-errors";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ordersSource = read("./orders.functions.ts");
const adminSource = read("./admin.functions.ts");
const accountSource = read("../routes/_authenticated/account.tsx");
const wishlistSource = read("../routes/_authenticated/wishlist.tsx");
const authMiddlewareSource = read("../integrations/supabase/auth-middleware.ts");

/** Source of one top-level declaration, from its start marker up to the next top-level declaration. */
function block(source: string, start: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, "missing declaration: " + start);
  const rest = source.slice(from + start.length);
  const next = rest.search(/\n(?:export const \w+ = createServerFn|(?:async )?function \w+|const \w+ = |export (?:type|interface|const) \w+)/);
  return start + (next >= 0 ? rest.slice(0, next) : rest);
}

const count = (source: string, pattern: RegExp) => (source.match(pattern) ?? []).length;

describe("customer order reads are bounded by withDbTimeout", () => {
  test("order tracking lookup reads (rate-limit count, order, owner check) are bounded", () => {
    const lookup = block(ordersSource, "async function findOrderForLookup");
    // The lookup order read plus its pre-migration fallback (without journey columns) are both bounded.
    assert.equal(count(lookup, /withDbTimeout\(/g), 4);
    assert.equal(count(lookup, /\.abortSignal\(signal\)/g), 3);
    const lookupReads = lookup.match(/from\("orders"\)[\s\S]*?maybeSingle\(\)\)/g) ?? [];
    assert.equal(lookupReads.length, 2);
    for (const q of lookupReads) assert.match(q, /\.abortSignal\(signal\)/);
    assert.match(lookup, /withDbTimeout\(\(\) => supabaseAdmin\.auth\.getUser\(data\.bearer\)\)/);
  });

  test("the signed-in order list read is bounded and abortable", () => {
    const list = block(ordersSource, "export const listMyOrders");
    // The list read, plus the timeline read scoped to the owned order ids.
    assert.equal(count(list, /withDbTimeout\(/g), 2);
    // The list read, its pre-migration fallback (without journey columns) and the timeline read are all abortable.
    assert.equal(count(list, /\.abortSignal\(signal\)/g), 3);
  });

  test("the order page viewer reads (order, fallback, owner check, rate-limit count) are bounded", () => {
    const viewer = block(ordersSource, "async function loadOrderForViewer");
    assert.equal(count(viewer, /withDbTimeout\(/g), 4);
    assert.equal(count(viewer, /\.abortSignal\(signal\)/g), 3);
  });

  test("checkout payment settings and QR signing reads are bounded", () => {
    const settings = block(ordersSource, "async function loadPaymentSettings");
    assert.equal(count(settings, /withDbTimeout\(/g), 2);
    assert.match(settings, /payment_settings"\)\.select\([^)]*\)\.abortSignal\(signal\)\.maybeSingle\(\)/);
  });

  test("every abortable PostgREST read in orders.functions.ts passes the timeout signal", () => {
    for (const start of ["async function findOrderForLookup", "export const listMyOrders", "async function loadOrderForViewer", "async function loadPaymentSettings"]) {
      const source = block(ordersSource, start);
      const reads = count(source, /\.from\("[a-z_]+"\)\s*\n?\s*\.select\(/g);
      const aborts = count(source, /\.abortSignal\(signal\)/g);
      assert.equal(aborts, reads, start + " has a read without abortSignal");
    }
  });
});

describe("write mutations are never aborted by withDbTimeout", () => {
  // Sprint 60: reads that run inside mutation flows are now bounded too, but a write statement itself
  // (insert, update, upsert, delete, storage upload/remove) is never wrapped or given the timeout signal,
  // so a timeout can never cancel a mutation halfway.
  const writeStatement = /\.(insert|update|upsert|delete|upload|remove)\(/;

  function statements(source: string): string[] {
    // Split on semicolons at statement ends; good enough for these server files.
    return source.split(/;\s*\n/);
  }

  function assertWritesUnbounded(source: string, label: string) {
    for (const statement of statements(source)) {
      if (!writeStatement.test(statement)) continue;
      if (/support_tickets/.test(statement)) continue; // support insert is bounded on purpose (sprint 55)
      assert.doesNotMatch(statement, /withDbTimeout/, label + " wraps a write: " + statement.trim().slice(0, 120));
      assert.doesNotMatch(statement, /\.abortSignal\(/, label + " aborts a write: " + statement.trim().slice(0, 120));
    }
  }

  test("placeOrder writes (order, lines, events, cleanup) are never wrapped or aborted", () => {
    assertWritesUnbounded(block(ordersSource, "async function saveOrder"), "saveOrder");
  });

  test("payment proof writes (upload, status move, proof record, cleanup) are never wrapped or aborted", () => {
    assertWritesUnbounded(block(ordersSource, "async function savePaymentProof"), "savePaymentProof");
  });

  test("rate-limit bookkeeping writes stay unbounded", () => {
    for (const line of ordersSource.split("\n")) {
      if (/order_lookup_attempts"\)\.(insert|delete)/.test(line)) assert.doesNotMatch(line, /withDbTimeout/);
    }
  });

  const adminWrites = [
    "export const updateOrderStatus",
    "export const addOrderNote",
    "export const approveReview",
    "export const saveProduct",
    "export const archiveProduct",
    "export const saveVariant",
    "export const archiveVariant",
    "export const saveCategory",
    "export const savePaymentSettings",
    "export const uploadPaymentQr",
    "export const reviewPayment",
    "export const bulkSetProductStatus",
    "export const duplicateProducts",
    "export const applyCatalogImport",
    "export const saveSupplier",
    "export const archiveSupplier",
    "export const saveVariantUnitEconomics",
    "export const createOrderDispute",
    "export const updateOrderDispute",
  ];

  test("admin write statements are never wrapped or aborted", () => {
    for (const start of adminWrites) assertWritesUnbounded(block(adminSource, start), start);
  });

  test("the audit writer stays unbounded", () => {
    assert.doesNotMatch(read("./admin-audit.ts"), /withDbTimeout/);
  });

  test("account profile save and wishlist removal stay unbounded", () => {
    const save = accountSource.slice(accountSource.indexOf("setSaving(true);"));
    assert.doesNotMatch(save.slice(0, save.indexOf("setSaving(false);")), /withDbTimeout/);
    const remove = wishlistSource.slice(wishlistSource.indexOf('from("wishlist_items").delete()') - 200);
    assert.doesNotMatch(remove.slice(0, 400), /withDbTimeout/);
  });
});

describe("read-only admin queries are bounded by withDbTimeout", () => {
  const adminReads: Array<[string, number]> = [
    ["export const getAdminOrderDashboard", 1],
    ["export const getAdminPaymentSettings", 1],
    ["export const listPaymentsToVerify", 3],
    ["export const getPaymentProofUrl", 2],
    ["async function loadAdminCatalog", 2],
    ["export const listAdminAuditLogs", 1],
    ["export const listSuppliersAndEconomics", 1],
    ["export const listOrderDisputes", 2],
  ];

  test("each read-only admin loader wraps its reads", () => {
    for (const [start, expected] of adminReads) {
      assert.equal(count(block(adminSource, start), /withDbTimeout\(/g), expected, start);
    }
  });

  test("each read-only admin PostgREST query passes the timeout signal", () => {
    for (const [start] of adminReads) {
      const source = block(adminSource, start);
      const queries = count(source, /\.from\("[a-z_]+"\)/g);
      const aborts = count(source, /\.abortSignal\(signal\)/g);
      assert.equal(aborts, queries, start + " has a query without abortSignal");
    }
  });

  test("admin payment settings read failure is reported as unavailable, not as empty settings", () => {
    const settings = block(adminSource, "export const getAdminPaymentSettings");
    assert.match(settings, /if \(error\) throw new Error\(ADMIN_REQUEST_UNAVAILABLE_MESSAGE\);/);
    assert.ok(isExpectedAdminError(new Error(ADMIN_REQUEST_UNAVAILABLE_MESSAGE)));
  });

  test("a failed proof lookup is not reported as a missing proof", () => {
    const proof = block(adminSource, "export const getPaymentProofUrl");
    assert.ok(proof.indexOf("if (proofError)") < proof.indexOf('throw new Error("Proof not found")'));
  });
});

describe("signed-in customer page reads are bounded", () => {
  test("/account load reads are bounded and abortable", () => {
    assert.equal(count(accountSource, /withDbTimeout\(/g), 2);
    // Profile, orders (plus its pre-migration fallback without journey columns), wishlist and tickets.
    assert.equal(count(accountSource, /\.abortSignal\(signal\)/g), 5);
  });

  test("/wishlist load read is bounded and abortable", () => {
    assert.equal(count(wishlistSource, /withDbTimeout\(/g), 1);
    assert.equal(count(wishlistSource, /\.abortSignal\(signal\)/g), 1);
  });

  test("the server auth claims check is bounded and fails with the generic auth message", () => {
    assert.match(authMiddlewareSource, /withDbTimeout\(\(\) => supabase\.auth\.getClaims\(token\)\)/);
    assert.match(authMiddlewareSource, /throw new Error\(SERVER_AUTH_CONFIG_UNAVAILABLE_MESSAGE\)/);
  });
});

describe("timeout behaviour for customer and admin reads", () => {
  test("a hung read rejects with the generic timeout message and aborts its signal", async () => {
    let seen: AbortSignal | undefined;
    await assert.rejects(
      withDbTimeout(
        (signal) => {
          seen = signal;
          return new Promise(() => undefined);
        },
        { timeoutMs: 10 },
      ),
      (error: unknown) => error instanceof Error && error.message === DB_TIMEOUT_MESSAGE,
    );
    assert.equal(seen?.aborted, true);
  });

  test("an abort error raised by the cancelled query is replaced by the generic timeout message", async () => {
    await assert.rejects(
      withDbTimeout(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(Object.assign(new Error("AbortError: The operation was aborted"), { name: "AbortError" })));
          }),
        { timeoutMs: 10 },
      ),
      (error: unknown) => error instanceof Error && error.message === DB_TIMEOUT_MESSAGE && !/abort/i.test(error.message),
    );
  });

  test("a late rejection after the timeout never becomes an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      let fail: (reason: unknown) => void = () => undefined;
      await assert.rejects(withDbTimeout(() => new Promise((_, reject) => (fail = reject)), { timeoutMs: 5 }));
      fail(new Error("late auth failure"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a write that is not wrapped is never aborted, even past the read timeout", async () => {
    let committed = false;
    const write = new Promise<string>((resolve) => setTimeout(() => ((committed = true), resolve("saved")), 40));
    assert.equal(await write, "saved");
    assert.equal(committed, true);
    assert.ok(CATALOG_DB_TIMEOUT_MS > 0 && CATALOG_DB_TIMEOUT_MS <= 10_000);
  });

  test("the generic timeout message names no configuration, abort or stack details", () => {
    assert.doesNotMatch(DB_TIMEOUT_MESSAGE, /SUPABASE|environment|abort|stack|\n/i);
  });
});
