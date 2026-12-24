import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { CONTACT_METHOD_REQUIRED_MESSAGE, revalidateCheckoutFieldOnBlur } from "./checkout-field-errors";
import { validateCheckoutContact } from "./customer-contact";

const EMAIL_BAD = "That email address does not look right.";
const contactErrors = (c: { name: string; phone: string; email: string }) => {
  const e = validateCheckoutContact(c);
  return {
    ...(e.name ? { "co-name": e.name } : {}),
    ...(e.phone ? { "co-phone": e.phone } : {}),
    ...(e.email ? { "co-email": e.email } : {}),
  };
};

describe("gentle checkout on-blur re-validation", () => {
  test("blurring an untouched empty or valid field never adds an error", () => {
    const none = new Set<string>();
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-name", { value: "", currentErrors: contactErrors({ name: "", phone: "", email: "" }), failedOnce: none }), {});
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-phone", { value: "", currentErrors: contactErrors({ name: "", phone: "", email: "" }), failedOnce: none }), {});
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-email", { value: "", currentErrors: contactErrors({ name: "", phone: "", email: "" }), failedOnce: none }), {});
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-f-PUBG-60-Player-ID", { value: "", currentErrors: { "co-f-PUBG-60-Player-ID": "Please enter your player ID." }, failedOnce: none }), {});
  });

  test("a non-empty malformed email or mobile is flagged on blur even before the first Continue", () => {
    const none = new Set<string>();
    const bad = contactErrors({ name: "", phone: "", email: "bad" });
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-email", { value: "bad", currentErrors: bad, failedOnce: none }), { "co-email": EMAIL_BAD });
    const badPhone = contactErrors({ name: "", phone: "12", email: "" });
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-phone", { value: "12", currentErrors: badPhone, failedOnce: none }), { "co-phone": "Mobile number must have 7 to 15 digits." });
    // A valid non-empty value stays clean.
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-email", { value: "test@example.com", currentErrors: {}, failedOnce: none }), {});
  });

  test("after a failed Continue, editing a field to another invalid value shows its error again on blur", () => {
    const failed = new Set(["co-email", "co-name"]);
    const bad = contactErrors({ name: "Asha", phone: "", email: "bad" });
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-email", { value: "bad", currentErrors: bad, failedOnce: failed }), { "co-email": EMAIL_BAD });
    const emptyName = contactErrors({ name: "", phone: "9812345678", email: "" });
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-name", { value: "   ", currentErrors: emptyName, failedOnce: failed }), { "co-name": "Please add your full name." });
  });

  test("after a failed Continue, correcting the field and blurring leaves it clean", () => {
    const failed = new Set(["co-email"]);
    assert.deepEqual(revalidateCheckoutFieldOnBlur({ "co-email": EMAIL_BAD }, "co-email", { value: "test@example.com", currentErrors: {}, failedOnce: failed }), {});
    const clean = {};
    assert.equal(revalidateCheckoutFieldOnBlur(clean, "co-email", { value: "test@example.com", currentErrors: {}, failedOnce: failed }), clean);
  });

  test("blurring one field leaves other fields' errors untouched and returns the same object when unchanged", () => {
    const failed = new Set(["co-email"]);
    const errors = { "co-name": "Please add your full name.", "co-email": EMAIL_BAD };
    const bad = contactErrors({ name: "", phone: "", email: "bad" });
    assert.equal(revalidateCheckoutFieldOnBlur(errors, "co-email", { value: "bad", currentErrors: bad, failedOnce: failed }), errors);
    const fixed = revalidateCheckoutFieldOnBlur(errors, "co-email", { value: "test@example.com", currentErrors: {}, failedOnce: failed });
    assert.deepEqual(fixed, { "co-name": "Please add your full name." });
  });

  test("the shared mobile-or-email notice comes back on blur only after it failed once, and clears once a contact is valid", () => {
    const shared = { "co-phone": CONTACT_METHOD_REQUIRED_MESSAGE };
    const both = contactErrors({ name: "Asha", phone: "", email: "" });
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-phone", { value: "", currentErrors: both, failedOnce: new Set<string>(), contact: { phone: "", email: "" } }), {});
    assert.deepEqual(revalidateCheckoutFieldOnBlur({}, "co-phone", { value: "", currentErrors: both, failedOnce: new Set(["co-phone"]), contact: { phone: "", email: "" } }), shared);
    assert.deepEqual(revalidateCheckoutFieldOnBlur(shared, "co-email", { value: "test@example.com", currentErrors: {}, failedOnce: new Set(["co-email", "co-phone"]), contact: { phone: "", email: "test@example.com" } }), {});
  });

  test("the checkout route wires blur re-validation while keeping live clearing and submit validation", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "routes", "checkout.tsx"), "utf8");
    for (const id of ["co-name", "co-phone", "co-email", "co-recipient-name", "co-recipient-contact", "co-gift-note"]) {
      assert.ok(source.includes(`revalidateOnBlur("${id}"`), id);
      assert.ok(source.includes(`clearFieldError("${id}"`), id);
    }
    assert.ok(source.includes("revalidateOnBlur(id, e.target.value)"));
    assert.match(source, /failedOnce\.current\.add\(id\)/);
    assert.match(source, /setErrors\(e\);\s*if \(Object\.keys\(e\)\.length\) return focusFirst\(e\);/);
  });
});
