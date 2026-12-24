import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { sanitizeAuditSearchTerm } from "./admin-audit";
import { isPunctuationOnlyAuditSearch, prepareAuditLogQuery } from "./admin-list-filters";

describe("audit-log punctuation-only search", () => {
  test("detects searches made only of punctuation the server strips", () => {
    for (const raw of ["%%%", "()", ",,,", "***", "___", "\\\\", "%, ()", "  (( ))  ", "%_%"]) {
      assert.equal(isPunctuationOnlyAuditSearch(raw), true, raw);
      assert.equal(sanitizeAuditSearchTerm(prepareAuditLogQuery(raw)), "", raw);
    }
  });

  test("empty, whitespace-only and missing searches are not punctuation-only (they mean no filter)", () => {
    for (const raw of ["", "   ", "\t\n", null, undefined]) {
      assert.equal(isPunctuationOnlyAuditSearch(raw), false, JSON.stringify(raw));
    }
  });

  test("searches with at least one searchable character stay searchable", () => {
    for (const raw of ["order", "%order%", "a()", "admin@example.com", "product.update", "???", "MT01"]) {
      assert.equal(isPunctuationOnlyAuditSearch(raw), false, raw);
      assert.notEqual(sanitizeAuditSearchTerm(prepareAuditLogQuery(raw)), "", raw);
    }
  });

  test("the server returns no rows for a punctuation-only search instead of dropping the filter", () => {
    const source = readFileSync(join(import.meta.dirname, "admin.functions.ts"), "utf8");
    const start = source.indexOf("export const listAdminAuditLogs");
    const handler = source.slice(start, source.indexOf("const term = sanitizeAuditSearchTerm(data.query);", start) + 400);
    assert.match(handler, /if \(!term\) \{\s*(\/\/[^\n]*\n\s*)*return \{ entries: \[\] as AdminAuditLogRow\[\], total: 0, tableReady: true \};/);
  });

  test("the audit panel treats a punctuation-only search as an active filter and explains it", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "components", "admin", "audit-log-panel.tsx"), "utf8");
    assert.match(source, /const hasFilters = Boolean\(entityType \|\| appliedQuery\);/);
    assert.match(source, /isPunctuationOnlyAuditSearch\(appliedQuery\)/);
    assert.match(source, /No audit log entries match the current filters\./);
    assert.match(source, /matches no entries/);
  });
});
