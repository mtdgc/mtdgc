import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  ACCOUNT_RETRY_FAILED_STATUS,
  ORDERS_LOAD_FAILED_MESSAGE,
  ORDERS_RETRY_FAILED_STATUS,
  WISHLIST_LOAD_FAILED_MESSAGE,
  WISHLIST_REMOVE_FAILED_MESSAGE,
  WISHLIST_RETRY_FAILED_STATUS,
  customerSafeErrorMessage,
} from "./customer-safe-errors";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const AUTH_DIR = "routes/_authenticated";
const customerRoutes = readdirSync(join(SRC, AUTH_DIR))
  .filter((name) => /\.tsx?$/.test(name) && !name.startsWith("admin"))
  .sort();
const sources = Object.fromEntries(customerRoutes.map((name) => [name, read(AUTH_DIR + "/" + name)]));
const account = sources["account.tsx"]!;
const orders = sources["orders.tsx"]!;
const wishlist = sources["wishlist.tsx"]!;
const retryComponent = read("components/focus-safe-retry.tsx");

const RAW_FAILURES: unknown[] = [
  new Error("Missing Supabase environment variable(s): SUPABASE_URL"),
  new Error("relation \"public.orders\" does not exist"),
  { message: "JWT expired", code: "PGRST301", details: "secret detail", hint: null },
  { message: "permission denied for table wishlist_items", code: "42501" },
  new TypeError("Failed to fetch"),
  "SUPABASE_SERVICE_ROLE_KEY",
  undefined,
  null,
];

describe("customer-safe error messages", () => {
  test("every failure maps to the fixed message for its context, whatever the raw text", () => {
    for (const failure of RAW_FAILURES) {
      assert.equal(customerSafeErrorMessage(failure, "orders-load"), ORDERS_LOAD_FAILED_MESSAGE);
      assert.equal(customerSafeErrorMessage(failure, "wishlist-load"), WISHLIST_LOAD_FAILED_MESSAGE);
      assert.equal(customerSafeErrorMessage(failure, "wishlist-remove"), WISHLIST_REMOVE_FAILED_MESSAGE);
      assert.equal(customerSafeErrorMessage(failure, "account-load"), "Your account details could not be loaded right now. Please try again.");
    }
  });

  test("no customer-facing message names configuration, database objects or raw network errors", () => {
    const messages = [
      ORDERS_LOAD_FAILED_MESSAGE,
      ORDERS_RETRY_FAILED_STATUS,
      WISHLIST_LOAD_FAILED_MESSAGE,
      WISHLIST_RETRY_FAILED_STATUS,
      WISHLIST_REMOVE_FAILED_MESSAGE,
      ACCOUNT_RETRY_FAILED_STATUS,
    ];
    for (const message of messages) {
      assert.doesNotMatch(message, /SUPABASE|SERVICE_ROLE|environment|relation|JWT|permission denied|fetch|PGRST|postgres/i, message);
      assert.ok(message.length > 10);
    }
  });
});

describe("customer authenticated routes", () => {
  test("the customer routes under _authenticated are account, orders, wishlist and the layout", () => {
    assert.deepEqual(customerRoutes, ["account.tsx", "orders.tsx", "route.tsx", "wishlist.tsx"]);
  });

  test("no customer authenticated route renders raw error text", () => {
    for (const [name, text] of Object.entries(sources)) {
      assert.doesNotMatch(text, /\.message\b/, name + " reads error.message");
      assert.doesNotMatch(text, /String\((?:error|err|failure|caught)\)/, name);
      assert.doesNotMatch(text, /SUPABASE_/, name);
    }
  });

  test("orders and wishlist map load and remove failures through the safe helper", () => {
    assert.match(orders, /customerSafeErrorMessage\(failure, "orders-load"\)/);
    assert.match(orders, /\{customerSafeErrorMessage\(null, "orders-load"\)\}/);
    assert.match(wishlist, /customerSafeErrorMessage\(failure, "wishlist-load"\)/);
    assert.match(wishlist, /customerSafeErrorMessage\(failure, "wishlist-remove"\)/);
  });

  test("every Retry button uses the shared focus-preserving component", () => {
    assert.match(account, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{retryLoad\}/);
    assert.match(orders, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{retry\}/);
    assert.match(wishlist, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{\(\) => void retry\(\)\}/);
    for (const [name, text] of [["account", account], ["orders", orders], ["wishlist", wishlist]] as const) {
      assert.doesNotMatch(text, /onClick=\{(?:retryLoad|load)\}>(?:Retry|Try again)</, name + " still uses a plain Retry button");
    }
  });

  test("the shared Retry button is aria-disabled and aria-busy, never natively disabled, with a 44px target", () => {
    assert.match(retryComponent, /aria-disabled=\{retrying \|\| undefined\}/);
    assert.match(retryComponent, /aria-busy=\{retrying \|\| undefined\}/);
    assert.doesNotMatch(retryComponent, /\sdisabled=\{/);
    assert.match(retryComponent, /if \(retrying\) return;\s*onRetry\(\);/);
    assert.match(retryComponent, /retrying \? "min-h-11 cursor-not-allowed opacity-60" : "min-h-11"/);
    assert.match(retryComponent, /aria-describedby=\{statusId\}/);
    assert.match(retryComponent, /<p id=\{id\} role="status" aria-live="polite"/);
  });

  test("a retry keeps the error alert mounted so the button is not removed under keyboard focus", () => {
    // Account: a retry does not clear the load error or switch back to the loading state at the start.
    assert.match(account, /const isRetry = retryingLoad\.current;\s*if \(isRetry\) \{\s*setRetrying\(true\);/);
    assert.match(account, /\} else \{\s*setLoading\(true\);\s*setLoadError\(false\);\s*\}/);
    assert.match(account, /if \(retryingLoad\.current\) return;/);
    // Orders: retry does not reset orders to null or clear the error before the result arrives.
    const ordersRetry = orders.slice(orders.indexOf("const retry = useCallback"), orders.indexOf("focusHeadingAfterRetry.current = true;", orders.indexOf("const retry = useCallback")));
    assert.ok(ordersRetry.length > 0);
    assert.doesNotMatch(ordersRetry, /setOrders\(null\)/);
    assert.doesNotMatch(ordersRetry, /setError\(false\);\s*setRetrying/);
    // Wishlist: the retry button only shows for a failed load and retry does not clear rows or the error first.
    assert.match(wishlist, /\{rows === null && loadFailed && \(/);
    const wishlistRetry = wishlist.slice(wishlist.indexOf("const retry = async"), wishlist.indexOf("focusHeadingAfterRetry.current = true;", wishlist.indexOf("const retry = async")));
    assert.ok(wishlistRetry.length > 0);
    assert.doesNotMatch(wishlistRetry.slice(0, wishlistRetry.indexOf("const next = await fetchRows();")), /setRows\(null\)|setError\(null\)/);
  });

  test("a successful retry moves focus to the page heading instead of dropping it to body", () => {
    for (const [name, text] of [["account", account], ["orders", orders], ["wishlist", wishlist]] as const) {
      assert.match(text, /focusHeadingAfterRetry\.current = true;/, name);
      assert.match(text, /headingRef\.current\?\.focus\(\);/, name);
      assert.match(text, /<h1 ref=\{headingRef\} tabIndex=\{-1\}/, name);
    }
  });

  test("loading states are polite status regions and failed loads are alerts", () => {
    assert.match(orders, /<p role="status" className="mt-6 text-sm text-muted-foreground">Loading your orders\.<\/p>/);
    assert.match(orders, /<div role="alert"[^>]*data-orders-load-error>/);
    assert.match(wishlist, /<p role="status" className="mt-6 text-sm text-muted-foreground">Loading your saved products\.<\/p>/);
    assert.match(wishlist, /<div role="alert"[^>]*data-wishlist-error>/);
    assert.match(account, /<p role="alert" className="font-display font-medium">\{ACCOUNT_LOAD_FAILED_MESSAGE\}<\/p>/);
    for (const label of ["Loading your orders.", "Loading your wishlist.", "Loading your support requests."]) {
      assert.ok(account.includes('<p role="status" className="mt-2 text-sm text-muted-foreground">' + label + "</p>"), label);
    }
    assert.match(sources["route.tsx"]!, /role="status"/);
  });

  test("a failed account load does not masquerade as empty orders, wishlist or support requests", () => {
    for (const label of ["Your order history is unavailable right now.", "Your wishlist is unavailable right now.", "Your support requests are unavailable right now."]) {
      assert.ok(account.includes(label), label);
    }
    assert.equal((account.match(/\) : loadError \? \(/g) ?? []).length, 3);
  });

  test("wishlist remove buttons keep focus while removing", () => {
    assert.equal((wishlist.match(/aria-disabled=\{removing !== null \|\| undefined\}/g) ?? []).length, 2);
    assert.doesNotMatch(wishlist, /disabled=\{removing !== null\}/);
  });

  test("interactive controls in customer route markup declare 44px minimum height", () => {
    for (const [name, text] of [["account", account], ["orders", orders], ["wishlist", wishlist]] as const) {
      // Tags can contain "=>" in handlers, so read from the tag start to the end of its line or the closing bracket.
      const tags = text.split("\n").filter((line) => /<(?:Button|button|input|select|textarea|summary)\b/.test(line) && !/<FocusSafeRetryButton/.test(line));
      for (const tag of tags) {
        if (/FocusSafeRetryButton/.test(tag)) continue;
        assert.match(tag, /min-h-11/, name + ": " + tag.trim().slice(0, 120));
      }
    }
  });
});
