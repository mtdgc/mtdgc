import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { createSubmissionGuard } from "./submission-guard";

const libDir = join(import.meta.dirname, ".");
const read = (file: string) => readFileSync(join(libDir, file), "utf8");

describe("server-function logging guardrail", () => {
  const files = readdirSync(libDir).filter((f) => f.endsWith(".functions.ts"));

  test("there are server function modules to check", () => {
    assert.ok(files.length >= 3, files.join(", "));
  });

  test("server functions never call console.log, console.debug or console.info", () => {
    const pattern = /console\s*(?:\.\s*(?:log|debug|info)\b|\[\s*["'\x60](?:log|debug|info)["'\x60]\s*\])/;
    const offenders = files.filter((f) => pattern.test(read(f)));
    assert.deepEqual(offenders, [], "Use no debug logging in server functions so customer details and tokens are never written to logs.");
  });
});

describe("checkout double-submit guard", () => {
  test("rapid repeated submits only let the first one through until the request finishes", () => {
    const guard = createSubmissionGuard();
    const attempts = Array.from({ length: 5 }, () => guard.begin());
    assert.deepEqual(attempts, [true, false, false, false, false]);
    guard.end();
    assert.equal(guard.begin(), true, "a retry after a failure is allowed");
  });

  test("the checkout route checks and takes the synchronous guard before placing an order", () => {
    const source = readFileSync(join(libDir, "..", "routes", "checkout.tsx"), "utf8");
    const start = source.indexOf("const submitOrder = async");
    assert.ok(start > 0);
    const body = source.slice(start, source.indexOf("placeOrderFn(", start));
    assert.match(body, /submissionGuard\.current\.pending\(\)/);
    assert.match(body, /if \(!submissionGuard\.current\.begin\(\)\) return;/);
    assert.match(source, /submissionGuard\.current\.end\(\)/);
  });

  test("checkout error text sits outside the field labels and stays linked with aria-describedby", () => {
    const source = readFileSync(join(libDir, "..", "routes", "checkout.tsx"), "utf8");
    const labels = source.match(/<label\b[\s\S]*?<\/label>/g) ?? [];
    assert.ok(labels.length >= 7);
    assert.deepEqual(labels.filter((l) => l.includes("{err(")), []);
    assert.match(source, /"aria-describedby": errors\[id\] \? \x60\$\{id\}-error\x60 : undefined/);
    assert.match(source, /"aria-invalid": errors\[id\] \? true : undefined/);
  });
});
