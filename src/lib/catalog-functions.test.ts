import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  CACHE_TTL_MS,
  createTtlCache,
  MAX_CACHE_ENTRIES,
  parseSlugInput,
} from "./catalog.functions";

const ROOT = new URL("../../", import.meta.url).pathname;

describe("catalog.functions slug validation, TTL cache, and safe errors", () => {
  test("parseSlugInput accepts valid slugs and trims surrounding whitespace", () => {
    assert.deepEqual(parseSlugInput({ slug: "pubg-mobile-uc" }), { slug: "pubg-mobile-uc" });
    assert.deepEqual(parseSlugInput({ slug: "  steam-gift-card-usd  " }), { slug: "steam-gift-card-usd" });
    const exactMax = "a".repeat(160);
    assert.deepEqual(parseSlugInput({ slug: exactMax }), { slug: exactMax });
  });

  test("parseSlugInput rejects empty, whitespace, oversized, and non-string slugs with a safe message", () => {
    for (const bad of ["", "   ", "a".repeat(161)]) {
      assert.throws(() => parseSlugInput({ slug: bad }), /Invalid catalog address\./);
    }
    assert.throws(() => parseSlugInput({ slug: null as unknown as string }), /Invalid catalog address\./);
    assert.throws(() => parseSlugInput(undefined as unknown as { slug: string }), /Invalid catalog address\./);
  });

  test("createTtlCache caches hits within TTL and reloads after expiry", async () => {
    let now = 1_000;
    const cache = createTtlCache({ ttlMs: CACHE_TTL_MS, maxEntries: MAX_CACHE_ENTRIES, now: () => now });
    let loads = 0;

    const first = await cache.getOrLoad("catalog", async () => ({ rev: ++loads }));
    const second = await cache.getOrLoad("catalog", async () => ({ rev: ++loads }));
    assert.equal(first.rev, 1);
    assert.equal(second.rev, 1);
    assert.equal(loads, 1);

    now += CACHE_TTL_MS;
    const third = await cache.getOrLoad("catalog", async () => ({ rev: ++loads }));
    assert.equal(third.rev, 2);
    assert.equal(loads, 2);
  });

  test("createTtlCache purges expired entries first and bounds live cache to maxEntries (200)", async () => {
    let now = 10_000;
    const cache = createTtlCache({ ttlMs: 1_000, maxEntries: MAX_CACHE_ENTRIES, now: () => now });

    for (let i = 0; i < MAX_CACHE_ENTRIES; i++) {
      await cache.getOrLoad(`item:${i}`, async () => i);
    }
    assert.equal(cache.size(), MAX_CACHE_ENTRIES);
    assert.equal(cache.has("item:0"), true);

    // Adding one more live entry evicts the oldest entry (item:0) so size never exceeds 200.
    await cache.getOrLoad("item:200", async () => 200);
    assert.equal(cache.size(), MAX_CACHE_ENTRIES);
    assert.equal(cache.has("item:0"), false);
    assert.equal(cache.has("item:1"), true);
    assert.equal(cache.has("item:200"), true);

    // Advancing past TTL purges stale entries before inserting a new key.
    now += 2_000;
    await cache.getOrLoad("item:fresh", async () => 999);
    assert.equal(cache.size(), 1);
    assert.equal(cache.has("item:fresh"), true);
  });

  test("catalog.functions never leaks raw database errors to callers", () => {
    const src = readFileSync(join(ROOT, "src/lib/catalog.functions.ts"), "utf8");
    assert.doesNotMatch(src, /throw\s+new\s+Error\([^)]*error\.message/);
    assert.doesNotMatch(src, /throw\s+error\b/);
    assert.match(src, /Could not load the catalog\./);
    assert.match(src, /Could not load this product\./);
    assert.match(src, /Could not load this category\./);
  });
});
