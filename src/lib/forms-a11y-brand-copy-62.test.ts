import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { orderDetailInputAttrs } from "./order-detail-input";
import { brandDescription } from "./brand";
import { validateProductIdentifier } from "./topup-details";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const checkout = read("../routes/checkout.tsx");
const auth = read("../routes/auth.tsx");
const support = read("../routes/support.tsx");
const track = read("../routes/track-order.tsx");
const account = read("../routes/_authenticated/account.tsx");
const orderPage = read("../routes/order.$orderNumber.tsx");
const proof = read("../components/payment-proof-form.tsx");
const header = read("../components/site-header.tsx");
const product = read("../routes/products.$slug.tsx");
const cart = read("../routes/cart.tsx");

/** The opening tag window of the element with the given id attribute (ids may be JSX expressions). */
function tagWithId(source: string, id: string): string {
  const marker = id.startsWith("{") ? "id=" + id : 'id="' + id + '"';
  const at = source.indexOf(marker);
  assert.ok(at >= 0, "missing id " + id);
  const start = source.lastIndexOf("<", at);
  // Attributes can contain ">" inside arrow functions, so read a fixed window of the opening tag.
  return source.slice(start, Math.min(source.length, at + 900));
}

/** Checkout contact inputs get their id from the shared aria() spread. */
function spreadTag(source: string, spreadId: string): string {
  const at = source.indexOf('{...aria("' + spreadId + '")}');
  assert.ok(at >= 0, "missing " + spreadId);
  return source.slice(source.lastIndexOf("<", at), at + 900);
}

describe("sprint 62: order-detail fields get mobile keyboard and autofill hints", () => {
  test("digits-only player, user and zone IDs open the numeric keypad without autofill, capitals or spellcheck", () => {
    for (const label of ["Player ID", "User ID", "UID", "Zone ID", "PUBG Mobile player ID"]) {
      assert.deepEqual(orderDetailInputAttrs(label), { inputMode: "numeric", autoComplete: "off", autoCapitalize: "none", spellCheck: false }, label);
    }
  });

  test("other game identifiers never autofill the shopper's own contact details", () => {
    for (const label of ["Player tag", "Server", "Nickname", "In-game name", "Username", "Account name"]) {
      const attrs = orderDetailInputAttrs(label);
      assert.equal(attrs.autoComplete, "off", label);
      assert.equal(attrs.autoCapitalize, "none", label);
      assert.equal(attrs.spellCheck, false, label);
      assert.equal(attrs.type, undefined, label);
    }
  });

  test("delivery email and phone fields use email and tel keyboards and autofill", () => {
    assert.deepEqual(orderDetailInputAttrs("Email"), { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false });
    assert.deepEqual(orderDetailInputAttrs("Delivery email"), { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false });
    assert.deepEqual(orderDetailInputAttrs("Phone number"), { type: "tel", inputMode: "tel", autoComplete: "tel" });
    assert.deepEqual(orderDetailInputAttrs("WhatsApp number"), { type: "tel", inputMode: "tel", autoComplete: "tel" });
  });

  test("the numeric hint matches the digits-only validation rule", () => {
    assert.ok(validateProductIdentifier("Player ID", "abc"));
    assert.equal(validateProductIdentifier("Player ID", "12345"), null);
    assert.equal(orderDetailInputAttrs("Player ID").inputMode, "numeric");
  });

  test("unknown labels still switch off autofill and spellcheck", () => {
    assert.deepEqual(orderDetailInputAttrs("Delivery region"), { autoComplete: "off", spellCheck: false });
  });

  test("product page, checkout and cart order-detail inputs all use the shared hints", () => {
    assert.match(product, /\{\.\.\.orderDetailInputAttrs\(requirement\)\}/);
    assert.match(checkout, /<input \{\.\.\.aria\(id\)\} \{\.\.\.orderDetailInputAttrs\(key\)\} maxLength=\{120\}/);
    assert.match(cart, /\{\.\.\.orderDetailInputAttrs\(key\)\}/);
    assert.match(cart, /maxLength=\{120\} \{\.\.\.orderDetailInputAttrs\(key\)\}/);
  });
});

describe("sprint 62: customer form mobile keyboards and autofill", () => {
  test("email fields use the email keyboard, email autofill, no capitals and no spellcheck", () => {
    for (const [label, tag] of [
      ["checkout email", spreadTag(checkout, "co-email")],
      ["auth email", tagWithId(auth, "auth-email")],
      ["account delivery email", tagWithId(account, "{PROFILE_FIELD_IDS.deliveryEmail}")],
    ] as const) {
      for (const attr of ['type="email"', 'inputMode="email"', 'autoComplete="email"', 'autoCapitalize="none"', "spellCheck={false}"]) {
        assert.ok(tag.includes(attr), label + " missing " + attr);
      }
    }
  });

  test("phone fields use the telephone keyboard and tel autofill", () => {
    for (const [label, tag] of [
      ["checkout phone", spreadTag(checkout, "co-phone")],
      ["account phone", tagWithId(account, "{PROFILE_FIELD_IDS.phone}")],
    ] as const) {
      for (const attr of ['type="tel"', 'inputMode="tel"', 'autoComplete="tel"']) {
        assert.ok(tag.includes(attr), label + " missing " + attr);
      }
    }
  });

  test("name fields autofill the name and capitalise words", () => {
    assert.ok(spreadTag(checkout, "co-name").includes('autoComplete="name"'));
    assert.ok(spreadTag(checkout, "co-name").includes('autoCapitalize="words"'));
    assert.match(account, /name="displayName"[^>]*autoComplete="name" autoCapitalize="words"/);
  });

  test("password fields keep current-password and new-password autofill", () => {
    assert.ok(tagWithId(auth, "auth-password").includes('autoComplete={mode === "signin" ? "current-password" : "new-password"}'));
    assert.ok(tagWithId(auth, "auth-confirm").includes('autoComplete="new-password"'));
  });

  test("order number, reference and mixed contact fields avoid noisy capitals and spellcheck", () => {
    const tracking = tagWithId(track, "tracking-order-number");
    assert.ok(tracking.includes('autoComplete="off"') && tracking.includes('autoCapitalize="characters"') && tracking.includes("spellCheck={false}"));
    const supportOrder = tagWithId(support, "support-order");
    assert.ok(supportOrder.includes('autoComplete="off"') && supportOrder.includes('autoCapitalize="characters"') && supportOrder.includes("spellCheck={false}"));
    const proofRef = tagWithId(proof, "proof-ref");
    assert.ok(proofRef.includes('autoComplete="off"') && proofRef.includes('autoCapitalize="none"') && proofRef.includes("spellCheck={false}"));
  });

  test("the order unlock field accepts a mobile number or email, so it does not autofill an email address", () => {
    const tag = tagWithId(orderPage, "order-contact");
    assert.ok(tag.includes('autoComplete="off"'));
    assert.ok(!tag.includes('autoComplete="email"'));
    assert.ok(tag.includes('autoCapitalize="none"') && tag.includes("spellCheck={false}"));
    assert.ok(!tag.includes('type="email"'), "type=email would reject a mobile number");
  });

  test("header search is a search field without autofill, capitals or spellcheck", () => {
    const at = header.indexOf('type="search"');
    assert.ok(at >= 0);
    const tag = header.slice(header.lastIndexOf("<input", at), header.indexOf("/>", at));
    for (const attr of ['enterKeyHint="search"', 'autoComplete="off"', 'autoCapitalize="none"', "spellCheck={false}"]) {
      assert.ok(tag.includes(attr), "header search missing " + attr);
    }
  });
});

describe("sprint 62: error wiring and focus on the first invalid field", () => {
  test("checkout inline errors are linked with aria-invalid and aria-describedby", () => {
    assert.match(checkout, /"aria-invalid": errors\[id\] \? true : undefined/);
    assert.ok(checkout.includes('"aria-describedby": errors[id] ? `${id}-error` : undefined'));
    assert.ok(checkout.includes('<span id={`${id}-error`}'));
    assert.match(checkout, /aria-invalid=\{errors\["co-gift-note"\] \? true : undefined\}/);
    assert.match(checkout, /\{placeError && <p role="alert"/);
  });

  test("checkout moves focus to the first invalid field on Continue and on Place order", () => {
    assert.match(checkout, /if \(Object\.keys\(e\)\.length\) return focusFirst\(e\);/);
    assert.match(checkout, /setStep\(0\);\s*return focusFirst\(e\);/);
    assert.match(checkout, /setStep\(0\);\s*focusFirst\(validation\);/);
    assert.match(checkout, /document\.getElementById\(first\)\?\.focus\(\)/);
  });

  test("auth, support, track order, account and payment proof focus the first invalid field and announce a summary", () => {
    assert.match(auth, /window\.setTimeout\(\(\) => target\.current\?\.focus\(\), 0\);/);
    assert.match(auth, /\{validationFailed && Object\.keys\(fieldErrors\)\.length > 0 && \(\s*<p role="alert"/);
    assert.match(support, /window\.setTimeout\(\(\) => target\.current\?\.focus\(\), 0\);/);
    assert.match(support, /<p role="alert" className="sr-only">Please check the highlighted fields\.<\/p>/);
    assert.match(track, /\(next\.order \? orderRef : contactRef\)\.current\?\.focus\(\);/);
    assert.match(track, /\{formError && <p id="tracking-error" role="alert"/);
    assert.match(account, /window\.setTimeout\(\(\) => target\.current\?\.focus\(\), 0\);/);
    assert.match(proof, /if \(first === "reference"\) refInput\.current\?\.focus\(\);\s*else if \(first === "file"\) fileInput\.current\?\.focus\(\);/);
  });

  test("every validated field on auth, support, track order and the order unlock form links its error text", () => {
    for (const [source, id, errorId] of [
      [auth, "auth-email", "authFieldErrorId\\(\"email\"\\)"],
      [support, "support-order", '"support-order-error"'],
      [support, "support-description", '"support-description-error"'],
      [track, "tracking-order-number", '"tracking-order-error"'],
      [track, "tracking-contact", '"tracking-contact-error"'],
      [orderPage, "order-contact", '"order-contact-error"'],
      [proof, "proof-ref", '"proof-ref-error"'],
    ] as const) {
      const at = source.indexOf('id="' + id + '"');
      assert.ok(at >= 0, id);
      const tag = source.slice(source.lastIndexOf("<", at), at + 900);
      assert.match(tag, /aria-invalid=/, id + " aria-invalid");
      assert.match(tag, new RegExp("aria-describedby=[\\s\\S]*" + errorId), id + " aria-describedby");
    }
  });

  test("product page detail errors clear on the field being edited, and the summary alert clears with them", () => {
    assert.match(product, /if \(invalidFields\.includes\(requirement\)\) \{ setInvalidFields\(\(current\) => current\.filter\(\(label\) => label !== requirement\)\); if \(error\?\.startsWith\("Please check:"\)\) setError\(null\); \}/);
    assert.match(product, /fieldRefs\.current\[missing\[0\] \?\? ""\]\?\.focus\(\);/);
    assert.match(product, /aria-invalid=\{invalidFields\.includes\(requirement\)\}/);
  });
});

describe("sprint 62: brand description no longer calls the AUD amount a guide", () => {
  test("the PayID-off brand description says approximate AUD conversion", () => {
    assert.match(brandDescription(false), /Prices are in NPR, with an approximate AUD conversion\./);
    assert.doesNotMatch(brandDescription(false), /guide/i);
    assert.doesNotMatch(brandDescription(true), /guide/i);
  });

  test("brand.ts source has no Australian dollar guide wording", () => {
    assert.doesNotMatch(read("./brand.ts"), /dollar guide/i);
  });
});
