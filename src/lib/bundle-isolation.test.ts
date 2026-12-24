import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve("scripts/check-bundle-isolation.mjs");

function fixture(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "mtdgc-bundles-"));
  for (const [name, source] of Object.entries(files)) writeFileSync(path.join(dir, name), source);
  return dir;
}

function run(dir: string) {
  const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
  return { code: result.status, out: (result.stdout ?? "") + (result.stderr ?? "") };
}

const baseChunks: Record<string, string> = {
  "index-a.js": 'import{r}from"./rolldown-runtime-a.js";const load=()=>import(`./supabase-a.js`);const s=()=>import(`./esm-a.js`);',
  "site-header-a.js": 'import{t}from"./sheet-a.js";',
  "sheet-a.js": 'import{t}from"./tslib-a.js";',
  "products._slug-a.js": 'import{r}from"./lazy-client-a.js";',
  "products._slug-b.js": 'import{t}from"./storefront-state-a.js";',
  "checkout-a.js": 'import{t}from"./payid-instructions-a.js";',
  "checkout-region-a.js": "",
  "track-order-a.js": 'import{r}from"./lazy-client-a.js";',
  "support-a.js": 'import{r}from"./lazy-client-a.js";',
  "support-panel-a.js": 'import{n}from"./supabase-a.js";',
  "order._orderNumber-a.js": 'import{t}from"./payid-instructions-a.js";',
  "lazy-client-a.js": "const s=()=>import(`./supabase-a.js`);",
  "payid-instructions-a.js": 'import{t}from"./lazy-client-a.js";',
  "supabase-a.js": "",
  "esm-a.js": "",
  // Every statically imported chunk exists in a complete build; a missing one now fails the guard.
  "rolldown-runtime-a.js": "",
  "tslib-a.js": "",
  "storefront-state-a.js": "",
};

describe("bundle isolation guard", () => {
  test("passes when guarded chunks only load Supabase and Sentry dynamically", () => {
    const result = run(fixture(baseChunks));
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /PASSED \(9 guarded chunks/);
    assert.equal(result.out.includes("support-panel"), false);
  });

  test("fails on a direct static Supabase import from a guest route", () => {
    const result = run(fixture({ ...baseChunks, "support-a.js": 'import{n}from"./supabase-a.js";' }));
    assert.equal(result.code, 1);
    assert.match(result.out, /FAIL support-a\.js statically imports Supabase JS: support-a\.js -> supabase-a\.js/);
  });

  test("fails on a transitive static Supabase import", () => {
    const result = run(fixture({ ...baseChunks, "payid-instructions-a.js": 'import{n}from"./supabase-a.js";' }));
    assert.equal(result.code, 1);
    assert.match(result.out, /checkout-a\.js -> payid-instructions-a\.js -> supabase-a\.js/);
    assert.match(result.out, /order\._orderNumber-a\.js -> payid-instructions-a\.js -> supabase-a\.js/);
  });

  test("fails on a static Sentry import from the root entry", () => {
    const result = run(fixture({ ...baseChunks, "index-a.js": 'import{n}from"./esm-a.js";' }));
    assert.equal(result.code, 1);
    assert.match(result.out, /FAIL index-a\.js statically imports Sentry/);
  });

  test("fails on a static Supabase import reached through the site header", () => {
    const result = run(fixture({ ...baseChunks, "sheet-a.js": 'import{n}from"./supabase-a.js";' }));
    assert.equal(result.code, 1);
    assert.match(result.out, /site-header-a\.js -> sheet-a\.js -> supabase-a\.js/);
  });

  test("fails when an expected guarded chunk is missing", () => {
    const files = { ...baseChunks };
    delete files["track-order-a.js"];
    const result = run(fixture(files));
    assert.equal(result.code, 1);
    assert.match(result.out, /expected guarded chunks not found: track-order-/);
  });

  test("fails when the assets directory does not exist", () => {
    const result = run(path.join(tmpdir(), "mtdgc-bundles-missing-" + Date.now()));
    assert.equal(result.code, 1);
  });
});
