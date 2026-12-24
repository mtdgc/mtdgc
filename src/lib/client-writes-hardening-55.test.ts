import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";

import {
  SUPPORT_INPUT_UNREADABLE_MESSAGE,
  readSupportSubmitResult,
  supportSubmitFailureMessage,
  validateSupportTicketSubmission,
} from "./support-submit";
import { SUPPORT_SUBMIT_FAILED_MESSAGE, submitSupportTicket } from "./support.functions";
import { SUPPORT_ISSUE_TYPES } from "./support-issues";
import { buildSupportTicketData } from "./support-form";
import { validateProfileInput } from "./server-input-validation";
import { validateProfileForm } from "./account-form";
import { isWishlistProductId } from "./wishlist-toggle";
import { withDbTimeout } from "./db-timeout";
import { isUiTimeoutError, withUiTimeout } from "./ui-timeout";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const support = read("../routes/support.tsx");
const supportFn = read("./support.functions.ts");
const account = read("../routes/_authenticated/account.tsx");
const wishlist = read("../routes/_authenticated/wishlist.tsx");
const wishlistButton = read("../components/wishlist-button.tsx");

const ZWSP = "\u200B";
const RLO = "\u202E";
const NUL = "\u0000";
const BOM = "\uFEFF";

describe("inventory of direct browser-to-Supabase writes", () => {
  test("the only remaining direct writes in routes and components are profile and wishlist writes", () => {
    const found: string[] = [];
    const walk = (dir: URL) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
        if (entry.isDirectory()) walk(child);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          const source = readFileSync(child, "utf8");
          for (const m of source.matchAll(/\.from\("(\w+)"\)[\s\S]{0,40}?\.(insert|update|upsert|delete)\(/g)) {
            found.push(child.pathname.split("/src/")[1] + ":" + m[1] + "." + m[2]);
          }
        }
      }
    };
    walk(new URL("../routes/", import.meta.url));
    walk(new URL("../components/", import.meta.url));
    assert.deepEqual(found.sort(), [
      "components/wishlist-button.tsx:wishlist_items.delete",
      "components/wishlist-button.tsx:wishlist_items.insert",
      "routes/_authenticated/account.tsx:profiles.upsert",
      "routes/_authenticated/account.tsx:profiles.upsert",
      "routes/_authenticated/wishlist.tsx:wishlist_items.delete",
    ]);
  });

  test("/support no longer writes support_tickets from the browser", () => {
    assert.doesNotMatch(support, /from\("support_tickets"\)/);
    assert.match(support, /import \{ submitSupportTicket \} from "@\/lib\/support\.functions";/);
  });
});

describe("server-side support request validation", () => {
  test("a valid request is cleaned exactly like the browser form cleaned it", () => {
    const input = { issueType: "Delayed delivery", orderNumber: " mt" + ZWSP + "123456 ", description: "Line one\r\nLine two" + RLO + NUL };
    const result = validateSupportTicketSubmission(input);
    assert.ok(result.ok);
    if (result.ok) {
      assert.deepEqual(result.data, buildSupportTicketData(input));
      assert.deepEqual(result.data, { issue_type: "Delayed delivery", order_number: "MT123456", description: "Line one\nLine two" });
    }
  });

  test("every allowed issue type is accepted and anything else is rejected", () => {
    for (const issueType of SUPPORT_ISSUE_TYPES) {
      assert.equal(validateSupportTicketSubmission({ issueType, orderNumber: "", description: "Need help please" }).ok, true, issueType);
    }
    for (const issueType of ["delayed delivery", "", "Refund", "<script>", "Something else "]) {
      assert.deepEqual(validateSupportTicketSubmission({ issueType, orderNumber: "", description: "Need help please" }), { ok: false, error: "Choose a valid issue type." }, issueType);
    }
  });

  test("the order number is capped at 40 cleaned characters and optional", () => {
    const base = { issueType: "Something else", description: "Need help please" };
    const ok40 = validateSupportTicketSubmission({ ...base, orderNumber: "a".repeat(40) + ZWSP + ZWSP });
    assert.ok(ok40.ok && ok40.data.order_number === "A".repeat(40));
    assert.deepEqual(validateSupportTicketSubmission({ ...base, orderNumber: "a".repeat(41) }), {
      ok: false,
      error: "Order number must be 40 characters or fewer.",
    });
    const blank = validateSupportTicketSubmission({ ...base, orderNumber: "  " + ZWSP });
    assert.ok(blank.ok && blank.data.order_number === null);
    const missing = validateSupportTicketSubmission(base);
    assert.ok(missing.ok && missing.data.order_number === null);
  });

  test("the description must be 5 to 2000 cleaned characters", () => {
    const base = { issueType: "Something else", orderNumber: "" };
    assert.equal(validateSupportTicketSubmission({ ...base, description: "hi" + ZWSP + BOM }).ok, false);
    assert.equal(validateSupportTicketSubmission({ ...base, description: "hello" }).ok, true);
    assert.equal(validateSupportTicketSubmission({ ...base, description: "x".repeat(2000) }).ok, true);
    assert.deepEqual(validateSupportTicketSubmission({ ...base, description: "x".repeat(2001) }), {
      ok: false,
      error: "Keep your message under 2000 characters.",
    });
    assert.equal(validateSupportTicketSubmission({ ...base, description: "x".repeat(2100) }).ok, false);
  });

  test("non-object payloads and non-string fields are rejected with a safe message", () => {
    for (const bad of [undefined, null, "text", 42, [], [{ issueType: "Something else" }]]) {
      assert.deepEqual(validateSupportTicketSubmission(bad), { ok: false, error: SUPPORT_INPUT_UNREADABLE_MESSAGE });
    }
    assert.deepEqual(validateSupportTicketSubmission({ issueType: "Something else", orderNumber: 5, description: "Need help" }), {
      ok: false,
      error: SUPPORT_INPUT_UNREADABLE_MESSAGE,
    });
    assert.equal(validateSupportTicketSubmission({ issueType: { a: 1 }, description: "Need help" }).ok, false);
  });

  test("a user_id in the payload is ignored; the ticket is stored under the verified caller", () => {
    const result = validateSupportTicketSubmission({ issueType: "Something else", orderNumber: "", description: "Need help", user_id: "someone-else" });
    assert.ok(result.ok);
    if (result.ok) assert.deepEqual(Object.keys(result.data).sort(), ["description", "issue_type", "order_number"]);
    assert.match(supportFn, /\.insert\(\{ user_id: context\.userId, \.\.\.validated\.data \}\)/);
  });
});

describe("support server function boundaries", () => {
  test("submitSupportTicket is a POST server function behind the shared bearer-token check", () => {
    assert.equal(typeof submitSupportTicket, "function");
    assert.match(supportFn, /createServerFn\(\{ method: "POST" \}\)\s*\.middleware\(\[requireSupabaseAuth\]\)/);
  });

  test("it uses the caller's own client and never the service role", () => {
    assert.match(supportFn, /context\.supabase\s*\.from\("support_tickets"\)/);
    assert.doesNotMatch(supportFn, /supabaseAdmin|client\.server|SERVICE_ROLE/);
  });

  test("the insert is bounded by withDbTimeout and aborted through the timeout signal", () => {
    assert.match(supportFn, /await withDbTimeout\(\s*\(signal\) =>[\s\S]*?\.abortSignal\(signal\)/);
  });

  test("failures return a safe envelope and never raw database error text", () => {
    assert.match(supportFn, /if \(error\) \{\s*console\.error\("\[support\] support request could not be saved"\);\s*return \{ status: "error", message: SUPPORT_SUBMIT_FAILED_MESSAGE \};/);
    assert.doesNotMatch(supportFn, /error\.message|caught\.message|String\(error/);
    assert.equal(SUPPORT_SUBMIT_FAILED_MESSAGE, "We could not send your request right now. Please try again or message us on WhatsApp.");
  });

  test("a hung insert rejects with the generic timeout message and aborts the request", async () => {
    let aborted = false;
    await assert.rejects(
      withDbTimeout(
        (signal) => new Promise(() => { signal.addEventListener("abort", () => { aborted = true; }); }),
        { timeoutMs: 10, message: "support-write-timeout" },
      ),
      /support-write-timeout/,
    );
    assert.equal(aborted, true);
  });

  test("/support keeps the signed-out prompt and sends cleaned fields to the server function", () => {
    const submit = support.slice(support.indexOf("const submit = async"), support.indexOf("return ("));
    assert.match(submit, /const supabase = await loadSupabaseClientIfSession\(\);/);
    assert.match(submit, /if \(!supabase \|\| !user\) return "signin";/);
    assert.match(submit, /issueType: validated\.data\.issue_type/);
    assert.match(submit, /await withUiTimeout\(/);
    assert.match(submit, /finally \{\s*submitGuard\.current\.end\(\);/);
  });
});

describe("support response envelopes are read safely", () => {
  test("only known statuses pass through; anything else is an error", () => {
    assert.equal(readSupportSubmitResult({ status: "sent" }), "sent");
    assert.equal(readSupportSubmitResult({ status: "signin" }), "signin");
    assert.equal(readSupportSubmitResult({ status: "invalid", message: "x" }), "invalid");
    for (const bad of [undefined, null, "sent", {}, { status: "ok" }, { status: 1 }, new Error("duplicate key value violates")]) {
      assert.equal(readSupportSubmitResult(bad), "error");
    }
  });

  test("only known validation messages are shown; other text falls back", () => {
    const fallback = SUPPORT_SUBMIT_FAILED_MESSAGE;
    assert.equal(supportSubmitFailureMessage({ status: "invalid", message: "Choose a valid issue type." }, fallback), "Choose a valid issue type.");
    assert.equal(supportSubmitFailureMessage({ status: "invalid", message: "Order number must be 40 characters or fewer." }, fallback), "Order number must be 40 characters or fewer.");
    assert.equal(supportSubmitFailureMessage({ status: "invalid", message: "new row violates row-level security policy" }, fallback), fallback);
    assert.equal(supportSubmitFailureMessage({ status: "error", message: "Choose a valid issue type." }, fallback), fallback);
    assert.equal(supportSubmitFailureMessage({ status: "invalid", message: { raw: true } }, fallback), fallback);
  });
});

describe("profile save validation", () => {
  test("a phone with letters or too few digits is rejected on the profile", () => {
    for (const phone of ["call 9841234567", "98412abc67", "12345", "1".repeat(16)]) {
      const result = validateProfileInput({ displayName: "", phone, deliveryEmail: "" });
      assert.equal(result.ok, false, phone);
      if (!result.ok) assert.equal(result.error, "Mobile number must have 7 to 15 digits.");
    }
    const form = validateProfileForm({ displayName: "", phone: "call me", deliveryEmail: "" });
    assert.equal(form.ok, false);
    if (!form.ok) assert.equal(form.errors.phone, "Mobile number must have 7 to 15 digits.");
  });

  test("valid Nepal and Australia phone formats and an empty phone still save", () => {
    for (const phone of ["", "9800000000", "+977 980-000-0000", "(02) 9123 4567", "+61 412 345 678"]) {
      assert.equal(validateProfileInput({ displayName: "", phone, deliveryEmail: "" }).ok, true, phone);
    }
  });

  test("profile fields are sanitized and capped", () => {
    const result = validateProfileInput({ displayName: " Ba" + ZWSP + "sant " + RLO, phone: "98" + NUL + "00000000", deliveryEmail: " b@example.com" + BOM });
    assert.ok(result.ok);
    if (result.ok) assert.deepEqual(result.data, { display_name: "Basant", phone: "9800000000", delivery_email: "b@example.com" });
    assert.equal(validateProfileInput({ displayName: "x".repeat(81), phone: "", deliveryEmail: "" }).ok, false);
    assert.equal(validateProfileInput({ displayName: "", phone: "9".repeat(31), deliveryEmail: "" }).ok, false);
    assert.equal(validateProfileInput({ displayName: "", phone: "", deliveryEmail: "nope" }).ok, false);
  });

  test("profile save shows only a safe message and recovers from a hung request", () => {
    const save = account.slice(account.indexOf("const saveProfile"), account.indexOf("const signOut"));
    assert.match(save, /validateProfileForm\(/);
    assert.match(save, /await withUiTimeout\(/);
    assert.match(save, /catch \(caught\) \{\s*setSaveError\(customerFailureMessage\(caught, "Your profile could not be saved\. Please try again\."\)\);/);
    assert.doesNotMatch(save, /setSaveError\((?:caught|String\()/);
    assert.doesNotMatch(account, /error\.message/);
  });

  test("the best-effort profile insert on account load is bounded without aborting the write", () => {
    assert.match(account, /await withUiTimeout\(supabase\.from\("profiles"\)\.upsert\(\{ id: user\.id \}/);
  });
});

describe("wishlist writes", () => {
  test("only well-formed product UUIDs are accepted", () => {
    assert.equal(isWishlistProductId("3f2504e0-4f89-41d3-9a0c-0305e82c3301"), true);
    assert.equal(isWishlistProductId("3F2504E0-4F89-41D3-9A0C-0305E82C3301"), true);
    for (const bad of ["", "fixture-pubg-mobile-uc", "3f2504e0-4f89-41d3-9a0c-0305e82c330", "3f2504e0-4f89-41d3-9a0c-0305e82c3301 ", "' or 1=1 --", null, undefined, 5]) {
      assert.equal(isWishlistProductId(bad), false, String(bad));
    }
  });

  test("the product-page toggle checks the id before writing and keeps bounded, safe failures", () => {
    const toggle = wishlistButton.slice(wishlistButton.indexOf("async function toggle"));
    assert.ok(toggle.indexOf("isWishlistProductId(productId)") < toggle.indexOf(".delete()"));
    assert.equal((wishlistButton.match(/withDbTimeout\(/g) ?? []).length, 2);
    assert.match(wishlistButton, /setStatus\(WISHLIST_TOGGLE_FAILED_MESSAGE\)/);
    assert.doesNotMatch(wishlistButton, /error\.message/);
  });

  test("wishlist removal checks the id, is bounded without aborting, and shows a safe message", () => {
    const remove = wishlist.slice(wishlist.indexOf("async function remove"), wishlist.indexOf("return (", wishlist.indexOf("async function remove")));
    assert.ok(remove.indexOf("isWishlistProductId(productId)") < remove.indexOf(".delete()"));
    assert.match(remove, /await withUiTimeout\(supabase\.from\("wishlist_items"\)\.delete\(\)/);
    assert.match(remove, /customerSafeErrorMessage\(failure, "wishlist-remove"\)/);
    assert.doesNotMatch(wishlist, /error\.message/);
  });

  test("a hung removal releases the wait with a timeout error", async () => {
    await assert.rejects(withUiTimeout(new Promise(() => undefined), 5), (error: unknown) => isUiTimeoutError(error));
  });
});
