import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  clearPaymentProofFieldError,
  firstInvalidPaymentProofField,
  hasPaymentProofFieldErrors,
  NO_PAYMENT_PROOF_ERRORS,
  PAYMENT_PROOF_FILE_MISSING_MESSAGE,
  PAYMENT_PROOF_FILE_SIZE_MESSAGE,
  PAYMENT_PROOF_FILE_TYPE_MESSAGE,
  PAYMENT_PROOF_REFERENCE_MESSAGE,
  validatePaymentProofFile,
  validatePaymentProofForm,
  validatePaymentProofReference,
} from "./payment-proof-form";
import { normalizeOrderReference } from "./order-reference";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const proofForm = read("../components/payment-proof-form.tsx");
const orderPage = read("../routes/order.$orderNumber.tsx");
const orders = read("./orders.functions.ts");

const png = { size: 1024, type: "image/png" };

describe("payment-proof per-field validation", () => {
  test("reference must be 4 to 64 trimmed characters", () => {
    assert.equal(validatePaymentProofReference("ABC123"), "");
    assert.equal(validatePaymentProofReference("  ABCD  "), "");
    assert.equal(validatePaymentProofReference("x".repeat(64)), "");
    for (const bad of ["", "   ", "abc", "x".repeat(65)]) {
      assert.equal(validatePaymentProofReference(bad), PAYMENT_PROOF_REFERENCE_MESSAGE, JSON.stringify(bad));
    }
  });

  test("file must be an attached JPG, PNG or WebP of at most 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) assert.equal(validatePaymentProofFile({ size: 10, type }), "");
    assert.equal(validatePaymentProofFile(null), PAYMENT_PROOF_FILE_MISSING_MESSAGE);
    assert.equal(validatePaymentProofFile(undefined), PAYMENT_PROOF_FILE_MISSING_MESSAGE);
    assert.equal(validatePaymentProofFile({ size: 10, type: "application/pdf" }), PAYMENT_PROOF_FILE_TYPE_MESSAGE);
    // No declared type and no file name: the server verifies the real signature, matching checkPaymentProofFile.
    assert.equal(validatePaymentProofFile({ size: 10, type: "" }), "");
    assert.equal(validatePaymentProofFile({ size: 5242881, type: "image/png" }), PAYMENT_PROOF_FILE_SIZE_MESSAGE);
    assert.equal(validatePaymentProofFile({ size: 5242880, type: "image/png" }), "");
  });

  test("a missing file never produces a reference error, and a bad reference never produces a file error", () => {
    assert.deepEqual(validatePaymentProofForm("ABC123", null), { reference: "", file: PAYMENT_PROOF_FILE_MISSING_MESSAGE, form: "" });
    assert.deepEqual(validatePaymentProofForm("ab", png), { reference: PAYMENT_PROOF_REFERENCE_MESSAGE, file: "", form: "" });
  });

  test("both problems are reported together, each on its own field", () => {
    const errors = validatePaymentProofForm("", null);
    assert.equal(errors.reference, PAYMENT_PROOF_REFERENCE_MESSAGE);
    assert.equal(errors.file, PAYMENT_PROOF_FILE_MISSING_MESSAGE);
    assert.equal(hasPaymentProofFieldErrors(errors), true);
    assert.equal(firstInvalidPaymentProofField(errors), "reference");
    assert.equal(firstInvalidPaymentProofField(validatePaymentProofForm("ABC123", null)), "file");
    assert.equal(firstInvalidPaymentProofField(validatePaymentProofForm("ABC123", png)), null);
    assert.equal(hasPaymentProofFieldErrors(validatePaymentProofForm("ABC123", png)), false);
  });
});

describe("payment-proof live error clearing", () => {
  test("editing the reference clears only the reference error and any submission error", () => {
    const errors = { reference: PAYMENT_PROOF_REFERENCE_MESSAGE, file: PAYMENT_PROOF_FILE_MISSING_MESSAGE, form: "Upload failed." };
    assert.deepEqual(clearPaymentProofFieldError(errors, "reference"), { reference: "", file: PAYMENT_PROOF_FILE_MISSING_MESSAGE, form: "" });
  });

  test("picking a new file clears only the file error and any submission error", () => {
    const errors = { reference: PAYMENT_PROOF_REFERENCE_MESSAGE, file: PAYMENT_PROOF_FILE_TYPE_MESSAGE, form: "" };
    assert.deepEqual(clearPaymentProofFieldError(errors, "file"), { reference: PAYMENT_PROOF_REFERENCE_MESSAGE, file: "", form: "" });
    assert.deepEqual(clearPaymentProofFieldError({ ...NO_PAYMENT_PROOF_ERRORS, form: "Something went wrong." }, "file"), NO_PAYMENT_PROOF_ERRORS);
  });

  test("clearing returns the same object when there is nothing to clear", () => {
    assert.equal(clearPaymentProofFieldError(NO_PAYMENT_PROOF_ERRORS, "reference"), NO_PAYMENT_PROOF_ERRORS);
  });
});

describe("payment-proof form accessibility markup", () => {
  test("error messages sit outside the label elements", () => {
    const labels = proofForm.match(/<label[\s\S]*?<\/label>/g) ?? [];
    assert.equal(labels.length, 2);
    for (const label of labels) {
      assert.doesNotMatch(label, /error|role="alert"|text-destructive/i);
      assert.doesNotMatch(label, /<input/);
    }
    assert.match(proofForm, /<label htmlFor="proof-ref"[^>]*>Transaction reference<\/label>/);
    assert.match(proofForm, /<label htmlFor="proof-file"[^>]*>Payment screenshot/);
  });

  test("each field links only its own error through aria-describedby and aria-invalid", () => {
    assert.match(proofForm, /aria-invalid=\{errors\.reference \? true : undefined\}/);
    assert.match(proofForm, /aria-describedby=\{errors\.reference \? "proof-ref-error" : undefined\}/);
    assert.match(proofForm, /aria-invalid=\{errors\.file \? true : undefined\}/);
    assert.match(proofForm, /aria-describedby=\{errors\.file \? "proof-file-error" : undefined\}/);
    assert.match(proofForm, /id="proof-ref-error"/);
    assert.match(proofForm, /id="proof-file-error"/);
    assert.doesNotMatch(proofForm, /aria-invalid=\{!!error\}/);
  });

  test("editing either field clears that field's error live", () => {
    assert.match(proofForm, /setErrors\(\(current\) => clearPaymentProofFieldError\(current, "reference"\)\)/);
    assert.match(proofForm, /setErrors\(\(current\) => clearPaymentProofFieldError\(current, "file"\)\)/);
  });

  test("inputs and submit button keep 44px minimum height", () => {
    const controls = ['id="proof-ref"', 'id="proof-file"', '<Button type="submit"'].map((marker) => {
      const from = proofForm.indexOf(marker);
      assert.notEqual(from, -1, marker);
      return proofForm.slice(from, proofForm.indexOf(">", proofForm.indexOf("className", from)));
    });
    for (const control of controls) assert.match(control, /min-h-11/, control.slice(0, 60));
  });
});

describe("/order/$orderNumber normalization", () => {
  test("lower-case, leading hash and full-width references normalize to the stored reference", () => {
    assert.equal(normalizeOrderReference("mt123456"), "MT123456");
    assert.equal(normalizeOrderReference("#mt123456"), "MT123456");
    assert.equal(normalizeOrderReference(decodeURIComponent("%23mt123456")), "MT123456");
    assert.equal(normalizeOrderReference("\uff4d\uff54123456"), "MT123456");
    assert.equal(normalizeOrderReference("###"), "");
  });

  test("the order page normalizes the route param and uses it for display, storage key and lookups", () => {
    assert.match(orderPage, /import \{ normalizeOrderReference \} from "@\/lib\/order-reference"/);
    assert.match(orderPage, /const orderNumber = normalizeOrderReference\(params\.orderNumber\)/);
    assert.doesNotMatch(orderPage, /orderNumber\.toUpperCase\(\)/);
    assert.ok(orderPage.includes("const key = `mtdgc-order-${orderNumber}`"));
    assert.match(orderPage, /fetchOrder\(\{ data: \{ orderNumber, accessToken/);
    assert.ok(orderPage.includes("`Order ${orderNumber}`"));
  });
});

describe("/order/$orderNumber graceful fallback without leaking configuration", () => {
  const viewer = orders.slice(orders.indexOf("export const getOrderForViewer"), orders.indexOf("async function loadOrderForViewer"));

  test("server catches configuration or database failures and returns a safe unavailable status", () => {
    assert.match(viewer, /try \{\s*return await loadOrderForViewer\(data, orderNumber\);\s*\} catch \{/);
    assert.match(viewer, /return \{ status: "unavailable" as const \}/);
    assert.doesNotMatch(viewer, /throw /);
    assert.doesNotMatch(viewer, /error\.message|caught\.message|String\(error\)/);
  });

  test("the unavailable log line does not include the caught error or env var names", () => {
    const logLines = viewer.match(/console\.\w+\([^)]*\)/g) ?? [];
    assert.ok(logLines.length >= 1);
    for (const line of logLines) assert.doesNotMatch(line, /SUPABASE|SERVICE_ROLE|caught|\berr\b|message/i);
  });

  test("the client catches lookup failures and shows the support fallback instead of an uncaught error", () => {
    assert.match(orderPage, /res\.status === "unavailable"\) next = "unavailable";/);
    assert.match(orderPage, /\} catch \{\s*(\/\/[^\n]*\n\s*)*next = "unavailable";\s*\}\s*(?:\/\/[^\n]*\n\s*if \(!current\(\)\) return next;\s*)?setState\(next\);/);
    assert.match(orderPage, /state === "unavailable"/);
    assert.match(orderPage, /Contact support/);
    assert.doesNotMatch(orderPage, /SUPABASE_SERVICE_ROLE_KEY|Missing Supabase/);
  });
});
