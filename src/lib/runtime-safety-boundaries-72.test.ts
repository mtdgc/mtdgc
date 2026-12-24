import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { restoreSupportDraft, restoreSupportIssueType } from "./support-issues";
import { validateSupportForm } from "./support-form";
import { reportAppError } from "./error-reporting";
import { safeStorageGetJson } from "./safe-storage";
import { isH3SwallowedErrorBody } from "./h3-error-body";

// Sprint 72: runtime JSON.parse safety, unsafe assertions and React error-boundary recovery.
// Obviously fake values only; no real customer data appears here.

const SRC = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe("sprint 72: JSON.parse is guarded and shape-checked", () => {
  test("every JSON.parse in non-test src sits inside a try block", () => {
    const offenders: string[] = [];
    let count = 0;
    for (const file of sourceFiles(SRC)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (!line.includes("JSON.parse(")) return;
        count += 1;
        // Look back a few lines for an opening try { before the parse call.
        const before = lines.slice(Math.max(0, index - 4), index + 1).join("\n");
        if (!/\btry\s*\{/.test(before)) offenders.push(relative(SRC, file) + ":" + (index + 1));
      });
    }
    assert.ok(count >= 4, "expected to find the JSON.parse call sites");
    assert.deepEqual(offenders, []);
  });

  test("the server h3 error-body check survives JSON null, arrays and primitives", () => {
    for (const body of ["null", "[]", '[{"unhandled":true,"message":"HTTPError"}]', "5", '"HTTPError"', "true", "{", "", "undefined"]) {
      assert.equal(isH3SwallowedErrorBody(body), false, body);
    }
    assert.equal(isH3SwallowedErrorBody('{"unhandled":true,"message":"HTTPError"}'), true);
    assert.equal(isH3SwallowedErrorBody('{"unhandled":false,"message":"HTTPError"}'), false);
    assert.equal(isH3SwallowedErrorBody('{"unhandled":true,"message":"Other"}'), false);
    assert.match(read("server.ts"), /isH3SwallowedErrorBody\(body\)/);
  });

  test("safeStorageGetJson returns the fallback for malformed JSON and never throws", () => {
    const store = new Map<string, string>();
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const original = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { value: { localStorage: fake, sessionStorage: fake }, configurable: true });
    try {
      store.set("bad", "{not json");
      assert.deepEqual(safeStorageGetJson("local", "bad", { a: 1 }), { a: 1 });
      store.set("nul", "null");
      assert.deepEqual(safeStorageGetJson("local", "nul", { a: 1 }), { a: 1 });
      assert.deepEqual(safeStorageGetJson("local", "missing", []), []);
    } finally {
      if (original) Object.defineProperty(globalThis, "window", original);
      else delete (globalThis as { window?: unknown }).window;
    }
  });
});

describe("sprint 72: support draft restore validates the stored shape", () => {
  test("valid drafts restore strings and known issue types", () => {
    assert.deepEqual(
      restoreSupportDraft(JSON.stringify({ issueType: "Invalid code", orderNumber: "MTD-1", description: "Code failed" })),
      { issueType: "Invalid code", orderNumber: "MTD-1", description: "Code failed" },
    );
    assert.equal(restoreSupportDraft(JSON.stringify({ issueType: "Order not delivered" }))?.issueType, restoreSupportIssueType("Order not delivered"));
  });

  test("null, arrays, primitives and malformed JSON return null instead of throwing", () => {
    for (const raw of ["null", "[]", '[{"orderNumber":"x"}]', "5", '"text"', "true", "{bad", "", null, undefined]) {
      assert.equal(restoreSupportDraft(raw), null, String(raw));
    }
  });

  test("non-string order number or description never reaches form state", () => {
    const draft = restoreSupportDraft(JSON.stringify({ issueType: 7, orderNumber: 12345, description: { text: "x" } }));
    assert.deepEqual(draft, { issueType: null, orderNumber: "", description: "" });
    const partial = restoreSupportDraft(JSON.stringify({ orderNumber: ["a"], description: "Still here" }));
    assert.deepEqual(partial, { issueType: null, orderNumber: "", description: "Still here" });
    // The restored values are safe to validate (string methods no longer throw).
    assert.doesNotThrow(() => validateSupportForm({ issueType: "Something else", orderNumber: draft!.orderNumber, description: draft!.description }));
  });

  test("the support page uses the validated restore helper and no longer casts JSON.parse", () => {
    const support = read("routes/support.tsx");
    assert.match(support, /restoreSupportDraft\(raw\)/);
    assert.doesNotMatch(support, /JSON\.parse\(/);
  });
});

describe("sprint 72: unsafe assertions in non-test src", () => {
  test("no hand-written any, ts-ignore or ts-expect-error outside the generated route tree", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file);
      if (rel === "routeTree.gen.ts") continue;
      const text = readFileSync(file, "utf8");
      if (/\bas any\b|:\s*any\b|<any>|@ts-ignore|@ts-expect-error|@ts-nocheck/.test(text)) offenders.push(rel);
    }
    assert.deepEqual(offenders, []);
  });
});

describe("sprint 72: error boundary recovery and Sentry reporting", () => {
  test("root and storefront error UIs never render raw error text and offer Try again, Home and Support", () => {
    const root = read("routes/__root.tsx");
    const rootError = root.slice(root.indexOf("function ErrorComponent"), root.indexOf("export const Route"));
    assert.doesNotMatch(rootError, /\{error\.message|\{error\.stack|error instanceof Error \? error\.message/);
    assert.match(rootError, /Try again/);
    assert.match(rootError, /href="\/"/);
    assert.match(rootError, /href="\/support"/);
    assert.match(rootError, /router\.invalidate\(\)/);
    assert.match(rootError, /reset\(\)/);
    const storefront = read("components/storefront-state.tsx");
    const sf = storefront.slice(storefront.indexOf("export function StorefrontError"));
    assert.doesNotMatch(sf, /error\.message|error\.stack/);
    assert.match(sf, /Try again/);
    assert.match(sf, /href="\/"/);
    assert.match(sf, /to="\/support"/);
  });

  test("route-level storefront errors are reported to Sentry like root errors", () => {
    const storefront = read("components/storefront-state.tsx");
    const sf = storefront.slice(storefront.indexOf("export function StorefrontError"));
    assert.match(sf, /reportAppError\(/);
    assert.match(sf, /tanstack_storefront_error_component/);
    assert.match(read("routes/__root.tsx"), /reportAppError\(/);
  });

  test("reportAppError never throws when window or Sentry misbehaves", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "window");
    try {
      // No window (server render).
      delete (globalThis as { window?: unknown }).window;
      assert.doesNotThrow(() => reportAppError(new Error("x")));
      // window whose location getter throws.
      Object.defineProperty(globalThis, "window", { value: { get location() { throw new Error("blocked"); } }, configurable: true });
      assert.doesNotThrow(() => reportAppError(new Error("x")));
      // Browser without a DSN: resolves to no Sentry and stays quiet.
      Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/catalog" } }, configurable: true });
      assert.doesNotThrow(() => reportAppError("string error", { boundary: "test" }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      if (original) Object.defineProperty(globalThis, "window", original);
      else delete (globalThis as { window?: unknown }).window;
    }
    const reporting = read("lib/error-reporting.ts");
    const fn = reporting.slice(reporting.indexOf("export function reportAppError"), reporting.indexOf("export function reportOrderFlowError"));
    assert.match(fn, /\.catch\(/);
  });
});
