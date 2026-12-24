import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { CONTACT_METHOD_REQUIRED_MESSAGE, clearEditedCheckoutFieldError } from "./checkout-field-errors";
import { validateCheckoutContact } from "./customer-contact";

describe("live checkout field error clearing", () => {
  test("editing a field removes only that field's error", () => {
    const errors = { "co-name": "Please add your full name.", "co-email": "That email address does not look right." };
    assert.deepEqual(clearEditedCheckoutFieldError(errors, "co-name"), { "co-email": "That email address does not look right." });
    assert.deepEqual(errors, { "co-name": "Please add your full name.", "co-email": "That email address does not look right." });
  });

  test("editing a field without an error returns the same object", () => {
    const errors = { "co-name": "Please add your full name." };
    assert.equal(clearEditedCheckoutFieldError(errors, "co-phone"), errors);
    const empty = {};
    assert.equal(clearEditedCheckoutFieldError(empty, "co-name"), empty);
  });

  test("clears errors on delivery detail, recipient and gift note fields", () => {
    for (const id of ["co-f-PUBG-60-Player-ID", "co-recipient-name", "co-recipient-contact", "co-gift-note"]) {
      assert.deepEqual(clearEditedCheckoutFieldError({ [id]: "Required." }, id), {});
    }
  });

  test("the shared mobile-or-email message matches the contact validator", () => {
    assert.equal(validateCheckoutContact({ name: "Asha", phone: "", email: "" }).phone, CONTACT_METHOD_REQUIRED_MESSAGE);
  });

  test("typing an email clears the shared mobile-or-email message on the mobile field", () => {
    const errors = { "co-phone": CONTACT_METHOD_REQUIRED_MESSAGE };
    assert.deepEqual(clearEditedCheckoutFieldError(errors, "co-email", { phone: "", email: "a" }), {});
    assert.equal(clearEditedCheckoutFieldError(errors, "co-email", { phone: "", email: "   " }), errors);
  });

  test("typing a mobile number clears the shared message, and other mobile errors clear only when edited", () => {
    assert.deepEqual(clearEditedCheckoutFieldError({ "co-phone": CONTACT_METHOD_REQUIRED_MESSAGE }, "co-phone", { phone: "9", email: "" }), {});
    const invalid = { "co-phone": "Mobile number must have 7 to 15 digits." };
    assert.deepEqual(clearEditedCheckoutFieldError(invalid, "co-phone", { phone: "98", email: "" }), {});
    assert.equal(clearEditedCheckoutFieldError(invalid, "co-email", { phone: "98", email: "x" }), invalid);
  });

  test("the checkout route clears each field error from its change handler", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "routes", "checkout.tsx"), "utf8");
    for (const id of ["co-name", "co-phone", "co-email", "co-recipient-name", "co-recipient-contact", "co-gift-note"]) {
      assert.ok(source.includes(`clearFieldError("${id}"`), id);
    }
    assert.ok(source.includes("clearFieldError(id);"));
    // Submit-time validation and focus on the first invalid field stay in place.
    assert.match(source, /setErrors\(e\);\s*if \(Object\.keys\(e\)\.length\) return focusFirst\(e\);/);
  });
});
