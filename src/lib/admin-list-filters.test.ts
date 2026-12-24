import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  AUDIT_LOG_MAX_OFFSET,
  AUDIT_LOG_QUERY_MAX,
  canLoadMoreAuditLogs,
  clampAuditLogOffset,
  filterDisputesByStatus,
  matchesOrderReferenceSearch,
  mergeAuditLogPages,
  normalizeDisputeStatusFilter,
  normalizeOrderSearchQuery,
  prepareAuditLogQuery,
} from "./admin-list-filters";

const REF = "MT0123456789ABCDEF0123456789ABCDEF";

describe("admin order reference search", () => {
  test("whitespace-only, empty, and missing queries match every order", () => {
    for (const q of ["", "   ", "\t\n", "\u00a0\u200b", null, undefined]) {
      assert.equal(matchesOrderReferenceSearch(REF, q), true, JSON.stringify(q));
    }
  });

  test("matches case-insensitively and ignores surrounding or inner spaces and a leading #", () => {
    assert.equal(matchesOrderReferenceSearch(REF, "  mt0123 "), true);
    assert.equal(matchesOrderReferenceSearch(REF, "MT 0123 4567"), true);
    assert.equal(matchesOrderReferenceSearch(REF, "#MT0123"), true);
    assert.equal(matchesOrderReferenceSearch("MTD-2026-0042", "mtd-2026"), true);
  });

  test("folds full-width characters pasted from other apps", () => {
    assert.equal(normalizeOrderSearchQuery("\uff2d\uff340123"), "mt0123");
    assert.equal(matchesOrderReferenceSearch(REF, "\uff2d\uff340123"), true);
  });

  test("treats special characters literally instead of as patterns", () => {
    assert.equal(matchesOrderReferenceSearch(REF, ".*"), false);
    assert.equal(matchesOrderReferenceSearch(REF, "%"), false);
    assert.equal(matchesOrderReferenceSearch(REF, "("), false);
    assert.equal(matchesOrderReferenceSearch("MTD-2026-0042", "-2026-"), true);
  });

  test("returns no match for a reference fragment that is not present", () => {
    assert.equal(matchesOrderReferenceSearch(REF, "ZZZZ"), false);
  });
});

describe("admin dispute status filter", () => {
  const statuses = ["open", "investigating", "resolved"] as const;
  const rows = [{ status: "open" }, { status: "resolved" }, { status: "open" }];

  test("filters by a known status and returns all rows for all", () => {
    assert.equal(filterDisputesByStatus(rows, "open", statuses).length, 2);
    assert.equal(filterDisputesByStatus(rows, "investigating", statuses).length, 0);
    assert.equal(filterDisputesByStatus(rows, "all", statuses).length, 3);
  });

  test("unknown, empty, or non-string filters fall back to all", () => {
    for (const bad of ["", "OPEN", "deleted", null, undefined, 3, {}]) {
      assert.equal(normalizeDisputeStatusFilter(bad, statuses), "all");
      assert.equal(filterDisputesByStatus(rows, bad, statuses).length, 3);
    }
  });

  test("does not mutate the source list and handles an empty list", () => {
    const copy = [...rows];
    filterDisputesByStatus(rows, "open", statuses);
    assert.deepEqual(rows, copy);
    assert.deepEqual(filterDisputesByStatus([], "open", statuses), []);
  });
});

describe("admin audit-log search and pagination", () => {
  test("whitespace-only searches become empty and inner spaces collapse", () => {
    assert.equal(prepareAuditLogQuery("   \n "), "");
    assert.equal(prepareAuditLogQuery(null), "");
    assert.equal(prepareAuditLogQuery("  order   status  "), "order status");
  });

  test("caps searches at the server limit", () => {
    const long = "a".repeat(AUDIT_LOG_QUERY_MAX + 30);
    assert.equal(prepareAuditLogQuery(long).length, AUDIT_LOG_QUERY_MAX);
    assert.equal(prepareAuditLogQuery("b".repeat(119) + "  c").length <= AUDIT_LOG_QUERY_MAX, true);
  });

  test("clamps offsets to whole numbers within the server range", () => {
    assert.equal(clampAuditLogOffset(-5), 0);
    assert.equal(clampAuditLogOffset(Number.NaN), 0);
    assert.equal(clampAuditLogOffset(Number.POSITIVE_INFINITY), 0);
    assert.equal(clampAuditLogOffset(25.9), 25);
    assert.equal(clampAuditLogOffset(999999), AUDIT_LOG_MAX_OFFSET);
  });

  test("stops offering load more at the end, when empty, or past the offset limit", () => {
    assert.equal(canLoadMoreAuditLogs(25, 60), true);
    assert.equal(canLoadMoreAuditLogs(60, 60), false);
    assert.equal(canLoadMoreAuditLogs(0, 0), false);
    assert.equal(canLoadMoreAuditLogs(AUDIT_LOG_MAX_OFFSET + 25, AUDIT_LOG_MAX_OFFSET + 100), false);
  });

  test("appends pages without duplicate rows", () => {
    const merged = mergeAuditLogPages([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]);
    assert.deepEqual(merged.map((r) => r.id), ["a", "b", "c"]);
    assert.deepEqual(mergeAuditLogPages([{ id: "a" }], []), [{ id: "a" }]);
  });
});
