import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import * as ts from "typescript";

import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_ENTITY_TYPES,
  buildAdminAuditEntry,
  getAuditActorEmail,
  isMissingAuditTableError,
  recordAdminAuditLog,
  sanitizeAuditMetadata,
  sanitizeAuditSearchTerm,
  type AdminAuditInsertRow,
} from "./admin-audit";

describe("sanitizeAuditMetadata", () => {
  test("strips sensitive keys recursively across nested objects and arrays", () => {
    const result = sanitizeAuditMetadata({
      slug: "steam-gift-card",
      password: "secret-password",
      access_token: "tok_123",
      authorization: "Bearer abc",
      cookie: "sid=xyz",
      api_key: "sk_live_123",
      service_role_key: "sb_secret_abc",
      dsn: "https://sentry.example/123",
      otp: "123456",
      card_number: "4111-1111-1111-1111",
      cvv: "999",
      signature: "sig_abc",
      signed_url: "https://storage.example/private?token=1",
      account_number: "0123456789",
      nested: {
        keep: "visible",
        secret: "hidden",
        items: [{ ok: true, token: "hidden-in-array" }],
      },
    });

    assert.equal(result["slug"], "steam-gift-card");
    for (const forbidden of [
      "password",
      "access_token",
      "authorization",
      "cookie",
      "api_key",
      "service_role_key",
      "dsn",
      "otp",
      "card_number",
      "cvv",
      "signature",
      "signed_url",
      "account_number",
    ]) {
      assert.equal(forbidden in result, false, `expected ${forbidden} to be stripped`);
    }
    const nested = result["nested"] as Record<string, unknown>;
    assert.equal(nested["keep"], "visible");
    assert.equal("secret" in nested, false);
    const items = nested["items"] as Record<string, unknown>[];
    assert.equal(items[0]?.["ok"], true);
    assert.equal("token" in (items[0] ?? {}), false);
  });

  test("truncates strings longer than 300 chars and caps arrays, depth, and circular refs", () => {
    const longText = "a".repeat(450);
    const circular: Record<string, unknown> = { label: "root" };
    circular["self"] = circular;

    const deep = { l1: { l2: { l3: { l4: { l5: "too-deep" } } } } };
    const many = Array.from({ length: 40 }, (_, i) => i + 1);

    const result = sanitizeAuditMetadata({
      longText,
      circular,
      deep,
      many,
      badNum: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      when: new Date("2026-12-24T00:00:00.000Z"),
      nothing: null,
      ignored: undefined,
    });

    assert.equal(typeof result["longText"], "string");
    assert.equal((result["longText"] as string).length, 300);
    assert.equal((result["longText"] as string).endsWith("..."), true);

    assert.deepEqual(result["circular"], { label: "root", self: "[circular]" });
    assert.deepEqual(result["deep"], { l1: { l2: { l3: "[max-depth]" } } });

    const arr = result["many"] as unknown[];
    assert.equal(arr.length, 26);
    assert.equal(arr[0], 1);
    assert.equal(arr[24], 25);
    assert.equal(arr[25], "... (+15 more)");

    assert.equal(result["badNum"], null);
    assert.equal(result["inf"], null);
    assert.equal(result["when"], "2026-12-24T00:00:00.000Z");
    assert.equal(result["nothing"], null);
    assert.equal("ignored" in result, false);
  });

  test("returns empty object for non-object raw inputs", () => {
    assert.deepEqual(sanitizeAuditMetadata(null), {});
    assert.deepEqual(sanitizeAuditMetadata(undefined), {});
    assert.deepEqual(sanitizeAuditMetadata("hello"), {});
    assert.deepEqual(sanitizeAuditMetadata([1, 2, 3]), {});
    assert.deepEqual(sanitizeAuditMetadata(new Date()), {});
  });
});

describe("buildAdminAuditEntry & helpers", () => {
  test("builds valid audit entries for every defined action", () => {
    for (const action of ADMIN_AUDIT_ACTIONS) {
      const entityType = ADMIN_AUDIT_ENTITY_TYPES[0];
      const entry = buildAdminAuditEntry({
        actorUserId: "00000000-0000-0000-0000-000000000001",
        actorEmail: "  Admin@MTDGC.com  ",
        action,
        entityType,
        entityId: "entity-123",
        summary: `Performed ${action}`,
        metadata: { action, password: "nope" },
      });

      assert.equal(entry.action, action);
      assert.equal(entry.entity_type, entityType);
      assert.equal(entry.actor_email, "admin@mtdgc.com");
      assert.equal(entry.entity_id, "entity-123");
      assert.equal(entry.summary, `Performed ${action}`);
      assert.deepEqual(entry.metadata, { action });
    }
  });

  test("falls back cleanly when summary is blank or email is missing", () => {
    const entry = buildAdminAuditEntry({
      action: "review.approve",
      entityType: "review",
      summary: "   ",
    });
    assert.equal(entry.summary, "review.approve on review");
    assert.equal(entry.actor_email, null);
    assert.equal(entry.actor_user_id, null);
    assert.equal(entry.entity_id, null);
  });

  test("extracts actor email from JWT claims safely", () => {
    assert.equal(getAuditActorEmail({ email: "Owner@MTDGC.com" }), "owner@mtdgc.com");
    assert.equal(getAuditActorEmail({ email: "   " }), null);
    assert.equal(getAuditActorEmail(null), null);
    assert.equal(getAuditActorEmail({ sub: "123" }), null);
  });

  test("sanitizes audit search terms against PostgREST filter injection", () => {
    assert.equal(sanitizeAuditSearchTerm("  steam,or(id.eq.1)%_*  "), "steam or id.eq.1");
    assert.equal(sanitizeAuditSearchTerm("hello@mtdgc.com"), "hello@mtdgc.com");
  });
});

describe("isMissingAuditTableError", () => {
  test("detects Postgres 42P01 and PostgREST PGRST205 errors", () => {
    assert.equal(isMissingAuditTableError({ code: "42P01", message: 'relation "public.admin_audit_logs" does not exist' }), true);
    assert.equal(isMissingAuditTableError({ code: "PGRST205", message: "Could not find the table 'public.admin_audit_logs' in the schema cache" }), true);
    assert.equal(isMissingAuditTableError({ message: "Could not find the table 'public.admin_audit_logs' in the schema cache" }), true);
  });

  test("does not misclassify unrelated database errors", () => {
    assert.equal(isMissingAuditTableError({ code: "23505", message: "duplicate key value violates unique constraint" }), false);
    assert.equal(isMissingAuditTableError({ code: "42501", message: "permission denied for table admin_audit_logs" }), false);
    assert.equal(isMissingAuditTableError(new Error("network timeout")), false);
    assert.equal(isMissingAuditTableError(null), false);
  });
});

describe("recordAdminAuditLog", () => {
  test("inserts sanitized row and returns ok on success", async () => {
    const inserted: AdminAuditInsertRow[] = [];
    const client = {
      from: (table: "admin_audit_logs") => {
        assert.equal(table, "admin_audit_logs");
        return {
          insert: async (row: AdminAuditInsertRow) => {
            inserted.push(row);
            return { error: null };
          },
        };
      },
    };

    const result = await recordAdminAuditLog(client, {
      actorUserId: "u-1",
      actorEmail: "admin@mtdgc.com",
      action: "product.create",
      entityType: "product",
      entityId: "p-1",
      summary: "Created Steam Card",
      metadata: { slug: "steam-card", token: "should-not-save" },
    });

    assert.deepEqual(result, { ok: true, skipped: false });
    assert.equal(inserted.length, 1);
    assert.deepEqual(inserted[0]?.metadata, { slug: "steam-card" });
  });

  test("never throws when table is missing, insert fails, or client loader throws", async () => {
    const missingClient = {
      from: () => ({
        insert: async () => ({ error: { code: "PGRST205", message: "Could not find the table 'public.admin_audit_logs' in the schema cache" } }),
      }),
    };
    const missingResult = await recordAdminAuditLog(missingClient, {
      action: "review.approve",
      entityType: "review",
      summary: "Approved review",
    });
    assert.deepEqual(missingResult, { ok: false, skipped: true });

    const brokenLoader = async () => {
      throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
    };
    const loaderResult = await recordAdminAuditLog(brokenLoader, {
      action: "product.archive",
      entityType: "product",
      summary: "Archived product",
    });
    assert.deepEqual(loaderResult, { ok: false, skipped: false });
  });
});

describe("admin.functions.ts audit coverage & migration contract", () => {
  test("every admin mutation server function in admin.functions.ts calls recordAdminAuditLog", () => {
    const source = readFileSync(new URL("./admin.functions.ts", import.meta.url), "utf8");
    const sourceFile = ts.createSourceFile("admin.functions.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    const readOnlyAdminFunctions = new Set([
      "getAdminOrderDashboard",
      "getAdminPaymentSettings",
      "listPaymentsToVerify",
      "getPaymentProofUrl",
      "getCatalogExport",
      "listAdminAuditLogs",
      "listSuppliersAndEconomics",
      "listOrderDisputes",
    ]);

    const auditedMutations: string[] = [];

    for (const statement of sourceFile.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      if (!exported) continue;

      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const name = decl.name.text;
        const text = decl.initializer.getText(sourceFile);
        if (!text.includes("createServerFn") || !text.includes(".handler(")) continue;
        if (readOnlyAdminFunctions.has(name)) continue;

        let callsAudit = false;
        function visit(node: ts.Node) {
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "recordAdminAuditLog") {
            callsAudit = true;
          }
          ts.forEachChild(node, visit);
        }
        visit(decl.initializer);

        assert.equal(callsAudit, true, `admin mutation ${name} must call recordAdminAuditLog`);
        auditedMutations.push(name);
      }
    }

    assert.equal(auditedMutations.length, 19, `expected 19 audited admin mutations, found ${auditedMutations.length}`);
  });

  test("SQL migration enforces RLS and append-only grants on admin_audit_logs", () => {
    const sql = readFileSync(
      new URL("../../supabase/migrations/20261224090000_create_admin_audit_logs.sql", import.meta.url),
      "utf8",
    );
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.admin_audit_logs/i);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /REVOKE ALL ON TABLE public\.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role/i);
    assert.match(sql, /GRANT SELECT ON TABLE public\.admin_audit_logs TO authenticated/i);
    assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.admin_audit_logs TO service_role/i);
    assert.match(sql, /USING \(public\.has_role\(auth\.uid\(\), 'admin'\)\)/i);
  });
});
