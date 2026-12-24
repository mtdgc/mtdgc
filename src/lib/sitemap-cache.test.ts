import { afterEach, beforeEach, describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  SITEMAP_DB_TIMEOUT_MS,
  SITEMAP_FALLBACK_CACHE_CONTROL,
  SITEMAP_LIVE_CACHE_CONTROL,
  sitemapResponse,
} from "../routes/sitemap[.]xml";

const ENV_KEYS = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"] as const;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

const product = {
  slug: "sitemap-test-product",
  tags: [],
  status: "available",
  currency: "NPR",
  updated_at: "2026-12-01T00:00:00Z",
  product_variants: [{ sku: "STP-1", name: "Pack", status: "available", price_minor: 10000, currency: "NPR" }],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function mockDatabase(handler: (table: string, signal: AbortSignal | null | undefined) => Promise<Response> | Response) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const table = new URL(href).pathname.split("/").pop() ?? "";
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    return handler(table, signal);
  }) as typeof fetch;
}

function liveDatabase() {
  mockDatabase((table) => json(table === "categories" ? [{ slug: "sitemap-test-category" }] : [product]));
}

async function read(response: Response) {
  const body = await response.text();
  return { response, body, cache: response.headers.get("cache-control") };
}

function assertValidXml(body: string) {
  assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.match(body, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.ok(body.trimEnd().endsWith("</urlset>"));
  assert.equal((body.match(/<url>/g) ?? []).length, (body.match(/<\/url>/g) ?? []).length);
  assert.ok((body.match(/<loc>/g) ?? []).length > 5);
}

function assertNoConfigNames(body: string) {
  assert.doesNotMatch(body, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|environment variable/i);
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env["SUPABASE_URL"] = "https://sitemap-test.invalid";
  process.env["SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_sitemap_test";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("sitemap.xml live and fallback caching", () => {
  test("the database timeout sits between 3 and 4 seconds", () => {
    assert.ok(SITEMAP_DB_TIMEOUT_MS >= 3000 && SITEMAP_DB_TIMEOUT_MS <= 4000);
  });

  test("a live database read lists live category and product URLs with the normal Cache-Control", async () => {
    liveDatabase();
    const { response, body, cache } = await read(await sitemapResponse());
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /application\/xml/);
    assertValidXml(body);
    assert.match(body, /\/categories\/sitemap-test-category</);
    assert.match(body, /\/products\/sitemap-test-product</);
    assert.match(body, /<lastmod>2026-12-01<\/lastmod>/);
    assert.equal(cache, SITEMAP_LIVE_CACHE_CONTROL);
    assert.equal(cache, "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  });

  test("missing configuration serves the static fallback with the short Cache-Control", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_PUBLISHABLE_KEY"];
    let called = false;
    mockDatabase(() => {
      called = true;
      return json([]);
    });
    const { response, body, cache } = await read(await sitemapResponse());
    assert.equal(called, false);
    assert.equal(response.status, 200);
    assertValidXml(body);
    assertNoConfigNames(body);
    assert.doesNotMatch(body, /\/products\//);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
    assert.equal(cache, "public, max-age=60, s-maxage=60");
  });

  test("a database error response serves the static fallback with the short Cache-Control", async () => {
    mockDatabase(() => json({ message: "relation does not exist", code: "42P01" }, 500));
    const { response, body, cache } = await read(await sitemapResponse());
    assert.equal(response.status, 200);
    assertValidXml(body);
    assertNoConfigNames(body);
    assert.doesNotMatch(body, /relation does not exist|42P01/);
    assert.doesNotMatch(body, /\/products\//);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
  });

  test("a category error response alone is also treated as a fallback", async () => {
    mockDatabase((table) => (table === "categories" ? json({ message: "denied" }, 401) : json([product])));
    const { body, cache } = await read(await sitemapResponse());
    assertValidXml(body);
    assert.doesNotMatch(body, /\/products\/sitemap-test-product</);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
  });

  test("a thrown network error serves the static fallback with the short Cache-Control", async () => {
    mockDatabase(() => {
      throw new TypeError("fetch failed");
    });
    const { response, body, cache } = await read(await sitemapResponse());
    assert.equal(response.status, 200);
    assertValidXml(body);
    assertNoConfigNames(body);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
  });

  test("a slow database read times out, is aborted, and serves the short-cached fallback", async () => {
    let aborted = false;
    mockDatabase((_table, signal) => new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      });
    }));
    const started = Date.now();
    const { response, body, cache } = await read(await sitemapResponse(150));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, "timed out after " + elapsed + "ms");
    assert.equal(aborted, true);
    assert.equal(response.status, 200);
    assertValidXml(body);
    assertNoConfigNames(body);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
  });

  test("the timeout still answers when the database ignores the abort signal", async () => {
    mockDatabase(() => new Promise<Response>(() => undefined));
    const started = Date.now();
    const { response, body, cache } = await read(await sitemapResponse(150));
    assert.ok(Date.now() - started < 2000);
    assert.equal(response.status, 200);
    assertValidXml(body);
    assert.equal(cache, SITEMAP_FALLBACK_CACHE_CONTROL);
  });

  test("the fallback XML matches the unconfigured static sitemap", async () => {
    mockDatabase(() => json({ message: "down" }, 503));
    const errored = await read(await sitemapResponse());
    delete process.env["SUPABASE_PUBLISHABLE_KEY"];
    const unconfigured = await read(await sitemapResponse());
    assert.equal(errored.body, unconfigured.body);
  });
});
