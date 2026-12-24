import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  DATE_UNAVAILABLE,
  compareTimestamps,
  copyrightYear,
  earliestTimestamp,
  formatDate,
  formatDateOrFallback,
  formatDateTime,
  formatDateTimeOrFallback,
  latestTimestamp,
  parseTimestampMs,
} from "@/lib/datetime";
import { stepTime } from "@/lib/format";
import { buildOrderReceiptText, buildOrderTimeline } from "@/lib/order-tracking";
import { dashboardMetrics, type DashboardOrder } from "@/lib/order-dashboard";

const SRC = join(import.meta.dirname, "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const BAD_VALUES: unknown[] = [
  null,
  undefined,
  "",
  "   ",
  "garbage",
  "not a date",
  "Invalid Date",
  "2026-13-01",
  "2026-02-30",
  "2026-02-30T00:00:00Z",
  "2025-02-29",
  "2026-12-01T24:00:00Z",
  "2026-12-01 garbage",
  {},
  [],
  true,
  NaN,
  Infinity,
];

describe("Sprint 73: Invalid Date guards", () => {
  test("missing, empty and malformed timestamps never parse", () => {
    for (const value of BAD_VALUES) {
      assert.equal(
        parseTimestampMs(value),
        null,
        `expected null for ${JSON.stringify(value) ?? String(value)}`,
      );
    }
  });

  test("null is not treated as the Unix epoch", () => {
    assert.equal(parseTimestampMs(null), null);
    assert.equal(formatDateTime(null), null);
    assert.equal(formatDate(null), null);
  });

  test("valid database timestamps still parse, including offsets and microseconds", () => {
    const expected = Date.parse("2026-12-24T03:15:00Z");
    for (const value of [
      "2026-12-24T03:15:00Z",
      "2026-12-24T03:15:00.123456+00:00".replace(".123456", ""),
      "2026-12-24 03:15:00+00",
      "2026-12-24T09:00:00+05:45",
      "2026-12-24T13:15:00+10:00",
    ]) {
      assert.equal(parseTimestampMs(value), expected, value);
    }
    assert.equal(parseTimestampMs("2024-02-29"), Date.parse("2024-02-29"));
  });

  test("formatters return null or a neutral fallback, never 'Invalid Date' or 'NaN'", () => {
    for (const value of BAD_VALUES) {
      assert.equal(formatDateTime(value), null);
      assert.equal(formatDate(value), null);
      for (const text of [formatDateTimeOrFallback(value), formatDateOrFallback(value)]) {
        assert.equal(text, DATE_UNAVAILABLE);
        assert.doesNotMatch(text, /Invalid Date|NaN/);
      }
    }
  });

  test("valid timestamps format as unambiguous day-month-year text", () => {
    assert.match(formatDateTime("2026-12-24T03:15:00Z") ?? "", /^\d{1,2} Dec 2026, \d{2}:\d{2}$/);
    assert.match(formatDate("2026-12-24T03:15:00Z") ?? "", /^\d{1,2} Dec 2026$/);
  });

  test("stepTime hides malformed step timestamps instead of rendering 'Invalid Date'", () => {
    assert.equal(stepTime(0, [{ status: "paid", at: "garbage" }]), null);
    assert.equal(stepTime(0, [{ status: "paid", at: "" }]), null);
    // A malformed later-sorting value must not hide a valid earlier timestamp.
    const mixed = stepTime(0, [
      { status: "paid", at: "2026-12-01T02:00:00+00:00" },
      { status: "paid", at: "zzz" },
    ]);
    assert.ok(mixed);
    assert.doesNotMatch(mixed, /Invalid Date|NaN/);
    assert.equal(mixed, formatDateTime("2026-12-01T02:00:00+00:00"));
  });

  test("receipt text shows 'Date unavailable' for malformed placed dates instead of echoing them", () => {
    const base = {
      orderNumber: "MTDGC-TEST",
      status: "pending_payment",
      currency: "NPR",
      totalMinor: 10000,
      items: [{ name: "Item", variantName: "Option", quantity: 1, totalMinor: 10000 }],
    };
    for (const createdAt of ["garbage", "", "2026-02-30T00:00:00Z"]) {
      const text = buildOrderReceiptText({ ...base, createdAt });
      assert.match(text, /Placed: Date unavailable/);
      assert.doesNotMatch(text, /Invalid Date|NaN/);
    }
    assert.match(
      buildOrderReceiptText({ ...base, createdAt: "2026-12-24T03:15:00Z" }),
      /Placed: 2026-12-24 03:15 UTC/,
    );
  });

  test("no customer or admin view formats a timestamp with a bare new Date(...).toLocale* call", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file);
      if (rel.startsWith("components/ui/") || rel === "lib/datetime.ts") continue; // shared helper itself; unused shadcn primitives
      const text = readFileSync(file, "utf8");
      if (/new Date\([^)]*\)\.toLocale(String|DateString|TimeString)\(/.test(text))
        offenders.push(rel);
    }
    assert.deepEqual(offenders, []);
  });
});

describe("Sprint 73: chronological ordering", () => {
  test("latestTimestamp compares instants across mixed offsets and skips malformed values", () => {
    assert.equal(
      latestTimestamp(["2026-12-01T10:00:00+10:00", "2026-12-01T02:00:00+00:00"]),
      "2026-12-01T02:00:00+00:00",
    );
    assert.equal(
      latestTimestamp(["2026-12-01T02:00:00+00:00", "zzz", ""]),
      "2026-12-01T02:00:00+00:00",
    );
    assert.equal(latestTimestamp(["zzz", null, undefined]), null);
  });

  test("earliestTimestamp compares instants across mixed offsets and skips malformed values", () => {
    assert.equal(
      earliestTimestamp(["zzz", "2026-12-01T10:00:00+10:00", "2026-12-01T02:00:00+00:00"]),
      "2026-12-01T10:00:00+10:00",
    );
    assert.equal(earliestTimestamp([]), null);
  });

  test("compareTimestamps sorts chronologically and puts unparseable values last", () => {
    const sorted = ["zzz", "2026-12-01T02:00:00+00:00", "2026-12-01T10:00:00+10:00"].sort(
      compareTimestamps,
    );
    assert.deepEqual(sorted, ["2026-12-01T10:00:00+10:00", "2026-12-01T02:00:00+00:00", "zzz"]);
  });

  test("order timeline picks the chronologically latest event across offsets", () => {
    const steps = buildOrderTimeline({
      status: "processing",
      createdAt: "2026-12-01T00:00:00Z",
      events: [
        { status: "processing", at: "2026-12-01T10:00:00+10:00" },
        { status: "processing", at: "2026-12-01T02:00:00+00:00" },
      ],
    });
    assert.equal(steps.find((step) => step.id === "fulfillment")?.at, "2026-12-01T02:00:00+00:00");
  });

  test("order timeline ignores malformed event timestamps", () => {
    const steps = buildOrderTimeline({
      status: "processing",
      createdAt: "2026-12-01T00:00:00Z",
      events: [
        { status: "processing", at: "2026-12-01T02:00:00+00:00" },
        { status: "processing", at: "zzz" },
      ],
    });
    assert.equal(steps.find((step) => step.id === "fulfillment")?.at, "2026-12-01T02:00:00+00:00");
  });

  test("dashboard delivery median uses the chronologically first delivery event", () => {
    const order: DashboardOrder = {
      id: "a",
      order_number: "n",
      status: "delivered",
      total_minor: 100,
      created_at: "2026-12-01T00:00:00Z",
      verifiedAt: "2026-12-01T00:00:00Z",
      topUp: false,
      events: [
        { status: "delivered", created_at: "2026-12-01T13:00:00+10:00" }, // 03:00 UTC
        { status: "delivered", created_at: "2026-12-01T02:00:00+00:00" }, // 02:00 UTC, earliest
      ],
    };
    assert.equal(dashboardMetrics([order]).deliveryMedianMs, 2 * 3600 * 1000);
  });

  test("dashboard verifiedAt selection is chronological in the admin server function", () => {
    const admin = readFileSync(join(SRC, "lib/admin.functions.ts"), "utf8");
    assert.match(admin, /verifiedAt: earliestTimestamp\(/);
    assert.doesNotMatch(
      admin,
      /reviewed_at\)\.filter\(\(at\): at is string => at !== null\)\.sort\(\)/,
    );
  });
});

describe("Sprint 73: SSR timezone hydration safety", () => {
  test("footer copyright year is pinned to UTC", () => {
    const footer = readFileSync(join(SRC, "components/site-footer.tsx"), "utf8");
    assert.match(footer, /© \{copyrightYear\(\)\} MTDGC/);
    assert.doesNotMatch(footer, /new Date\(\)\.getFullYear\(\)/);
  });

  test("copyright year is the UTC year at the New Year boundary", () => {
    assert.equal(copyrightYear(new Date("2026-12-31T20:00:00Z")), 2026);
    assert.equal(copyrightYear(new Date("2026-12-31T23:59:59Z")), 2026);
    assert.equal(copyrightYear(new Date("2027-01-01T00:00:00Z")), 2027);
    assert.equal(copyrightYear(new Date("invalid")), new Date().getUTCFullYear());
  });

  test("copyright year is identical in UTC, Nepal, Brisbane and UTC- zones", () => {
    const script = `import { copyrightYear } from ${JSON.stringify(join(SRC, "lib/datetime.ts"))}; console.log([copyrightYear(new Date("2026-12-31T20:00:00Z")), copyrightYear(new Date("2026-12-31T15:00:00Z")), copyrightYear(new Date("2027-01-01T05:00:00Z"))].join(","));`;
    const outputs = [
      "UTC",
      "Asia/Kathmandu",
      "Australia/Brisbane",
      "Pacific/Kiritimati",
      "America/Los_Angeles",
    ].map((tz) => {
      const result = spawnSync(process.execPath, ["-e", script], {
        env: { ...process.env, TZ: tz },
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    });
    assert.deepEqual(new Set(outputs).size, 1, outputs.join(" | "));
    assert.equal(outputs[0], "2026,2026,2027");
  });

  test("no server-rendered component reads the local-timezone year or date", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      if (/new Date\(\)\.(getFullYear|getMonth|getDate)\(\)/.test(text))
        offenders.push(relative(SRC, file));
    }
    assert.deepEqual(offenders, []);
  });
});
