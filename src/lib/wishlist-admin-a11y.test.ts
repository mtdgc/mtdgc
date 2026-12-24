import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  ADMIN_CATEGORIES_LOAD_FAILED_MESSAGE,
  ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE,
  ADMIN_DATA_LOAD_FAILED_MESSAGE,
  ADMIN_PAYMENT_SETTINGS_LOAD_FAILED_MESSAGE,
  ADMIN_RETRY_FAILED_STATUS,
  ADMIN_RETRYING_STATUS,
  adminSafeErrorMessage,
  isExpectedAdminUiMessage,
} from "./admin-safe-errors";
import { wishlistFocusAfterRemove, wishlistRemovedMessage } from "./wishlist-focus";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const wishlist = read("routes/_authenticated/wishlist.tsx");
const adminRoute = read("routes/_authenticated/admin.tsx");
const ADMIN_DIR = "components/admin";
const adminFiles = readdirSync(join(SRC, ADMIN_DIR)).filter((name) => /\.tsx?$/.test(name)).sort();
const adminSources = Object.fromEntries(adminFiles.map((name) => [name, read(ADMIN_DIR + "/" + name)]));
const panel = (name: string) => adminSources[name]!;

describe("wishlist focus after removal", () => {
  const ids = ["a", "b", "c", "d"];

  test("focuses the item that moves into the removed index (the next item)", () => {
    assert.deepEqual(wishlistFocusAfterRemove(ids, "a"), { kind: "remove", productId: "b" });
    assert.deepEqual(wishlistFocusAfterRemove(ids, "b"), { kind: "remove", productId: "c" });
    assert.deepEqual(wishlistFocusAfterRemove(ids, "c"), { kind: "remove", productId: "d" });
  });

  test("focuses the previous item when the last item is removed", () => {
    assert.deepEqual(wishlistFocusAfterRemove(ids, "d"), { kind: "remove", productId: "c" });
    assert.deepEqual(wishlistFocusAfterRemove(["a", "b"], "b"), { kind: "remove", productId: "a" });
  });

  test("focuses the page heading when the list becomes empty", () => {
    assert.deepEqual(wishlistFocusAfterRemove(["only"], "only"), { kind: "heading" });
    assert.deepEqual(wishlistFocusAfterRemove([], "missing"), { kind: "heading" });
  });

  test("falls back to the first remaining item when the removed id is unknown", () => {
    assert.deepEqual(wishlistFocusAfterRemove(ids, "zz"), { kind: "remove", productId: "a" });
  });

  test("the announcement names the removed product", () => {
    assert.equal(wishlistRemovedMessage("Steam Wallet 1000 NPR"), "Removed Steam Wallet 1000 NPR from your wishlist.");
    assert.equal(wishlistRemovedMessage(null), "Removed a saved product from your wishlist.");
    assert.equal(wishlistRemovedMessage("   "), "Removed a saved product from your wishlist.");
  });
});

describe("wishlist removal markup", () => {
  test("every Remove button is addressable by product id", () => {
    assert.equal(wishlist.match(/data-wishlist-remove=\{row\.product_id\}/g)?.length, 2);
  });

  test("a successful removal schedules focus to the computed target after the DOM updates", () => {
    assert.match(wishlist, /pendingRemoveFocus\.current = wishlistFocusAfterRemove\(before\.map\(\(row\) => row\.product_id\), productId\);/);
    assert.match(wishlist, /requestAnimationFrame\(\(\) => \{/);
    assert.match(wishlist, /'\[data-wishlist-remove="' \+ CSS\.escape\(target\.productId\) \+ '"\]'/);
    assert.match(wishlist, /\(button \?\? headingRef\.current\)\?\.focus\(\);/);
    assert.match(wishlist, /<h1 ref=\{headingRef\} tabIndex=\{-1\}/);
  });

  test("a polite live region announces the removal", () => {
    assert.match(wishlist, /<p role="status" aria-live="polite"[^>]*data-wishlist-remove-status>\{removeStatus\}<\/p>/);
    assert.match(wishlist, /setRemoveStatus\(wishlistRemovedMessage\(removedName\)\);/);
  });
});

describe("admin safe error messages", () => {
  const RAW: unknown[] = [
    new Error("Missing Supabase environment variable(s): SUPABASE_URL"),
    new Error('relation "public.orders" does not exist'),
    new Error("duplicate key value violates unique constraint \"products_slug_key\""),
    new TypeError("Failed to fetch"),
    new Error("Cannot read properties of undefined (reading 'id')"),
    new Error("permission denied for table admin_audit_logs"),
    { message: "JWT expired", code: "PGRST301" },
    { message: "SUPABASE_SERVICE_ROLE_KEY" },
    "stack trace text",
    undefined,
    null,
    42,
  ];

  test("unexpected failures fall back to the fixed message", () => {
    for (const failure of RAW) {
      assert.equal(adminSafeErrorMessage(failure, "Could not save. Please try again."), "Could not save. Please try again.", String(failure));
    }
  });

  test("intentional admin messages and validation messages are preserved", () => {
    for (const message of [
      "That slug is already used",
      "Admin access required",
      "Cannot change dispute status from open to closed.",
      "Option code ABC-1 is already used",
      "This admin action could not be completed right now. Please try again in a few minutes.",
      "Suppliers requiring customer passwords, OTPs, or account credentials cannot be registered.",
      "Unauthorized: Admin access required",
    ]) {
      assert.equal(adminSafeErrorMessage(new Error(message), "fallback message"), message);
      assert.ok(isExpectedAdminUiMessage(message), message);
    }
  });

  test("an expected message that also carries unsafe text is still replaced", () => {
    assert.equal(adminSafeErrorMessage(new Error('Option code x is already used\n    at foo (postgres)'), "safe fallback"), "safe fallback");
  });

  test("fixed admin messages never name configuration or database internals", () => {
    for (const message of [ADMIN_DATA_LOAD_FAILED_MESSAGE, ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE, ADMIN_CATEGORIES_LOAD_FAILED_MESSAGE, ADMIN_PAYMENT_SETTINGS_LOAD_FAILED_MESSAGE, ADMIN_RETRY_FAILED_STATUS, ADMIN_RETRYING_STATUS]) {
      assert.doesNotMatch(message, /SUPABASE|SERVICE_ROLE|environment|relation|JWT|permission denied|fetch|PGRST|postgres/i, message);
    }
  });

  test("the helper is only imported by admin modules, so guest bundles stay free of it", () => {
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
          const text = readFileSync(full, "utf8");
          if (/admin-safe-errors|admin-load-error|admin-retry"/.test(text)) users.push(full.slice(SRC.length + 1));
        }
      }
    };
    walk(SRC);
    for (const file of users) {
      assert.ok(file.startsWith("components/admin/") || file === "routes/_authenticated/admin.tsx" || file.startsWith("lib/admin"), file + " imports admin helpers outside admin modules");
    }
    assert.ok(users.length >= 5);
  });
});

describe("admin load errors, Retry and live regions", () => {
  test("no admin route or panel renders raw error text", () => {
    for (const [name, text] of Object.entries({ ...adminSources, "admin.tsx": adminRoute })) {
      assert.doesNotMatch(text, /instanceof Error \? \w+\.message/, name + " renders error.message");
      assert.doesNotMatch(text, /SUPABASE_/, name);
    }
  });

  test("the admin error banner is an alert with the shared focus-preserving Retry button and a polite status", () => {
    const banner = panel("admin-load-error.tsx");
    assert.match(banner, /<div role="alert"/);
    assert.match(banner, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{onRetry\}/);
    assert.match(banner, /<RetryStatus id=\{statusId\} message=\{retryStatus\} \/>/);
    assert.doesNotMatch(banner, /\sdisabled=\{/);
  });

  test("every admin data-load error state offers the Retry banner", () => {
    assert.match(adminRoute, /\{loadError && \(\s*<AdminLoadError /);
    assert.match(adminRoute, /<OrderDashboardPanel[^>]*onRetry=/);
    assert.match(panel("order-dashboard-panel.tsx"), /error \? <AdminLoadError /);
    for (const name of ["disputes-panel.tsx", "audit-log-panel.tsx", "suppliers-economics-panel.tsx", "verify-panel.tsx", "payments-panel.tsx", "categories-panel.tsx"]) {
      assert.match(panel(name), /<AdminLoadError /, name);
      assert.match(panel(name), /useFocusHeadingAfterRetry\(/, name);
    }
    assert.match(panel("order-detail-panel.tsx"), /<FocusSafeRetryButton retrying=\{retrying\}/);
    assert.doesNotMatch(panel("order-detail-panel.tsx"), /onClick=\{\(\) => void load\(\)\}>Retry</);
  });

  test("retries keep the previous load error until the reload succeeds", () => {
    for (const name of ["disputes-panel.tsx", "audit-log-panel.tsx", "suppliers-economics-panel.tsx", "verify-panel.tsx"]) {
      assert.doesNotMatch(panel(name), /setError\(""\);\n\s*try \{\n\s*(const res = await listDisputesFn|const res = await listLogsFn|const result = await loadAll|setRows\(\(await listFn)/, name);
    }
    assert.match(panel("categories-panel.tsx"), /if \(readError\) \{\s*setLoadFailed\(true\);/);
  });

  test("admin loading states use role=status", () => {
    assert.match(adminRoute, /<p role="status"[^>]*>Loading section\.\.\.<\/p>/);
    assert.match(adminRoute, /\{allowed === null && <p role="status"/);
    assert.match(panel("audit-log-panel.tsx"), /<p role="status"[^>]*>Loading audit log entries\.<\/p>/);
    assert.match(panel("disputes-panel.tsx"), /<p role="status"[^>]*>Loading disputes\.\.\.<\/p>/);
    assert.match(panel("verify-panel.tsx"), /<p role="status"[^>]*>Loading payments\.<\/p>/);
    assert.match(panel("categories-panel.tsx"), /<p role="status"[^>]*>Loading categories\.<\/p>/);
    assert.match(panel("order-dashboard-panel.tsx"), /<p role="status"[^>]*>Loading order dashboard\.<\/p>/);
    assert.match(panel("order-detail-panel.tsx"), /role="status" aria-label="Loading order"/);
  });

  test("admin tabs stay 44px and the dashboard table scrolls inside its own container", () => {
    assert.match(adminRoute, /role="tab"[^>]*className="min-h-11 shrink-0"/);
    assert.match(adminRoute, /role="tablist"[^>]*overflow-x-auto/);
    assert.match(panel("order-dashboard-panel.tsx"), /<div className="max-w-full overflow-x-auto"><table/);
    for (const [name, text] of Object.entries(adminSources)) {
      assert.doesNotMatch(text, /min-h-(?:9|10)\b/, name + " has a control below 44px");
    }
  });

  test("admin panels stay lazy-loaded from the admin route", () => {
    assert.doesNotMatch(adminRoute, /^import \{[^}]*Panel[^}]*\} from "@\/components\/admin\//m);
    assert.ok((adminRoute.match(/lazy\(\(\) => import\("@\/components\/admin\//g) ?? []).length >= 10);
  });
});
