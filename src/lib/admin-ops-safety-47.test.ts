import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import * as ts from "typescript";

import {
  orderStatusChangeConfirmMessage,
  paymentRejectConfirmMessage,
  productArchiveConfirmMessage,
  supplierArchiveConfirmMessage,
} from "./admin-action-confirm";
import { buildAdminAuditEntry, sanitizeAuditMetadata } from "./admin-audit";
import { createSubmissionGuard } from "./submission-guard";

/**
 * Admin operational safety: every admin write is audited (including product currency changes and
 * partial payment reviews), admin screens lock against double-taps with a synchronous guard, and
 * destructive admin actions ask for confirmation first.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const READ_ONLY_ADMIN_FUNCTIONS = new Set([
  "getAdminOrderDashboard",
  "getAdminPaymentSettings",
  "listPaymentsToVerify",
  "getPaymentProofUrl",
  "getCatalogExport",
  "listAdminAuditLogs",
  "listSuppliersAndEconomics",
  "listOrderDisputes",
]);

type ServerFnInfo = { name: string; node: ts.Node; text: string };

function exportedServerFns(fileName: string, source: string): ServerFnInfo[] {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: ServerFnInfo[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const text = decl.initializer.getText(sourceFile);
      if (!text.includes("createServerFn") || !text.includes(".handler(")) continue;
      out.push({ name: decl.name.text, node: decl.initializer, text });
    }
  }
  return out;
}

function auditCalls(node: ts.Node): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "recordAdminAuditLog") calls.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return calls;
}

function propertyNames(object: ts.ObjectLiteralExpression): Set<string> {
  const names = new Set<string>();
  for (const prop of object.properties) {
    if ((ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      names.add(prop.name.text);
    }
  }
  return names;
}

describe("admin audit-log completeness contract", () => {
  const fns = exportedServerFns("admin.functions.ts", read("./admin.functions.ts"));

  test("every exported admin server function is either read-only or an audited mutation", () => {
    assert.ok(fns.length >= 27, `expected the admin server functions, found ${fns.length}`);
    const names = new Set(fns.map((f) => f.name));
    for (const readOnly of READ_ONLY_ADMIN_FUNCTIONS) assert.ok(names.has(readOnly), `read-only list names unknown function ${readOnly}`);
    const mutations = fns.filter((f) => !READ_ONLY_ADMIN_FUNCTIONS.has(f.name));
    assert.equal(mutations.length, 19);
    for (const fn of mutations) {
      assert.ok(auditCalls(fn.node).length >= 1, `admin mutation ${fn.name} must call recordAdminAuditLog`);
    }
    for (const fn of fns.filter((f) => READ_ONLY_ADMIN_FUNCTIONS.has(f.name))) {
      assert.doesNotMatch(fn.text, /\.(insert|update|upsert|delete)\(/, `${fn.name} is listed as read-only but writes`);
    }
  });

  test("every audit entry records actor, action, entity type, entity id, summary and metadata", () => {
    for (const fn of fns.filter((f) => !READ_ONLY_ADMIN_FUNCTIONS.has(f.name))) {
      for (const call of auditCalls(fn.node)) {
        const entry = call.arguments[1];
        assert.ok(entry && ts.isObjectLiteralExpression(entry), `${fn.name}: audit entry must be an object literal`);
        const keys = propertyNames(entry);
        for (const required of ["actorUserId", "actorEmail", "action", "entityType", "entityId", "summary", "metadata"]) {
          assert.ok(keys.has(required), `${fn.name}: audit entry is missing ${required}`);
        }
      }
    }
  });

  test("saveProduct records the previous currency and whether the listing currency changed", () => {
    const saveProduct = fns.find((f) => f.name === "saveProduct");
    assert.ok(saveProduct);
    assert.match(saveProduct.text, /select\("currency"\)/);
    assert.match(saveProduct.text, /previousCurrency/);
    assert.match(saveProduct.text, /currencyChanged/);
    const [audit] = auditCalls(saveProduct.node);
    assert.ok(audit, "saveProduct must audit");
    // The audit write happens before the option currency sync failure is reported, so a saved
    // product is never left without an audit entry.
    const syncThrow = saveProduct.text.indexOf("its options could not be switched to the new currency");
    assert.ok(syncThrow > 0);
    assert.ok(audit.getStart() < saveProduct.node.getStart() + syncThrow, "audit must be written before the sync failure is thrown");
    assert.match(saveProduct.text, /currencySyncFailed: true/);
  });

  test("reviewPayment audits the decision even when the proof record cannot be saved", () => {
    const review = fns.find((f) => f.name === "reviewPayment");
    assert.ok(review);
    const calls = auditCalls(review.node);
    assert.equal(calls.length, 2, "one audit for the normal path and one for the partial failure path");
    assert.match(review.text, /proofReviewSaved: false/);
  });

  test("audit metadata drops secrets and payment details", () => {
    const sanitized = sanitizeAuditMetadata({
      currency: "AUD",
      previousCurrency: "NPR",
      account_number: "123456789",
      api_key: "abc",
      nested: { password: "x", signed_url: "https://example.test/x", keep: "yes" },
      authorization: "Bearer x",
    });
    assert.deepEqual(sanitized, { currency: "AUD", previousCurrency: "NPR", nested: { keep: "yes" } });
    const row = buildAdminAuditEntry({
      actorUserId: "u1",
      actorEmail: "Admin@Example.test",
      action: "product.update",
      entityType: "product",
      entityId: "p1",
      summary: "Updated product",
      metadata: { previousCurrency: "NPR", currency: "AUD", currencyChanged: true, token: "secret" },
    });
    assert.deepEqual(row.metadata, { previousCurrency: "NPR", currency: "AUD", currencyChanged: true });
    assert.equal(row.actor_email, "admin@example.test");
  });
});

describe("destructive admin action confirmations", () => {
  test("cancelling, refunding or rejecting an order asks first; other changes do not", () => {
    const cancel = orderStatusChangeConfirmMessage("MTD-1001", "processing", "cancelled");
    assert.ok(cancel && cancel.includes("MTD-1001") && /final status/.test(cancel));
    const refund = orderStatusChangeConfirmMessage("MTD-1001", "delivered", "refunded");
    assert.ok(refund && /refunded/.test(refund));
    const reject = orderStatusChangeConfirmMessage("MTD-1001", "paid", "rejected");
    assert.ok(reject && /rejected/.test(reject));
    assert.equal(orderStatusChangeConfirmMessage("MTD-1001", "verified", "processing"), null);
    assert.equal(orderStatusChangeConfirmMessage("MTD-1001", "processing", "delivered"), null);
    assert.equal(orderStatusChangeConfirmMessage("MTD-1001", "cancelled", "cancelled"), null);
  });

  test("rejecting a payment proof and archiving products or suppliers ask first", () => {
    assert.match(paymentRejectConfirmMessage("MTD-1002", false), /Reject the payment proof for order MTD-1002/);
    assert.match(paymentRejectConfirmMessage("MTD-1002", true), /ask the customer for a new proof/);
    assert.match(productArchiveConfirmMessage("PUBG UC"), /Archive "PUBG UC"/);
    assert.match(supplierArchiveConfirmMessage("Acme"), /Archive supplier "Acme"/);
  });

  test("confirmation text stays plain ASCII without em dashes", () => {
    const messages = [
      orderStatusChangeConfirmMessage("MTD-1", "paid", "cancelled"),
      orderStatusChangeConfirmMessage("MTD-1", "paid", "rejected"),
      paymentRejectConfirmMessage("MTD-1", true),
      productArchiveConfirmMessage("A"),
      supplierArchiveConfirmMessage("B"),
    ];
    for (const message of messages) {
      assert.ok(message);
      assert.doesNotMatch(message, /[\u2014\u2013]/);
    }
  });

  test("admin screens wire the confirmations to the destructive actions", () => {
    const verify = read("../components/admin/verify-panel.tsx");
    assert.match(verify, /decision === "reject" && !window\.confirm\(paymentRejectConfirmMessage\(/);
    const detail = read("../components/admin/order-detail-panel.tsx");
    assert.match(detail, /orderStatusChangeConfirmMessage\(order\.order_number, order\.status, status\)/);
    const admin = read("../routes/_authenticated/admin.tsx");
    assert.match(admin, /orderStatusChangeConfirmMessage\(current\.order_number, current\.status, status\)/);
    assert.match(admin, /window\.confirm\(productArchiveConfirmMessage\(/);
    const suppliers = read("../components/admin/suppliers-economics-panel.tsx");
    assert.match(suppliers, /window\.confirm\(supplierArchiveConfirmMessage\(/);
  });
});

describe("admin double-submit locks", () => {
  test("a synchronous guard refuses a second begin until the first ends", () => {
    const guard = createSubmissionGuard();
    assert.equal(guard.begin(), true);
    assert.equal(guard.begin(), false);
    assert.equal(guard.pending(), true);
    guard.end();
    assert.equal(guard.begin(), true);
  });

  const panels: Record<string, number> = {
    "../components/admin/verify-panel.tsx": 1,
    "../components/admin/order-detail-panel.tsx": 1,
    "../components/admin/product-bulk-list.tsx": 1,
    "../components/admin/catalog-csv-panel.tsx": 1,
    "../components/admin/product-form.tsx": 1,
    "../components/admin/variants-editor.tsx": 1,
    "../components/admin/categories-panel.tsx": 1,
    "../components/admin/payments-panel.tsx": 1,
    "../components/admin/disputes-panel.tsx": 2,
    "../components/admin/suppliers-economics-panel.tsx": 3,
    "../routes/_authenticated/admin.tsx": 3,
  };

  test("every admin mutation panel holds a synchronous submission guard and releases it in finally", () => {
    for (const [path, guards] of Object.entries(panels)) {
      const source = read(path);
      const created = source.match(/useRef\(createSubmissionGuard\(\)\)/g)?.length ?? 0;
      assert.equal(created, guards, `${path}: expected ${guards} submission guard(s), found ${created}`);
      const begins = source.match(/\.begin\(\)/g)?.length ?? 0;
      const ends = source.match(/\.end\(\)/g)?.length ?? 0;
      assert.ok(begins >= guards, `${path}: guard is never begun`);
      assert.equal(ends, begins, `${path}: every begin must have a matching end`);
      assert.match(source, /finally/, `${path}: busy state must be released in finally`);
    }
  });

  test("bulk product actions release busy state in finally", () => {
    const bulk = read("../components/admin/product-bulk-list.tsx");
    const finallyBlocks = bulk.match(/\} finally \{\s*bulkGuard\.current\.end\(\);\s*setBusy\(false\);/g) ?? [];
    assert.equal(finallyBlocks.length, 2);
  });
});
