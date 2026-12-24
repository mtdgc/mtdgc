import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

const checkout = readFileSync(new URL("../routes/checkout.tsx", import.meta.url), "utf8");
const retryComponent = checkout.slice(checkout.indexOf("function PaymentSettingsRetry("));

describe("/checkout payment-settings Retry keeps keyboard focus", () => {
  test("the shared Retry button uses aria-disabled and aria-busy instead of native disabled", () => {
    assert.ok(retryComponent.length > 0);
    assert.match(retryComponent, /aria-disabled={retrying \|\| undefined}/);
    assert.match(retryComponent, /aria-busy={retrying \|\| undefined}/);
    assert.doesNotMatch(retryComponent, /\sdisabled={/);
    assert.match(retryComponent, /onClick={\(\) => \{ if \(retrying\) return; onRetry\(\); \}\}/);
  });

  test("the Retry button keeps busy styling, a 44px tap target and describes the polite status", () => {
    assert.match(retryComponent, /className={retrying \? "min-h-11 cursor-not-allowed opacity-60" : "min-h-11"}/);
    assert.match(retryComponent, /aria-describedby="payment-retry-status"/);
    assert.match(retryComponent, /<p id="payment-retry-status" role="status" aria-live="polite"/);
  });

  test("both the payment-step and confirmation-screen Retry use the same shared component", () => {
    assert.equal((checkout.match(/<PaymentSettingsRetry /g) ?? []).length, 2);
    assert.match(checkout, /\{currency !== "AUD" && payUnavailable && \(\s*<PaymentSettingsRetry/);
    assert.match(checkout, /\) : payUnavailable \? \(\s*<PaymentSettingsRetry/);
  });

  test("a successful user Retry still moves focus to the payment heading", () => {
    assert.match(checkout, /else payRetryFocusPending\.current = true;/);
    assert.match(checkout, /const heading = document\.getElementById\("h-payment-details"\) \?\? document\.getElementById\("h-payment"\);\s*heading\?\.focus\(\);/);
  });

  test("a failed user Retry updates the polite status without moving focus", () => {
    assert.match(checkout, /if \(stillUnavailable\) setPayRetryStatus\(PAYMENT_RETRY_FAILED_STATUS\);/);
    assert.match(checkout, /if \(byUser\) \{\s*setPayRetryStatus\(""\);\s*\}/);
  });
});
