import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  AUTH_FIELD_IDS,
  authFieldErrorId,
  authFieldsForMode,
  clearAuthErrorsOnEdit,
  firstInvalidAuthField,
  validateAuthForm,
} from "./auth-form";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const auth = read("../routes/auth.tsx");

describe("auth form validation", () => {
  test("each mode shows its own fields in form order", () => {
    assert.deepEqual(authFieldsForMode("signin"), ["email", "password"]);
    assert.deepEqual(authFieldsForMode("signup"), ["email", "password"]);
    assert.deepEqual(authFieldsForMode("reset"), ["email"]);
    assert.deepEqual(authFieldsForMode("recover"), ["password", "confirm"]);
  });

  test("empty sign-in reports both fields", () => {
    const errors = validateAuthForm("signin", { email: "", password: "", confirm: "" });
    assert.equal(errors.email, "Enter your email address.");
    assert.equal(errors.password, "Enter your password.");
    assert.equal(firstInvalidAuthField(errors, "signin"), "email");
  });

  test("malformed emails are rejected and surrounding spaces are ignored", () => {
    for (const email of ["nope", "a@b", "a b@c.com", "@example.com", "a@.com"]) {
      assert.equal(validateAuthForm("signin", { email, password: "secret123", confirm: "" }).email, "Enter a valid email address.", email);
    }
    assert.deepEqual(validateAuthForm("signin", { email: "  buyer@example.com ", password: "x", confirm: "" }), {});
  });

  test("sign-in does not enforce the new-password minimum length", () => {
    assert.deepEqual(validateAuthForm("signin", { email: "buyer@example.com", password: "short", confirm: "" }), {});
  });

  test("sign-up requires at least 8 characters", () => {
    assert.equal(validateAuthForm("signup", { email: "buyer@example.com", password: "1234567", confirm: "" }).password, "Use at least 8 characters.");
    assert.deepEqual(validateAuthForm("signup", { email: "buyer@example.com", password: "12345678", confirm: "" }), {});
  });

  test("reset only checks the email field", () => {
    assert.deepEqual(validateAuthForm("reset", { email: "buyer@example.com", password: "", confirm: "" }), {});
    const errors = validateAuthForm("reset", { email: "", password: "", confirm: "" });
    assert.deepEqual(Object.keys(errors), ["email"]);
  });

  test("recovery checks the new password and its confirmation, not the email", () => {
    const empty = validateAuthForm("recover", { email: "", password: "", confirm: "" });
    assert.equal(empty.email, undefined);
    assert.equal(empty.password, "Enter a new password.");
    assert.equal(empty.confirm, "Confirm your new password.");
    assert.equal(firstInvalidAuthField(empty, "recover"), "password");
    const mismatch = validateAuthForm("recover", { email: "", password: "12345678", confirm: "87654321" });
    assert.deepEqual(mismatch, { confirm: "The two passwords do not match." });
    assert.equal(firstInvalidAuthField(mismatch, "recover"), "confirm");
    assert.deepEqual(validateAuthForm("recover", { email: "", password: "12345678", confirm: "12345678" }), {});
  });

  test("editing clears only that field's error, and editing the new password clears a mismatch", () => {
    const errors = { email: "Enter your email address.", password: "Enter your password." };
    assert.deepEqual(clearAuthErrorsOnEdit(errors, "email"), { password: "Enter your password." });
    assert.equal(clearAuthErrorsOnEdit(errors, "confirm"), errors);
    const mismatch = { confirm: "The two passwords do not match." };
    assert.deepEqual(clearAuthErrorsOnEdit(mismatch, "password"), {});
    const other = { confirm: "Confirm your new password." };
    assert.equal(clearAuthErrorsOnEdit(other, "password"), other);
  });

  test("error ids match the field ids", () => {
    assert.equal(authFieldErrorId("email"), AUTH_FIELD_IDS.email + "-error");
    assert.equal(authFieldErrorId("confirm"), "auth-confirm-error");
  });

  test("messages name no configuration or internal details", () => {
    const all = [
      ...Object.values(validateAuthForm("signin", { email: "x", password: "", confirm: "" })),
      ...Object.values(validateAuthForm("recover", { email: "", password: "1", confirm: "2" })),
    ].join(" ");
    assert.doesNotMatch(all, /SUPABASE|error:|database/i);
  });
});

describe("/auth form accessibility markup", () => {
  test("every field has a label association, name, autocomplete and per-field aria wiring", () => {
    for (const id of ["auth-email", "auth-password", "auth-confirm"]) {
      assert.match(auth, new RegExp('<label htmlFor="' + id + '"'), id);
      assert.match(auth, new RegExp('id="' + id + '"'), id);
    }
    assert.match(auth, /name="email"/);
    assert.match(auth, /name={mode === "recover" \? "new-password" : "password"}/);
    assert.match(auth, /name="confirm-password"/);
    assert.match(auth, /autoComplete="email"/);
    assert.match(auth, /autoComplete={mode === "signin" \? "current-password" : "new-password"}/);
    assert.match(auth, /aria-invalid={fieldErrors\.email \? true : undefined}/);
    assert.match(auth, /aria-invalid={fieldErrors\.password \? true : undefined}/);
    assert.match(auth, /aria-invalid={fieldErrors\.confirm \? true : undefined}/);
    assert.match(auth, /aria-describedby={fieldErrors\.email \? authFieldErrorId\("email"\) : undefined}/);
    assert.match(auth, /aria-describedby={fieldErrors\.confirm \? authFieldErrorId\("confirm"\) : undefined}/);
  });

  test("inline errors render outside their labels", () => {
    for (const field of ["email", "password", "confirm"]) {
      const marker = '{fieldErrors.' + field + ' && <p id={authFieldErrorId("' + field + '")}';
      const index = auth.indexOf(marker);
      assert.ok(index > 0, field);
      const closeLabel = auth.lastIndexOf("</label>", index);
      const openLabel = auth.lastIndexOf("<label", index);
      assert.ok(closeLabel > openLabel, field + " error is inside a label");
    }
  });

  test("a failed client validation focuses the first invalid field before any request", () => {
    assert.match(auth, /const nextErrors = validateAuthForm\(mode, \{ email, password, confirm \}\);[\s\S]*?if \(firstInvalid\) \{[\s\S]*?target\.current\?\.focus\(\), 0\);\s*return;\s*\}\s*setValidationFailed\(false\);\s*setBusy\(true\);/);
    assert.match(auth, /<form onSubmit={submit} className="mt-6 space-y-3" noValidate>/);
  });

  test("submit errors use one alert, and confirmation notices use a polite status", () => {
    assert.match(auth, /\{error && <p role="alert" className="text-sm text-destructive">\{error\}<\/p>\}/);
    assert.match(auth, /\{message && <p role="status" className="text-sm text-success">\{message\}<\/p>\}/);
    assert.doesNotMatch(auth, /id=\{authFieldErrorId\([^)]*\)\}[^>]*role="alert"/);
  });

  test("switching modes clears stale inline errors", () => {
    assert.match(auth, /const switchMode = \(next: Mode\) => \{\s*setMode\(next\);\s*setFieldErrors\(\{\}\);/);
    assert.equal((auth.match(/onClick=\{\(\) => switchMode\(/g) ?? []).length, 3);
  });

  test("policy links and mode switchers in main keep 44px tap targets", () => {
    assert.match(auth, /to="\/policies\/terms" className="inline-flex min-h-11 items-center/);
    assert.match(auth, /to="\/policies\/privacy" className="inline-flex min-h-11 items-center/);
    assert.equal((auth.match(/inline-flex min-h-11 items-center font-display text-primary/g) ?? []).length, 3);
  });
});
