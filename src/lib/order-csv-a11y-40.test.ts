import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import Papa from "papaparse";

import { catalogToRows, parseCatalogCsv, protectCell, rowsToCsv, unprotectCell, type CurrentCatalog, type CurrentProduct } from "./catalog-csv";
import { orderStatusLabel } from "./format";
import { getOrderNextStep } from "./order-next-step";
import { buildOrderTimeline } from "./order-tracking";
import {
  ADMIN_ORDER_STATUS_LABELS,
  ADMIN_SETTABLE_ORDER_STATUSES,
  ALLOWED_ORDER_TRANSITIONS,
  ORDER_STATUSES,
  adminOrderStatusLabel,
  canTransitionOrderStatus,
  getAllowedNextOrderStatuses,
  getOrderTransitionError,
  isTerminalOrderStatus,
} from "./order-transitions";

/**
 * Sprint 40 guardrails: all 13 order states have readable labels, timeline steps and terminal guards;
 * every CSV export neutralises spreadsheet formulas and quotes correctly; the homepage hero is not
 * clipped when printed; public routes keep one main landmark that the skip link targets.
 */

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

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

const EXPECTED_CUSTOMER_LABELS: Record<(typeof ORDER_STATUSES)[number], string> = {
  pending: "Waiting for payment",
  pending_payment: "Waiting for payment",
  payment_submitted: "Payment received",
  paid: "Payment received",
  verified: "Verified",
  processing: "Processing",
  delivered: "Delivered",
  fulfilled: "Delivered",
  completed: "Delivered",
  rejected: "Rejected",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

describe("13-state order machine labels", () => {
  test("the database enum has exactly 13 statuses and the graph covers each one", () => {
    assert.equal(ORDER_STATUSES.length, 13);
    assert.equal(new Set(ORDER_STATUSES).size, 13);
    assert.deepEqual(Object.keys(ALLOWED_ORDER_TRANSITIONS).sort(), [...ORDER_STATUSES].sort());
    assert.deepEqual(Object.keys(ADMIN_ORDER_STATUS_LABELS).sort(), [...ORDER_STATUSES].sort());
  });

  test("every status has a clean customer label and a distinct admin label, never snake_case", () => {
    const adminLabels = new Set<string>();
    for (const status of ORDER_STATUSES) {
      const customer = orderStatusLabel(status);
      const admin = adminOrderStatusLabel(status);
      assert.equal(customer, EXPECTED_CUSTOMER_LABELS[status], status);
      for (const label of [customer, admin]) {
        assert.ok(label.trim().length > 0, status);
        assert.doesNotMatch(label, /_/, status + " label leaks snake_case: " + label);
        assert.notEqual(label, status, status);
        assert.match(label, /^[A-Z]/, status + " label is not capitalised: " + label);
      }
      adminLabels.add(admin);
    }
    assert.equal(adminLabels.size, 13, "admin labels must tell all 13 states apart");
  });

  test("unknown statuses never render raw snake_case in admin", () => {
    assert.equal(adminOrderStatusLabel("future_state"), "Future state");
    assert.equal(adminOrderStatusLabel(""), "Unknown");
    assert.equal(adminOrderStatusLabel(null), "Unknown");
  });

  test("every status has a next-step message for customers", () => {
    for (const status of ORDER_STATUSES) {
      assert.ok(getOrderNextStep(status).message.length > 10, status);
    }
  });

  test("every status builds a timeline with readable step labels and a sensible active step", () => {
    for (const status of ORDER_STATUSES) {
      const steps = buildOrderTimeline({ status, createdAt: "2026-12-01T00:00:00Z", events: [{ status, at: "2026-12-01T01:00:00Z" }] });
      assert.ok(steps.length >= 3, status);
      for (const step of steps) {
        assert.doesNotMatch(step.label, /_/, status + " timeline label " + step.label);
        assert.ok(["completed", "current", "upcoming", "attention"].includes(step.state), status);
      }
      const active = steps.filter((s) => s.state === "current" || s.state === "attention");
      if (["delivered", "fulfilled", "completed", "refunded"].includes(status)) {
        assert.ok(steps.every((s) => s.state === "completed"), status + " should be fully completed");
      } else {
        assert.equal(active.length, 1, status + " should have one current or attention step");
      }
    }
  });

  test("cancelled, rejected and failed timelines flag the problem step", () => {
    for (const status of ["cancelled", "rejected", "failed"]) {
      const steps = buildOrderTimeline({ status, createdAt: "2026-12-01T00:00:00Z" });
      assert.ok(steps.some((s) => s.state === "attention"), status);
    }
  });
});

describe("13-state transition guards", () => {
  test("cancelled and refunded are terminal: no admin target is allowed out of them", () => {
    for (const terminal of ["cancelled", "refunded"]) {
      assert.equal(isTerminalOrderStatus(terminal), true, terminal);
      assert.deepEqual(getAllowedNextOrderStatuses(terminal), []);
      for (const target of ADMIN_SETTABLE_ORDER_STATUSES) {
        if (target === terminal) continue;
        assert.equal(canTransitionOrderStatus(terminal, target), false, terminal + " -> " + target);
      }
      assert.match(getOrderTransitionError(terminal, "paid") ?? "", /final/);
    }
  });

  test("delivered and its legacy aliases only move on to refunded", () => {
    for (const status of ["delivered", "fulfilled", "completed"]) {
      assert.deepEqual(getAllowedNextOrderStatuses(status), ["refunded"], status);
      assert.equal(isTerminalOrderStatus(status), false, status);
    }
  });

  test("orders only move forward: verified and later states never return to paid or rejected", () => {
    for (const from of ["verified", "processing", "delivered", "fulfilled", "completed"]) {
      for (const to of ["paid", "rejected"]) assert.equal(canTransitionOrderStatus(from, to), false, from + " -> " + to);
    }
  });

  test("every allowed target is an admin-settable status, and unknown statuses cannot move", () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ALLOWED_ORDER_TRANSITIONS[from]) {
        assert.ok((ADMIN_SETTABLE_ORDER_STATUSES as readonly string[]).includes(to), from + " -> " + to);
        assert.equal(canTransitionOrderStatus(from, to), true);
      }
    }
    assert.deepEqual(getAllowedNextOrderStatuses("mystery"), []);
    assert.equal(canTransitionOrderStatus("mystery", "paid"), false);
  });

  test("transition errors use readable labels", () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ADMIN_SETTABLE_ORDER_STATUSES) {
        const error = getOrderTransitionError(from, to);
        if (error) assert.doesNotMatch(error, /[a-z]_[a-z]/, error);
      }
    }
  });
});

describe("order status rendering never leaks snake_case", () => {
  test("customer and admin order views use label helpers instead of raw statuses", () => {
    const account = read("routes/_authenticated/account.tsx");
    assert.match(account, /orderStatusLabel\(order\.status\)/);
    assert.doesNotMatch(account, /· \{order\.status\}/);
    for (const rel of ["routes/track-order.tsx", "routes/order.$orderNumber.tsx", "routes/_authenticated/orders.tsx"]) {
      assert.match(read(rel), /orderStatusLabel\(/, rel);
    }
    const select = read("components/admin/order-status-select.tsx");
    assert.match(select, /adminOrderStatusLabel\(status\)/);
    assert.doesNotMatch(select, /replaceAll\("_"/);
    const detail = read("components/admin/order-detail-panel.tsx");
    assert.match(detail, /adminOrderStatusLabel\(event\.status\)/);
    assert.doesNotMatch(detail, /event\.status\.replaceAll/);
    assert.match(read("components/admin/disputes-panel.tsx"), /adminOrderStatusLabel\(order\.status\)/);
  });

  test("no route or component renders a bare order status or underscore-stripped status", () => {
    const offenders: string[] = [];
    for (const { file, source } of sourceFiles) {
      if (!/^(routes|components)\//.test(file) || file.startsWith("components/ui/")) continue;
      if (/[^={]\{\s*(order|o|found|event)\.status\s*\}/.test(source)) offenders.push(file + ": raw status");
      if (/(order|event)\.status\.replace(All)?\(/.test(source)) offenders.push(file + ": underscore strip");
    }
    assert.deepEqual(offenders, []);
  });
});

const product = (over: Partial<CurrentProduct> = {}): CurrentProduct => ({
  id: "p1", slug: "pubg-mobile-uc", name: "PUBG Mobile UC", brand: "Krafton", summary: "UC top-up", description: "Top up UC fast.",
  category_id: "c1", region: "Global", platform: "Android", delivery_method: "Manual digital fulfilment", delivery_time: "Within 30 minutes",
  requirements: ["Player ID"], redemption_instructions: null, refund_eligibility: "Reviewed before fulfilment", tags: ["pubg", "uc"],
  image_url: null, seo_title: "PUBG Mobile UC", seo_description: "Buy UC", status: "available", is_published: true,
  product_variants: [
    { id: "v1", sku: "PUBG-60", name: "60 UC", price_minor: 15000, stock_quantity: -5, status: "available", is_default: true, sort_order: 0 },
  ],
  ...over,
});

const FORMULA_PAYLOADS = [
  "=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1+1", "\r=1+1", " =1+1", "   +cmd", "\n=HYPERLINK(\"http://x\")",
  "\uFEFF=1+1", "\u00a0=1+1", "\u0000=1+1", "\u200b=1+1", "\u200b\u200b @x", "\uFF1D1+1", "\uFF0B1", "\uFF20x",
  "=cmd|' /C calc'!A0",
];

describe("CSV export formula-injection safety", () => {
  test("the catalog export is the only CSV writer in src, and it protects every cell", () => {
    const writers = sourceFiles
      .filter(({ source }) => /text\/csv|Papa\.unparse|\.csv`|rowsToCsv|toCsv\(/.test(source))
      .map(({ file }) => file)
      .sort();
    assert.deepEqual(writers, ["components/admin/catalog-csv-panel.tsx", "lib/catalog-csv.ts"]);
    assert.match(read("components/admin/catalog-csv-panel.tsx"), /rowsToCsv\(catalogToRows\(/);
    assert.match(read("lib/catalog-csv.ts"), /CSV_COLUMNS\.map\(\(c\) => protectCell\(row\[c\] \?\? "", c\)\)/);
  });

  test("protectCell neutralises every formula trigger, including hidden leading characters", () => {
    for (const payload of FORMULA_PAYLOADS) {
      assert.equal(protectCell(payload), "'" + payload, JSON.stringify(payload));
    }
    for (const safe of ["PUBG Mobile UC", "1+1", "price = 5", "", "a-b"]) {
      assert.equal(protectCell(safe), safe, JSON.stringify(safe));
    }
  });

  test("plain negative numbers stay numbers in numeric columns but formulas do not", () => {
    assert.equal(protectCell("-5", "stock"), "-5");
    assert.equal(protectCell("-2+3", "stock"), "'-2+3");
    assert.equal(protectCell("=1", "price_npr"), "'=1");
  });

  test("exported formula cells are protected and import restores the original text", () => {
    for (const payload of FORMULA_PAYLOADS) {
      const catalog: CurrentCatalog = {
        products: [product({ name: payload, summary: payload, description: payload, brand: payload })],
        categories: [{ id: "c1", slug: "game-top-ups", name: "Game top-ups" }],
      };
      const csv = rowsToCsv(catalogToRows(catalog));
      const table = Papa.parse<string[]>(csv.replace(/^\uFEFF/, "")).data.filter((r) => r.length > 1);
      const headers = table[0]!;
      const row = table[1]!;
      for (const column of ["product_name", "summary", "description", "brand"]) {
        const cell = row[headers.indexOf(column)]!;
        assert.equal(cell, "'" + payload, column + " " + JSON.stringify(payload));
      }
      const parsed = parseCatalogCsv(csv);
      assert.deepEqual(parsed.errors, []);
      assert.equal(unprotectCell(protectCell(payload)), payload);
    }
  });

  test("commas, quotes and newlines are quoted so columns never shift", () => {
    const tricky = 'Name, with comma and "quotes"\nand a new line';
    const catalog: CurrentCatalog = {
      products: [product({ name: tricky, description: "=1,2" })],
      categories: [{ id: "c1", slug: "game-top-ups", name: "Game top-ups" }],
    };
    const csv = rowsToCsv(catalogToRows(catalog));
    assert.ok(csv.includes('"Name, with comma and ""quotes""\nand a new line"'));
    const table = Papa.parse<string[]>(csv.replace(/^\uFEFF/, "")).data.filter((r) => r.length > 1);
    assert.equal(table.length, 2);
    assert.equal(table[0]!.length, table[1]!.length);
    const parsed = parseCatalogCsv(csv);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.rows[0]!.values.product_name, tricky);
    assert.equal(parsed.rows[0]!.values.description, "=1,2");
  });
});

describe("homepage hero print layout", () => {
  const css = read("styles.css");
  const printBlocks = css.slice(css.indexOf("Homepage hero carousel and promo tiles on paper"));

  test("print rules let hero cards grow and show the full text", () => {
    assert.ok(printBlocks.length > 0);
    assert.match(printBlocks, /\[data-hero-card\] \{[^}]*height: auto !important/);
    assert.match(printBlocks, /\[data-hero-card\] \{[^}]*overflow: visible !important/);
    assert.match(printBlocks, /\[data-hero-body\][^{]*\{[^}]*-webkit-line-clamp: unset !important/);
    assert.match(printBlocks, /\[data-hero-viewport\] \{[^}]*overflow: visible !important/);
    assert.match(printBlocks, /@media print/);
  });

  test("hero and promo markup carry the print hooks", () => {
    const hero = read("components/home/hero-carousel.tsx");
    for (const hook of ["data-hero-carousel", "data-hero-viewport", "data-hero-track", "data-hero-slide", "data-hero-card", "data-hero-body", "data-hero-art"]) {
      assert.ok(hero.includes(hook), hook);
    }
    assert.match(read("routes/index.tsx"), /data-promo-tile/);
  });
});

describe("public route landmarks in source", () => {
  const publicRoutes = [
    "routes/index.tsx", "routes/catalog.tsx", "routes/categories.index.tsx", "routes/categories.$slug.tsx", "routes/products.index.tsx",
    "routes/products.$slug.tsx", "routes/deals.tsx", "routes/faq.tsx", "routes/about.tsx", "routes/how-it-works.tsx", "routes/support.tsx",
    "routes/track-order.tsx", "routes/policies/index.tsx", "routes/policies/privacy.tsx", "routes/policies/terms.tsx", "routes/policies/refunds.tsx",
    "routes/policies/delivery.tsx", "routes/guides.$slug.tsx",
  ];

  test("each public route renders exactly one main landmark that is the skip-link target", () => {
    for (const rel of publicRoutes) {
      const source = read(rel);
      const mains = source.match(/<main\b/g) ?? [];
      assert.equal(mains.length, 1, rel + " main count");
      assert.match(source, /<main id="main-content"/, rel);
    }
    assert.match(read("routes/__root.tsx"), /href="#main-content"/);
  });
});
