import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { KNOWN_ADMIN_MESSAGES, KNOWN_ADMIN_PATTERNS, isKnownAdminMessage } from "./admin-known-errors";
import { EXPECTED_ADMIN_MESSAGES, EXPECTED_ADMIN_PATTERNS, isExpectedAdminError } from "./safe-server-errors";
import { adminSafeErrorMessage, isExpectedAdminUiMessage } from "./admin-safe-errors";
import {
  CSV_FILE_EMPTY_MESSAGE,
  CSV_FILE_READ_FAILED_MESSAGE,
  CSV_FILE_TOO_LARGE_MESSAGE,
  CSV_FILE_UNSUPPORTED_TYPE_MESSAGE,
  MAX_IMPORT_BYTES,
  csvFileValidationError,
} from "./catalog-csv";
import { ADMIN_TABS, ADMIN_TAB_LABELS, adminTabId, adminTabPanelId, nextAdminTabIndex } from "./admin-tabs";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

describe("shared admin error allowlist", () => {
  test("server and admin UI helpers use the same canonical allowlist", () => {
    assert.equal(EXPECTED_ADMIN_MESSAGES, KNOWN_ADMIN_MESSAGES);
    assert.equal(EXPECTED_ADMIN_PATTERNS, KNOWN_ADMIN_PATTERNS);
    assert.match(read("lib/safe-server-errors.ts"), /from "@\/lib\/admin-known-errors"/);
    assert.match(read("lib/admin-safe-errors.ts"), /from "@\/lib\/admin-known-errors"/);
    assert.doesNotMatch(read("lib/safe-server-errors.ts"), /new Set\(\[\s*"Add a note/);
    assert.doesNotMatch(read("lib/admin-safe-errors.ts"), /EXPECTED_ADMIN_UI_MESSAGES/);
  });

  test("the shared module has no server-only or framework imports", () => {
    const shared = read("lib/admin-known-errors.ts");
    const imports = [...shared.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
    for (const specifier of imports) {
      assert.ok(["@/lib/payment-verification", "@/lib/supplier-safety", "@/lib/unit-economics"].includes(specifier!), specifier);
    }
    assert.doesNotMatch(shared, /@tanstack|supabase|\.server/);
  });

  test("messages that admin server functions throw on purpose are no longer rewritten by the server envelope", () => {
    for (const message of [
      "Could not save the product",
      "Could not save the option",
      "Could not save the category",
      "Could not create the product",
      "Could not update the product",
      "Could not find a free option code",
      "Could not find a free option code for the copy",
      "Could not find a free web address for the copy",
      "Add a note before rejecting a payment.",
    ]) {
      assert.ok(isKnownAdminMessage(message), message);
      assert.ok(isExpectedAdminError(new Error(message)), message);
      assert.equal(adminSafeErrorMessage(new Error(message), "fallback"), message);
    }
  });

  test("server and UI agree on every known message and on unknown failures", () => {
    for (const message of KNOWN_ADMIN_MESSAGES) {
      assert.equal(isExpectedAdminError(new Error(message)), isExpectedAdminUiMessage(message), message);
    }
    for (const message of ["duplicate key value violates unique constraint", "SUPABASE_SERVICE_ROLE_KEY missing", "Failed to fetch", ""]) {
      assert.equal(isExpectedAdminError(new Error(message)), false, message);
      assert.equal(isExpectedAdminUiMessage(message), false, message);
    }
    assert.equal(isExpectedAdminError(new Error("Cannot change dispute status from open to closed.")), true);
  });
});

describe("catalog CSV file checks", () => {
  test("too large, empty and unsupported files get the panel's own clean messages", () => {
    assert.equal(csvFileValidationError({ name: "products.csv", size: MAX_IMPORT_BYTES + 1, type: "text/csv" }), CSV_FILE_TOO_LARGE_MESSAGE);
    assert.equal(csvFileValidationError({ name: "products.csv", size: 0, type: "text/csv" }), CSV_FILE_EMPTY_MESSAGE);
    assert.equal(csvFileValidationError({ name: "photo.png", size: 100, type: "image/png" }), CSV_FILE_UNSUPPORTED_TYPE_MESSAGE);
    assert.equal(csvFileValidationError({ name: "sheet.xlsx", size: 100, type: "" }), CSV_FILE_UNSUPPORTED_TYPE_MESSAGE);
  });

  test("CSV files are accepted even when the browser reports an empty or spreadsheet type", () => {
    assert.equal(csvFileValidationError({ name: "products.csv", size: 100, type: "" }), null);
    assert.equal(csvFileValidationError({ name: "Products.CSV", size: 100, type: "application/vnd.ms-excel" }), null);
    assert.equal(csvFileValidationError({ name: "products", size: 100, type: "text/csv" }), null);
    assert.equal(csvFileValidationError({ name: "products.csv", size: MAX_IMPORT_BYTES, type: "text/csv" }), null);
  });

  test("the panel checks the file before reading it and keeps unexpected failures on the safe mapper", () => {
    const panel = read("components/admin/catalog-csv-panel.tsx");
    assert.match(panel, /const fileProblem = csvFileValidationError\(file\);/);
    assert.match(panel, /text = await file\.text\(\);\s*\} catch \{\s*setError\(CSV_FILE_READ_FAILED_MESSAGE\);/);
    assert.match(panel, /if \(!text\.trim\(\)\) \{ setError\(CSV_FILE_EMPTY_MESSAGE\)/);
    assert.match(panel, /setError\(adminSafeErrorMessage\(err, CSV_FILE_READ_FAILED_MESSAGE\)\)/);
    assert.ok(CSV_FILE_READ_FAILED_MESSAGE.startsWith("Could not read that file."));
  });
});

describe("order detail inline save errors", () => {
  const panel = read("components/admin/order-detail-panel.tsx");

  test("load errors and save errors are kept apart", () => {
    assert.match(panel, /const \[loadError, setLoadError\] = useState\(""\)/);
    assert.match(panel, /const \[saveError, setSaveError\] = useState</);
    assert.match(panel, /: loadError \? <div className="mt-6"><p role="alert"/);
    assert.doesNotMatch(panel, /\berror \? <div/);
  });

  test("a failed status or note save shows an inline alert and keeps the order on screen", () => {
    assert.match(panel, /setSaveError\(\{ target: "status", message: adminSafeErrorMessage\(error, "Could not save the status\. Please try again\."\) \}\)/);
    assert.match(panel, /setSaveError\(\{ target: "note", message: adminSafeErrorMessage\(error, "Could not save the note\. Please try again\."\) \}\)/);
    assert.match(panel, /saveError\?\.target === "status" && <p role="alert"/);
    assert.match(panel, /saveError\?\.target === "note" && <p id="admin-order-note-error" role="alert"/);
    assert.doesNotMatch(panel, /catch \{ setError\("Could not save the note/);
  });

  test("save errors clear on retry, on editing the note, and when another order opens", () => {
    assert.match(panel, /setBusy\(true\); setSaveError\(null\);\s*try \{ await saveStatus/);
    assert.match(panel, /if \(!note\.trim\(\) \|\| busy(?: \|\| !saveGuard\.current\.begin\(\))?\) return; setBusy\(true\); setSaveError\(null\)/);
    assert.match(panel, /if \(saveError\?\.target === "note"\) setSaveError\(null\)/);
    assert.match(panel, /useEffect\(\(\) => \{ setNote\(""\); setSaveError\(null\); void load\(\); \}, \[load\]\)/);
  });
});

describe("admin tablist keyboard navigation", () => {
  test("arrow keys wrap around, Home and End jump to the ends", () => {
    assert.equal(nextAdminTabIndex(0, "ArrowRight", 10), 1);
    assert.equal(nextAdminTabIndex(9, "ArrowRight", 10), 0);
    assert.equal(nextAdminTabIndex(0, "ArrowLeft", 10), 9);
    assert.equal(nextAdminTabIndex(3, "ArrowLeft", 10), 2);
    assert.equal(nextAdminTabIndex(4, "Home", 10), 0);
    assert.equal(nextAdminTabIndex(4, "End", 10), 9);
  });

  test("other keys and empty tablists are not handled", () => {
    for (const key of ["Tab", "Enter", " ", "ArrowDown", "ArrowUp", "a"]) assert.equal(nextAdminTabIndex(1, key, 10), null, key);
    assert.equal(nextAdminTabIndex(0, "ArrowRight", 0), null);
  });

  test("the admin route uses roving tabindex, tab semantics and the keyboard helper", () => {
    const route = read("routes/_authenticated/admin.tsx");
    assert.match(route, /role="tablist" aria-label="Admin sections"/);
    assert.match(route, /role="tab" aria-selected=\{tab === t\} tabIndex=\{tab === t \? 0 : -1\}/);
    assert.match(route, /onKeyDown=\{\(event\) => onTabKeyDown\(event, index\)\}/);
    assert.match(route, /nextAdminTabIndex\(index, event\.key, ADMIN_TABS\.length\)/);
    // Ten active panels, one hidden placeholder template for inactive tabs, and the loading fallback panel.
    assert.equal((route.match(/role="tabpanel"/g) ?? []).length, ADMIN_TABS.length + 2);
    assert.equal(ADMIN_TABS.length, 10);
    for (const tab of ADMIN_TABS) {
      assert.equal(adminTabId(tab), "admin-tab-" + tab);
      assert.equal(adminTabPanelId(tab), "admin-" + tab);
      assert.ok(ADMIN_TAB_LABELS[tab].length > 0);
      assert.ok(route.includes('id="admin-' + tab + '" aria-labelledby="admin-tab-' + tab + '"'), tab);
    }
  });
});

describe("storefront standalone CTA tap targets", () => {
  test("the home FAQ link and the product refund policy link are at least 44px tall", () => {
    assert.match(read("routes/index.tsx"), /<Link to="\/faq" className="mt-4 inline-flex min-h-11 items-center/);
    assert.match(read("routes/products.$slug.tsx"), /<Link to="\/policies\/refunds" className="mt-2 inline-flex min-h-11 items-center/);
  });
});
