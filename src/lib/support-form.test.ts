import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  clearSupportFieldError,
  firstInvalidSupportField,
  validateSupportForm,
} from "./support-form";

const support = readFileSync(new URL("../routes/support.tsx", import.meta.url), "utf8");
const checkout = readFileSync(new URL("../routes/checkout.tsx", import.meta.url), "utf8");

describe("/support form validation", () => {
  test("an empty description is reported on the description field", () => {
    assert.deepEqual(validateSupportForm({ issueType: "Delayed delivery", orderNumber: "", description: "   " }), {
      description: "Please describe the problem in at least a few words.",
    });
  });

  test("a valid request, with or without an order number, has no field errors", () => {
    assert.deepEqual(validateSupportForm({ issueType: "Refund request", orderNumber: "", description: "My code did not work" }), {});
    assert.deepEqual(validateSupportForm({ issueType: "Refund request", orderNumber: "MT123", description: "My code did not work" }), {});
  });

  test("an unknown issue type and an over-long order number are reported on their own fields", () => {
    const errors = validateSupportForm({ issueType: "Made up", orderNumber: "A".repeat(41), description: "Valid text here" });
    assert.equal(errors.issueType, "Choose a valid issue type.");
    assert.equal(errors.orderNumber, "Order number must be 40 characters or fewer.");
    assert.equal(errors.description, undefined);
  });

  test("the first invalid field follows form order", () => {
    assert.equal(firstInvalidSupportField({ description: "x", orderNumber: "y" }), "orderNumber");
    assert.equal(firstInvalidSupportField({ description: "x", issueType: "z" }), "issueType");
    assert.equal(firstInvalidSupportField({ description: "x" }), "description");
    assert.equal(firstInvalidSupportField({}), null);
  });
});

describe("/support live error clearing", () => {
  test("editing a field clears only that field's error", () => {
    const errors = { orderNumber: "Order number must be 40 characters or fewer.", description: "Please describe the problem in at least a few words." };
    assert.deepEqual(clearSupportFieldError(errors, "description"), { orderNumber: "Order number must be 40 characters or fewer." });
    assert.deepEqual(clearSupportFieldError(errors, "issueType"), errors);
    assert.equal(clearSupportFieldError(errors, "issueType"), errors);
  });

  test("each support field clears its own error as the shopper edits it", () => {
    assert.match(support, /setIssueType\(restoreSupportIssueType\(event\.target\.value\)\);\s*clearFieldError\("issueType"\);/);
    assert.match(support, /setOrderNumber\(event\.target\.value\);\s*clearFieldError\("orderNumber"\);/);
    assert.match(support, /setDescription\(event\.target\.value\);\s*clearFieldError\("description"\);/);
  });
});

describe("/support form accessibility markup", () => {
  test("field errors sit outside their labels", () => {
    for (const id of ["support-issue-error", "support-order-error", "support-description-error"]) {
      const at = support.indexOf(`id="${id}"`);
      assert.ok(at > 0, id);
      const before = support.slice(0, at);
      assert.ok(before.lastIndexOf("</label>") > before.lastIndexOf("<label"), id);
    }
  });

  test("invalid fields are linked to their own error with aria-invalid and aria-describedby", () => {
    assert.match(support, /aria-invalid=\{fieldErrors\.issueType \? true : undefined\}\s*aria-describedby=\{fieldErrors\.issueType \? "support-issue-error" : undefined\}/);
    assert.match(support, /aria-invalid=\{fieldErrors\.orderNumber \? true : undefined\}\s*aria-describedby=\{fieldErrors\.orderNumber \? "support-order-error" : undefined\}/);
    assert.match(support, /aria-invalid=\{fieldErrors\.description \? true : undefined\}/);
    assert.match(support, /fieldErrors\.description \? "support-description-safety support-description-error" : "support-description-safety"/);
  });

  test("a failed submit focuses the first invalid field", () => {
    assert.match(support, /const firstInvalid = firstInvalidSupportField\(nextErrors\);/);
    assert.match(support, /window\.setTimeout\(\(\) => target\.current\?\.focus\(\), 0\);/);
  });

  test("inputs, the select, the textarea and the submit button keep 44px tap targets", () => {
    for (const id of ["support-issue", "support-order", "support-description"]) {
      const start = support.indexOf(`id="${id}"`);
      const tag = support.slice(start, support.indexOf("/>", start) + 2 > start ? support.length : support.length);
      assert.match(tag.slice(0, 1500), /min-h-11/, id);
    }
    assert.match(support, /<Button type="submit" className="min-h-11"/);
  });

  test("fields carry names and autocomplete hints", () => {
    assert.match(support, /id="support-order"[\s\S]{0,80}autoComplete="off"/);
    assert.match(support, /id="support-description"[\s\S]{0,80}autoComplete="off"/);
    assert.match(support, /name="issueType"/);
    assert.match(support, /name="orderNumber"/);
    assert.match(support, /name="description"/);
  });
});

describe("/checkout retry feedback markup", () => {
  test("a failed user Retry announces a polite status message", () => {
    assert.match(checkout, /export const PAYMENT_RETRY_FAILED_STATUS = "Still could not load payment details\. Try again or contact support on WhatsApp\.";/);
    assert.match(checkout, /if \(stillUnavailable\) setPayRetryStatus\(PAYMENT_RETRY_FAILED_STATUS\);/);
    assert.match(checkout, /<p id="payment-retry-status" role="status" aria-live="polite"/);
    assert.match(checkout, /aria-describedby="payment-retry-status"/);
  });

  test("only a shopper-initiated Retry sets the retry status or moves focus", () => {
    assert.match(checkout, /onRetry=\{\(\) => void refreshPay\(true\)\}/);
    assert.equal((checkout.match(/refreshPay\(true\)/g) ?? []).length, 2);
    assert.match(checkout, /useEffect\(\(\) => \{ void refreshPay\(\); \}, \[refreshPay\]\);/);
    assert.match(checkout, /if \(byUser\) \{\s*const stillUnavailable/);
  });

  test("a successful Retry moves focus to a focusable payment heading", () => {
    assert.match(checkout, /else payRetryFocusPending\.current = true;/);
    assert.match(checkout, /document\.getElementById\("h-payment-details"\) \?\? document\.getElementById\("h-payment"\)/);
    assert.match(checkout, /<h2 id=\{id\} tabIndex=\{-1\}/);
    assert.match(checkout, /<h3 id="h-payment-details" tabIndex=\{-1\}/);
  });
});
