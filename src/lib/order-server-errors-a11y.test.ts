import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  ORDER_UNLOCK_CONTACT_INVALID_MESSAGE,
  ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE,
  orderPageStatusAnnouncement,
  validateOrderUnlockContact,
} from "./order-unlock-form";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const orders = read("./orders.functions.ts");
const orderPage = read("../routes/order.$orderNumber.tsx");
const trackOrder = read("../routes/track-order.tsx");
const checkout = read("../routes/checkout.tsx");
const serverClient = read("../integrations/supabase/client.server.ts");

function section(start: string, end?: string): string {
  const from = orders.indexOf(start);
  assert.ok(from >= 0, start);
  const to = end ? orders.indexOf(end, from + start.length) : orders.length;
  assert.ok(to > from, end ?? "end");
  return orders.slice(from, to);
}

const RAW_LEAK = /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_URL|Missing Supabase|error\.message|caught\.message|String\((?:error|caught)\)|\.stack/;

describe("safe server-error handling across orders.functions.ts", () => {
  const cases: { name: string; body: string; safe: RegExp }[] = [
    {
      name: "lookupOrder",
      body: section("export const lookupOrder", "async function findOrderForLookup"),
      safe: /return \{ status: "unavailable" as const, message: ORDER_LOOKUP_UNAVAILABLE_MESSAGE \}/,
    },
    {
      name: "getOrderForViewer",
      body: section("export const getOrderForViewer", "async function loadOrderForViewer"),
      safe: /return \{ status: "unavailable" as const \}/,
    },
    {
      name: "getPaymentSettings",
      body: section("export const getPaymentSettings", "async function loadPaymentSettings"),
      safe: /return \{ configured: false as const, unavailable: true as const \}/,
    },
    {
      name: "submitPaymentProof",
      body: section("export const submitPaymentProof", "async function savePaymentProof"),
      safe: /return \{ ok: false as const, error: PAYMENT_PROOF_UNAVAILABLE_MESSAGE \}/,
    },
    {
      name: "placeOrder",
      body: section("export const placeOrder", "async function saveOrder"),
      safe: /return \{ status: "unavailable" as const, message: CHECKOUT_GENERIC_ERROR \}/,
    },
  ];

  for (const { name, body, safe } of cases) {
    test(`${name} catches configuration, database and network failures and returns a safe result`, () => {
      assert.match(body, /try \{/);
      assert.match(body, /\} catch(?: \(\w+\))? \{/);
      assert.match(body, safe);
      assert.doesNotMatch(body, RAW_LEAK);
    });

    test(`${name} logs only a fixed non-PII diagnostic`, () => {
      const logs = body.match(/console\.\w+\([^;]*\)/g) ?? [];
      assert.ok(logs.length >= 1, name);
      for (const line of logs) {
        assert.match(line, /^console\.error\("\[orders\] [a-z ]+"\)$/, line);
      }
    });
  }

  test("placeOrder still rethrows known customer-facing outcomes such as the confirmation prompt", () => {
    const body = section("export const placeOrder", "async function saveOrder");
    assert.match(body, /if \(isExpectedPlaceOrderError\(caught\)\) throw caught;/);
  });

  test("listMyOrders wraps the auth middleware so missing configuration or auth failures never leak raw text", () => {
    const wrapper = section("const safeOrderListErrors", "export const listMyOrders");
    assert.match(wrapper, /return await next\(\)/);
    assert.match(wrapper, /throw new Error\("We could not load your orders\."\)/);
    assert.doesNotMatch(wrapper, RAW_LEAK);
    assert.match(orders, /\.middleware\(\[safeOrderListErrors, requireSupabaseAuth\]\)/);
  });

  test("service-role client initialization failures are caught by every order server function that uses it", () => {
    assert.match(serverClient, /throw new Error\(SERVER_DATABASE_CONFIG_UNAVAILABLE_MESSAGE\)/);
    for (const inner of ["async function saveOrder", "async function findOrderForLookup", "async function loadOrderForViewer", "async function loadPaymentSettings", "async function savePaymentProof"]) {
      assert.match(section(inner), /await import\("@\/integrations\/supabase\/client\.server"\)/, inner);
    }
  });

  test("the service-role configuration log line does not name environment variables", () => {
    const logs = serverClient.match(/console\.\w+\([^;]*\);/g) ?? [];
    assert.ok(logs.length >= 1);
    for (const line of logs) assert.doesNotMatch(line, /SUPABASE_|SERVICE_ROLE|missing\.join|\$\{message\}/i, line);
  });

  test("failed order queries are treated as unavailable instead of not found or locked", () => {
    assert.match(section("async function findOrderForLookup", "export const listMyOrders"), /if \(orderError\) throw new Error/);
    assert.match(section("async function savePaymentProof"), /if \(orderError\) throw new Error/);
    assert.match(section("async function loadOrderForViewer", "export const getPaymentSettings"), /else if \(viewerResult\.error\)/);
  });

  test("safe unavailable messages contain no configuration names, stack traces or database wording", () => {
    const messages = orders.match(/export const (?:ORDER_LOOKUP|PAYMENT_PROOF)_UNAVAILABLE_MESSAGE =\s*"([^"]+)"/g) ?? [];
    assert.equal(messages.length, 2);
    for (const m of messages) assert.doesNotMatch(m, /SUPABASE|postgres|database|env|stack/i);
  });

  test("track-order and checkout render the safe unavailable results", () => {
    assert.match(trackOrder, /result\.status === "rate_limited" \|\| result\.status === "unavailable"\) setFormError\(result\.message\)/);
    assert.match(checkout, /if \(result\.status === "unavailable"\) \{[\s\S]*?setPlaceError\(checkoutErrorMessage\(result\.message\)\)/);
  });
});

describe("/order/$orderNumber unlock form accessibility", () => {
  test("contact validation matches the track-order rules", () => {
    assert.equal(validateOrderUnlockContact(""), ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE);
    assert.equal(validateOrderUnlockContact("  "), ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE);
    assert.equal(validateOrderUnlockContact("ab"), ORDER_UNLOCK_CONTACT_REQUIRED_MESSAGE);
    assert.equal(validateOrderUnlockContact("not-an-email"), ORDER_UNLOCK_CONTACT_INVALID_MESSAGE);
    assert.equal(validateOrderUnlockContact("12345"), ORDER_UNLOCK_CONTACT_INVALID_MESSAGE);
    assert.equal(validateOrderUnlockContact("test@example.com"), "");
    assert.equal(validateOrderUnlockContact("+977 98-0000 0000"), "");
    assert.equal(validateOrderUnlockContact("9800000000"), "");
  });

  test("the error message sits outside the label and is linked with aria-invalid and aria-describedby", () => {
    const labels = orderPage.match(/<label\b[\s\S]*?<\/label>/g) ?? [];
    assert.equal(labels.length, 1);
    assert.doesNotMatch(labels[0]!, /order-contact-error|contactError/);
    assert.match(orderPage, /<label htmlFor="order-contact"/);
    assert.match(orderPage, /aria-invalid=\{contactError \? true : undefined\}/);
    assert.match(orderPage, /aria-describedby=\{contactError \? "order-contact-error" : undefined\}/);
    assert.match(orderPage, /\{contactError && <p id="order-contact-error" className=/);
    assert.doesNotMatch(orderPage, /id="order-contact-error" role="alert"/);
  });

  test("editing the field clears its error and a failed submit focuses the invalid input", () => {
    assert.match(orderPage, /onChange=\{\(e\) => \{\s*setContact\(e\.target\.value\);[\s\S]*?if \(contactError\) setContactError\(""\);/);
    assert.match(orderPage, /const problem = validateOrderUnlockContact\(contact\);\s*if \(problem\) \{\s*setContactError\(problem\);\s*contactInput\.current\?\.focus\(\);/);
    assert.doesNotMatch(orderPage, /contact\.trim\(\)\.length < 3\) return/);
    assert.match(orderPage, /<form[\s\S]*?onSubmit=\{submitUnlock\}\s*noValidate/);
  });

  test("the unlock input and submit button keep 44px tap targets", () => {
    assert.match(orderPage, /id="order-contact"[\s\S]*?className="min-h-11/);
    assert.match(orderPage, /<Button type="submit" className="min-h-11"/);
  });
});

describe("/order/$orderNumber live-region and focus management", () => {
  test("every state has a polite announcement", () => {
    assert.equal(orderPageStatusAnnouncement("loading"), "Loading your order.");
    for (const state of ["locked", "limited", "unavailable", "found"] as const) {
      const text = orderPageStatusAnnouncement(state);
      assert.ok(text.length > 10, state);
      assert.doesNotMatch(text, /SUPABASE|error:/i);
    }
    assert.notEqual(orderPageStatusAnnouncement("locked"), orderPageStatusAnnouncement("unavailable"));
  });

  test("the page renders a polite live region that tracks the current state", () => {
    assert.match(orderPage, /<p role="status" aria-live="polite" aria-atomic="true" className="sr-only">\{orderPageStatusAnnouncement\(state\)\}<\/p>/);
  });

  test("focus moves to the fallback heading only after a user-initiated unlock submit ends unavailable", () => {
    assert.match(orderPage, /const userActed = useRef\(false\)/);
    assert.match(orderPage, /if \(state === "unavailable" && userActed\.current\) \{\s*userActed\.current = false;\s*unavailableHeading\.current\?\.focus\(\);/);
    assert.match(orderPage, /<h2 ref=\{unavailableHeading\} id="order-unavailable-heading" tabIndex=\{-1\}/);
    // The unlock submit marks the action as user initiated.
    assert.match(orderPage, /setContactError\(""\);\s*userActed\.current = true;/);
    // The initial load effect never marks a user action.
    const start = orderPage.indexOf("    const request = ++orderRequest.current;");
    const end = orderPage.indexOf("}, [orderNumber]);", start);
    assert.ok(start >= 0 && end > start, "initial load effect found");
    const initial = orderPage.slice(start, end);
    assert.doesNotMatch(initial, /userActed/);
  });

  test("the unavailable fallback uses the focus-safe Retry button and a polite retry status", () => {
    assert.match(orderPage, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{\(\) => \{ void retryUnavailable\(\); \}\} statusId="order-retry-status" label="Try again" \/>/);
    assert.match(orderPage, /<RetryStatus id="order-retry-status" message=\{retryStatus\} \/>/);
    // The fallback and its button stay mounted while retrying, so focus never drops to <body>.
    const start = orderPage.indexOf("async function retryUnavailable");
    const retry = orderPage.slice(start, orderPage.indexOf("useEffect(() => {", start));
    assert.ok(start > 0 && retry.length > 0);
    assert.doesNotMatch(retry, /setState\("loading"\)|userActed/);
    assert.match(retry, /setRetryStatus\(RETRYING_STATUS\)/);
    assert.match(retry, /setRetryStatus\(next === "unavailable" \? ORDER_RETRY_FAILED_STATUS : ""\)/);
    // A retry never renders a native disabled button.
    // Match the rendered found section exactly; earlier code may mention `state === "found" && order` too.
    const fallback = orderPage.slice(orderPage.indexOf('state === "unavailable" && ('), orderPage.indexOf('{state === "found" && order && ('));
    assert.ok(fallback.length > 0);
    assert.doesNotMatch(fallback, /disabled=\{busy\}/);
  });
});
