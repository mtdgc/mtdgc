import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  createObjectUrlSafely,
  createPreviewUrlHolder,
  DOWNLOAD_REVOKE_DELAY_MS,
  downloadTextFile,
  revokeObjectUrlSafely,
} from "./object-url";
import { customerFailureMessage, isOfflineFailure, OFFLINE_CUSTOMER_MESSAGE } from "./offline-errors";
import { copyTextSafely } from "./safe-clipboard";
import { checkoutErrorMessage, CHECKOUT_GENERIC_ERROR } from "./checkout-error";

const SRC = join(import.meta.dirname, "..");

function sourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const rel = (path: string) => relative(SRC, path).replace(/\\/g, "/");

describe("Sprint 65: browser storage safety", () => {
  test("only safe-storage.ts touches window.localStorage or window.sessionStorage directly", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const name = rel(file);
      if (name === "lib/safe-storage.ts") continue;
      // Comments mention storage by name; only real code counts.
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      // Direct access, bracket access, or destructuring from window/globalThis.
      if (/(?:window|globalThis|self)\s*(?:\.\s*|\[\s*["'])(?:local|session)Storage/.test(text)) offenders.push(name);
      if (/\{\s*(?:local|session)Storage\s*[,}]/.test(text)) offenders.push(name);
      if (/(^|[^.\w"'])(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem|removeItem|clear|key|length)/m.test(text)) offenders.push(name);
    }
    assert.deepEqual(offenders, []);
  });

  test("every safe storage helper catches blocked or full storage", () => {
    const safe = read("lib/safe-storage.ts");
    for (const fn of ["getBrowserStorage", "safeStorageGet", "safeStorageSet", "safeStorageRemove"]) {
      const body = safe.slice(safe.indexOf("export function " + fn));
      const end = body.indexOf("\n}\n");
      assert.match(body.slice(0, end), /try \{[\s\S]*\} catch \{/, fn);
    }
  });

  test("cart storage getters run inside try blocks", () => {
    const cart = read("lib/cart-storage.ts");
    for (const fn of ["readStoredCart", "writeStoredCart"]) {
      const body = cart.slice(cart.indexOf("export function " + fn));
      assert.match(body.slice(0, body.indexOf("\n}\n")), /try \{[\s\S]*getStorage\(\)[\s\S]*\} catch \{/, fn);
    }
  });
});

describe("Sprint 65: clipboard hygiene", () => {
  test("a rejected Clipboard API falls back and resolves false without rejecting", async () => {
    const ok = await copyTextSafely("MTDGC-1", {
      clipboard: { writeText: () => Promise.reject(new Error("NotAllowedError")) },
      document: null,
    });
    assert.equal(ok, false);
  });

  test("a throwing clipboard getter never rejects", async () => {
    const ok = await copyTextSafely("MTDGC-1", {
      clipboard: { writeText: () => { throw new Error("blocked"); } },
      document: null,
    });
    assert.equal(ok, false);
  });

  test("no component calls navigator.clipboard or execCommand directly", () => {
    for (const file of sourceFiles()) {
      const name = rel(file);
      if (name === "lib/safe-clipboard.ts") continue;
      assert.doesNotMatch(readFileSync(file, "utf8"), /navigator\s*\.\s*clipboard|execCommand\(/, name);
    }
  });

  test("copy buttons ignore a copy that finishes after unmount", () => {
    const button = read("components/copy-button.tsx");
    assert.match(button, /const ok = await copyTextSafely\(value\);\s*if \(!mounted\.current\) return;/);
    assert.match(button, /mounted\.current = false;\s*window\.clearTimeout\(timer\.current\);/);
    const receipt = read("components/order-timeline-receipt.tsx");
    assert.match(receipt, /const ok = await copyTextSafely\(receiptText\);\s*if \(!copyMounted\.current\) return;/);
    assert.match(receipt, /copyMounted\.current = false;\s*window\.clearTimeout\(copyTimer\.current\);/);
  });
});

describe("Sprint 65: blob URL cleanup", () => {
  function fakeUrls() {
    const created: string[] = [];
    const revoked: string[] = [];
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    let n = 0;
    URL.createObjectURL = () => { const u = "blob:test/" + ++n; created.push(u); return u; };
    URL.revokeObjectURL = (u: string) => { revoked.push(u); };
    return { created, revoked, restore() { URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; } };
  }

  test("the preview holder revokes the previous URL on replace and the last one on clear", () => {
    const fake = fakeUrls();
    try {
      const holder = createPreviewUrlHolder();
      const first = holder.replace(new Blob(["a"]));
      const second = holder.replace(new Blob(["b"]));
      assert.notEqual(first, second);
      assert.deepEqual(fake.revoked, [first]);
      assert.equal(holder.replace(null), null);
      assert.deepEqual(fake.revoked, [first, second]);
      const third = holder.replace(new Blob(["c"]));
      holder.clear();
      holder.clear();
      assert.deepEqual(fake.revoked, [first, second, third]);
    } finally {
      fake.restore();
    }
  });

  test("create and revoke helpers never throw", () => {
    const original = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error("SecurityError"); };
    try {
      assert.equal(createObjectUrlSafely(new Blob(["x"])), null);
    } finally {
      URL.createObjectURL = original;
    }
    assert.doesNotThrow(() => revokeObjectUrlSafely(null));
    assert.doesNotThrow(() => revokeObjectUrlSafely("https://example.com/a.png"));
  });

  test("downloads attach the link, remove it, and revoke the URL after a generous delay", () => {
    const fake = fakeUrls();
    try {
      const events: string[] = [];
      const anchor: Record<string, unknown> = { style: {}, click: () => events.push("click"), parentNode: null as unknown };
      const body = {
        appendChild(node: Record<string, unknown>) { events.push("append"); node["parentNode"] = body; },
        removeChild(node: Record<string, unknown>) { events.push("remove"); node["parentNode"] = null; },
      };
      anchor["parentNode"] = null;
      const doc = { body, createElement: () => anchor } as unknown as Document;
      let delay = -1;
      let later: (() => void) | null = null;
      const ok = downloadTextFile("x.csv", "a,b", "text/csv;charset=utf-8", { document: doc, schedule: (cb, ms) => { delay = ms; later = cb; } });
      assert.equal(ok, true);
      assert.deepEqual(events, ["append", "click", "remove"]);
      assert.equal(anchor["download"], "x.csv");
      assert.ok(delay >= 30_000, "revoke delay " + delay);
      assert.equal(delay, DOWNLOAD_REVOKE_DELAY_MS);
      assert.deepEqual(fake.revoked, []);
      later!();
      assert.deepEqual(fake.revoked, fake.created);
    } finally {
      fake.restore();
    }
  });

  test("a failed download revokes its URL straight away and reports false", () => {
    const fake = fakeUrls();
    try {
      const anchor = { style: {}, click: () => { throw new Error("blocked"); }, parentNode: null as unknown };
      const body = { appendChild(node: Record<string, unknown>) { node["parentNode"] = body; }, removeChild(node: Record<string, unknown>) { node["parentNode"] = null; } };
      const doc = { body, createElement: () => anchor } as unknown as Document;
      assert.equal(downloadTextFile("x.csv", "a", "text/csv;charset=utf-8", { document: doc, schedule: () => undefined }), false);
      assert.deepEqual(fake.revoked, fake.created);
      assert.equal(anchor["parentNode"], null);
      assert.equal(downloadTextFile("x.csv", "a", "text/csv;charset=utf-8", { document: null }), false);
    } finally {
      fake.restore();
    }
  });

  test("no component calls URL.createObjectURL directly", () => {
    for (const file of sourceFiles()) {
      const name = rel(file);
      if (name === "lib/object-url.ts") continue;
      assert.doesNotMatch(readFileSync(file, "utf8"), /URL\.createObjectURL/, name);
    }
    assert.match(read("components/admin/payments-panel.tsx"), /return \(\) => holder\.clear\(\);/);
    assert.match(read("components/admin/payments-panel.tsx"), /previewUrls\.current\.replace\(f\)/);
  });
});

describe("Sprint 65: offline and network-drop messages", () => {
  const RAW = [
    new TypeError("Failed to fetch"),
    new TypeError("Load failed"),
    new TypeError("NetworkError when attempting to fetch resource."),
    new Error("The Internet connection appears to be offline."),
    new Error("The network connection was lost."),
    Object.assign(new Error("fetch failed"), { name: "AuthRetryableFetchError" }),
    new Error("wrapped", { cause: new TypeError("Failed to fetch") }),
    "Network request failed",
  ];

  test("raw browser network errors are recognised and mapped to the calm offline message", () => {
    for (const failure of RAW) {
      assert.equal(isOfflineFailure(failure), true, String(failure));
      assert.equal(customerFailureMessage(failure, "fallback"), OFFLINE_CUSTOMER_MESSAGE, String(failure));
    }
  });

  test("other failures keep the caller's safe message", () => {
    for (const failure of [new Error("Invalid login credentials"), null, undefined, 42, { message: "JWT expired" }]) {
      assert.equal(customerFailureMessage(failure, "fallback"), "fallback", String(failure));
    }
  });

  test("the offline message never repeats raw browser error text", () => {
    assert.doesNotMatch(OFFLINE_CUSTOMER_MESSAGE, /fetch|TypeError|NetworkError|load failed/i);
    assert.match(OFFLINE_CUSTOMER_MESSAGE, /connection/i);
  });

  test("checkout still maps raw network text to a safe generic message", () => {
    assert.equal(checkoutErrorMessage("Failed to fetch"), CHECKOUT_GENERIC_ERROR);
    assert.equal(checkoutErrorMessage("Load failed"), CHECKOUT_GENERIC_ERROR);
  });

  test("customer flows use the offline-aware message on thrown failures", () => {
    const checks: Array<[string, RegExp]> = [
      ["routes/auth.tsx", /if \(isOfflineFailure\(caught\)\) return OFFLINE_CUSTOMER_MESSAGE;/],
      ["routes/auth.tsx", /customerFailureMessage\(caught, "Google sign-in did not start\./],
      ["routes/checkout.tsx", /setPlaceError\(customerFailureMessage\(error, checkoutErrorMessage\(message\)\)\);/],
      ["components/payment-proof-form.tsx", /customerFailureMessage\(caught, "Something went wrong\. Please try again\."\)/],
      ["routes/track-order.tsx", /customerFailureMessage\(caught, "We could not check your order right now\./],
      ["routes/support.tsx", /setErrorMessage\(customerFailureMessage\(submitFailure, "We could not send your request right now\./],
      ["routes/support.tsx", /setErrorMessage\(customerFailureMessage\(caught, "We could not send your request right now\./],
      ["routes/_authenticated/account.tsx", /customerFailureMessage\(caught, "Your profile could not be saved\./],
      ["routes/_authenticated/account.tsx", /customerFailureMessage\(caught, "We could not sign you out\./],
      ["routes/_authenticated/wishlist.tsx", /customerFailureMessage\(failure, customerSafeErrorMessage\(failure, "wishlist-remove"\)\)/],
      ["components/wishlist-button.tsx", /customerFailureMessage\(caught, WISHLIST_TOGGLE_FAILED_MESSAGE\)/],
    ];
    for (const [file, pattern] of checks) assert.match(read(file), pattern, file);
  });
});
