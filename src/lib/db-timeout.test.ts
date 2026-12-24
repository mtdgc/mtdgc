import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  CATALOG_DB_TIMEOUT_MS,
  DB_TIMEOUT_MESSAGE,
  isDbTimeoutError,
  withDbTimeout,
} from "./db-timeout";

const catalogSource = readFileSync(new URL("./catalog.functions.ts", import.meta.url), "utf8");
const timeoutSource = readFileSync(new URL("./db-timeout.ts", import.meta.url), "utf8");

/** Runs fn while tracking timers created through the global setTimeout. */
async function trackTimers<T>(fn: () => Promise<T>) {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const created = new Set<unknown>();
  const cleared = new Set<unknown>();
  globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    const id = (realSet as (...a: unknown[]) => unknown)(handler, ms, ...args);
    created.add(id);
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id?: unknown) => {
    cleared.add(id);
    return (realClear as (id?: unknown) => void)(id);
  }) as typeof clearTimeout;
  const restore = () => {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  };
  try {
    const value = await fn();
    return { value, error: undefined as unknown, created, cleared, restore };
  } catch (error) {
    return { value: undefined as T | undefined, error, created, cleared, restore };
  } finally {
    restore();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("withDbTimeout", () => {
  test("the default catalog timeout is 4500ms and the message is generic", () => {
    assert.equal(CATALOG_DB_TIMEOUT_MS, 4500);
    assert.equal(DB_TIMEOUT_MESSAGE, "The catalog is temporarily unavailable.");
    assert.doesNotMatch(DB_TIMEOUT_MESSAGE, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|process\.env/i);
    assert.doesNotMatch(timeoutSource, /SUPABASE_/);
  });

  test("a fast read returns its data, passes a live AbortSignal and clears the timer", async () => {
    let seen: AbortSignal | undefined;
    const tracked = await trackTimers(() =>
      withDbTimeout(async (signal) => {
        seen = signal;
        return { products: [1, 2] };
      }),
    );
    assert.deepEqual(tracked.value, { products: [1, 2] });
    assert.ok(seen instanceof AbortSignal);
    assert.equal(seen?.aborted, false);
    assert.equal(tracked.created.size, 1);
    for (const id of tracked.created) assert.ok(tracked.cleared.has(id), "timer not cleared");
  });

  test("a read that rejects before the timeout rethrows its own error and clears the timer", async () => {
    const tracked = await trackTimers(() =>
      withDbTimeout(
        async () => {
          throw new Error("Could not load the catalog.");
        },
        { timeoutMs: 50 },
      ),
    );
    assert.ok(tracked.error instanceof Error);
    assert.equal((tracked.error as Error).message, "Could not load the catalog.");
    for (const id of tracked.created) assert.ok(tracked.cleared.has(id), "timer not cleared");
  });

  test("a read that throws synchronously rejects with that error", async () => {
    await assert.rejects(
      withDbTimeout(
        () => {
          throw new Error("sync failure");
        },
        { timeoutMs: 50 },
      ),
      /sync failure/,
    );
  });

  test("a hung read rejects on timeout with the generic message, aborts the signal and clears the timer", async () => {
    let seen: AbortSignal | undefined;
    const started = Date.now();
    const tracked = await trackTimers(() =>
      withDbTimeout(
        (signal) => {
          seen = signal;
          return new Promise<never>(() => undefined);
        },
        { timeoutMs: 30 },
      ),
    );
    assert.ok(Date.now() - started < 2000, "timeout took too long");
    assert.ok(tracked.error instanceof Error);
    assert.equal((tracked.error as Error).message, DB_TIMEOUT_MESSAGE);
    assert.ok(isDbTimeoutError(tracked.error));
    assert.doesNotMatch((tracked.error as Error).message, /SUPABASE|SERVICE_ROLE|PUBLISHABLE/i);
    assert.equal(seen?.aborted, true);
    assert.equal(tracked.created.size, 1);
    for (const id of tracked.created) assert.ok(tracked.cleared.has(id), "timer not cleared");
  });

  test("a slow read that fails because of the abort still surfaces the generic timeout message", async () => {
    await assert.rejects(
      withDbTimeout(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () =>
              reject(new Error("AbortError: This operation was aborted")),
            );
          }),
        { timeoutMs: 20 },
      ),
      (error: unknown) => error instanceof Error && error.message === DB_TIMEOUT_MESSAGE,
    );
  });

  test("a custom timeout message is used when provided", async () => {
    await assert.rejects(
      withDbTimeout(() => new Promise(() => undefined), {
        timeoutMs: 10,
        message: "Custom timeout.",
      }),
      /Custom timeout\./,
    );
  });

  test("a late rejection after the timeout never becomes an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      let fail: ((error: Error) => void) | undefined;
      await assert.rejects(
        withDbTimeout(() => new Promise((_, reject) => (fail = reject)), { timeoutMs: 10 }),
        /temporarily unavailable/,
      );
      fail?.(new Error("late failure"));
      await sleep(30);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("public catalog server functions apply the database timeout", () => {
  const names = [...catalogSource.matchAll(/export const (\w+) = createServerFn\(/g)].map(
    (m) => m[1]!,
  );

  test("catalog.functions.ts declares the expected public server functions", () => {
    assert.deepEqual(names.sort(), [
      "getCategoryBySlug",
      "getProductBySlug",
      "listCatalog",
      "listLinkableGuideSlugs",
    ]);
  });

  test("every database read path in catalog.functions.ts is wrapped in withDbTimeout", () => {
    assert.match(
      catalogSource,
      /import \{ CATALOG_DB_TIMEOUT_MS, withDbTimeout \} from "@\/lib\/db-timeout";/,
    );
    // loadCatalog (listCatalog and listLinkableGuideSlugs), getProductBySlug and getCategoryBySlug.
    assert.equal((catalogSource.match(/withDbTimeout\(async \(signal\) =>/g) ?? []).length, 3);
    assert.equal((catalogSource.match(/\{ timeoutMs: CATALOG_DB_TIMEOUT_MS \}/g) ?? []).length, 3);
    assert.match(catalogSource, /function loadCatalog\(\)[\s\S]*?withDbTimeout\(async \(signal\)/);
    assert.match(catalogSource, /listLinkableGuideSlugs[\s\S]*?await loadCatalog\(\)/);
  });

  test("every Supabase query in catalog.functions.ts is bound to the timeout abort signal", () => {
    const queries = (catalogSource.match(/supabase\s*\.from\(/g) ?? []).length;
    const aborts = (catalogSource.match(/\.abortSignal\(signal\)/g) ?? []).length;
    assert.ok(queries >= 7, "expected the catalog queries");
    assert.equal(aborts, queries);
  });

  test("the timeout only wraps database reads, never the fixture path", () => {
    const load = catalogSource.slice(catalogSource.indexOf("function loadCatalog()"));
    assert.ok(load.indexOf("catalogFixtureEnabled()") < load.indexOf("withDbTimeout("));
  });
});
