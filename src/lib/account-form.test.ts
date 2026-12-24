import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  ACCOUNT_LOAD_FAILED_MESSAGE,
  PROFILE_FIELD_IDS,
  clearProfileFieldError,
  firstInvalidProfileField,
  profileFieldErrorId,
  validateProfileForm,
} from "./account-form";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const account = read("../routes/_authenticated/account.tsx");
const layout = read("../routes/_authenticated/route.tsx");

describe("account profile validation", () => {
  test("valid input returns the trimmed profile payload", () => {
    const result = validateProfileForm({ displayName: "  Basant ", phone: " 9800000000 ", deliveryEmail: " buyer@example.com " });
    assert.ok(result.ok);
    if (result.ok) assert.deepEqual(result.data, { display_name: "Basant", phone: "9800000000", delivery_email: "buyer@example.com" });
  });

  test("empty optional fields are valid", () => {
    assert.ok(validateProfileForm({ displayName: "", phone: "", deliveryEmail: "" }).ok);
  });

  test("an invalid contact email is reported on its own field", () => {
    const result = validateProfileForm({ displayName: "B", phone: "", deliveryEmail: "not-an-email" });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.deepEqual(Object.keys(result.errors), ["deliveryEmail"]);
      assert.equal(result.errors.deliveryEmail, "Enter a valid contact email address.");
      assert.equal(firstInvalidProfileField(result.errors), "deliveryEmail");
    }
  });

  test("over-long fields are reported per field, in form order", () => {
    const result = validateProfileForm({ displayName: "x".repeat(500), phone: "9".repeat(500), deliveryEmail: "a".repeat(500) + "@example.com" });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.deepEqual(Object.keys(result.errors).sort(), ["deliveryEmail", "displayName", "phone"]);
      assert.equal(firstInvalidProfileField(result.errors), "displayName");
    }
  });

  test("editing clears only that field's error", () => {
    const errors = { displayName: "a", deliveryEmail: "b" };
    assert.deepEqual(clearProfileFieldError(errors, "displayName"), { deliveryEmail: "b" });
    assert.equal(clearProfileFieldError(errors, "phone"), errors);
  });

  test("ids and messages are stable and generic", () => {
    assert.equal(profileFieldErrorId("phone"), PROFILE_FIELD_IDS.phone + "-error");
    assert.doesNotMatch(ACCOUNT_LOAD_FAILED_MESSAGE, /SUPABASE|database|error:/i);
  });
});

describe("/account accessibility markup", () => {
  test("profile fields use explicit label associations, names and per-field aria wiring", () => {
    for (const field of ["displayName", "phone", "deliveryEmail"]) {
      assert.match(account, new RegExp('<label htmlFor=\\{PROFILE_FIELD_IDS\\.' + field + '\\}'), field);
      assert.match(account, new RegExp('id=\\{PROFILE_FIELD_IDS\\.' + field + '\\} name="' + field + '"'), field);
      assert.ok(account.includes("aria-invalid={fieldErrors." + field + " ? true : undefined}"), field);
    }
    assert.doesNotMatch(account, /<label className="block/);
  });

  test("profile inline errors render outside their labels", () => {
    for (const field of ["displayName", "phone", "deliveryEmail"]) {
      const index = account.indexOf("{fieldErrors." + field + " && <p id={profileFieldErrorId(\"" + field + "\")}");
      assert.ok(index > 0, field);
      assert.ok(account.lastIndexOf("</label>", index) > account.lastIndexOf("<label", index), field);
    }
  });

  test("a failed save focuses the first invalid profile field", () => {
    assert.match(account, /if \(!validated\.ok\) \{[\s\S]*?firstInvalidProfileField\(validated\.errors\)[\s\S]*?target\.current\?\.focus\(\), 0\);/);
  });

  test("load failures show a generic alert with a 44px Retry button instead of an empty account", () => {
    assert.match(account, /finish\(\[profile, orderRows, wishRows, ticketRows\]\.some\(\(result\) => result\.error\)\);/);
    assert.match(account, /const finish = \(failed: boolean\) => \{\s*if \(!active\) return;\s*setLoadError\(failed\);/);
    assert.match(account, /\} catch \{\s*(?:\/\/[^\n]*\n\s*)*finish\(true\);/);
    assert.match(account, /<p role="alert" className="font-display font-medium">\{ACCOUNT_LOAD_FAILED_MESSAGE\}<\/p>/);
    assert.match(account, /<FocusSafeRetryButton retrying={retrying} onRetry={retryLoad} statusId="account-retry-status" className="mt-3" \/>/);
    assert.doesNotMatch(account, /\.error\.message|error\.message/);
  });

  test("interactive controls keep 44px tap targets and loading is announced politely", () => {
    assert.match(account, /<Button type="button" variant="outline" className="min-h-11" onClick={signOut}>Sign out<\/Button>/);
    for (const to of ["/orders", "/wishlist", "/support"]) {
      assert.match(account, new RegExp('to="' + to + '" className="inline-flex min-h-11 items-center'), to);
    }
    assert.match(account, /<Button type="submit" className="min-h-11"/);
    assert.match(account, /<p role="status" className="mt-2 text-sm text-muted-foreground">Loading your orders\.<\/p>/);
    assert.match(account, /<h1 ref={headingRef} tabIndex={-1} className="font-display/);
  });

  test("signed-out visitors are redirected to sign in with a way back", () => {
    assert.match(layout, /if \(error \|\| !data\.user\) \{/);
    assert.match(layout, /const back = safeInternalRedirectParam\(location\.href\);/);
    assert.match(layout, /throw redirect\(\{ to: "\/auth", search: back \? \{ redirect: back \} : \{\} \}\);/);
    assert.match(layout, /<div role="status" className="flex items-center gap-3 text-muted-foreground">/);
  });
});
