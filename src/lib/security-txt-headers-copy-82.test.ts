import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { applySecurityHeaders, CROSS_ORIGIN_OPENER_POLICY, PERMITTED_CROSS_DOMAIN_POLICIES } from "./security-headers";
import { currencyTrustPoint, headerNotices, homePriceLine, marketPricingLine } from "./trust-copy";

const SRC = join(import.meta.dirname, "..");
const ROOT = join(SRC, "..");
const readRoot = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

type Rule = { source: string; headers: { key: string; value: string }[] };
const vercel = JSON.parse(readRoot("vercel.json")) as { headers: Rule[]; regions?: unknown };
const ruleFor = (source: string) => vercel.headers.find((rule) => rule.source === source);
const headerOf = (rule: Rule | undefined, key: string) =>
  rule?.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;

describe("Sprint 82: RFC 9116 security.txt", () => {
  const raw = readRoot("public/.well-known/security.txt");
  const bytes = readFileSync(join(ROOT, "public/.well-known/security.txt"));

  const parse = (text: string) => {
    const fields: Array<{ name: string; value: string }> = [];
    for (const line of text.split(/\r\n|\n/)) {
      if (line.trim() === "" || line.startsWith("#")) continue;
      const match = /^([A-Za-z-]+):[ \t]*(\S.*?)[ \t]*$/.exec(line);
      assert.ok(match, "Malformed security.txt line: " + JSON.stringify(line));
      fields.push({ name: match![1]!.toLowerCase(), value: match![2]! });
    }
    return fields;
  };
  const fields = parse(raw);
  const values = (name: string) => fields.filter((f) => f.name === name).map((f) => f.value);

  test("is valid UTF-8 without a byte order mark and ends with a newline", () => {
    assert.equal(new TextDecoder("utf-8", { fatal: true }).decode(bytes), raw);
    assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(raw.endsWith("\n"));
    assert.doesNotMatch(raw, /\r(?!\n)/);
  });

  test("lists both required contacts", () => {
    assert.deepEqual(values("contact"), ["mailto:hello@mtdgc.com", "https://mtdgc.com/support"]);
    for (const contact of values("contact")) assert.match(contact, /^(mailto:|https:\/\/|tel:)/);
  });

  test("declares English, the canonical URL and a future expiry", () => {
    assert.deepEqual(values("preferred-languages"), ["en"]);
    assert.deepEqual(values("canonical"), ["https://mtdgc.com/.well-known/security.txt"]);
    const expires = values("expires");
    assert.deepEqual(expires, ["2027-12-25T00:00:00.000Z"]);
    assert.match(expires[0]!, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    const expiry = Date.parse(expires[0]!);
    assert.ok(Number.isFinite(expiry), "Expires must be a valid ISO 8601 date");
    assert.ok(expiry > Date.now(), "Expires must be in the future");
    assert.ok(expiry - Date.now() <= 366 * 24 * 3600 * 1000 * 1.05, "Expires should be about a year out");
  });

  test("uses only recognised RFC 9116 fields, each required field once", () => {
    const known = new Set([
      "acknowledgments",
      "canonical",
      "contact",
      "encryption",
      "expires",
      "hiring",
      "policy",
      "preferred-languages",
    ]);
    for (const field of fields) assert.ok(known.has(field.name), "Unknown field " + field.name);
    assert.ok(values("contact").length >= 1);
    assert.equal(values("expires").length, 1);
    for (const single of ["preferred-languages", "policy", "hiring", "acknowledgments"]) {
      assert.ok(values(single).length <= 1, single + " must appear at most once");
    }
  });

  test("vercel.json serves it as UTF-8 plain text with short public caching", () => {
    const rule = ruleFor("/.well-known/security.txt");
    assert.ok(rule, "Missing /.well-known/security.txt header rule");
    assert.equal(headerOf(rule, "content-type"), "text/plain; charset=utf-8");
    assert.equal(headerOf(rule, "cache-control"), "public, max-age=3600");
  });
});

describe("Sprint 82: HTTP response headers", () => {
  const globalRule = ruleFor("/(.*)");

  test("vercel.json sets OAuth-safe COOP and denies cross-domain policies on every path", () => {
    assert.ok(globalRule);
    assert.equal(headerOf(globalRule, "cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(headerOf(globalRule, "x-permitted-cross-domain-policies"), "none");
  });

  test("existing security headers stay, and HSTS is not given includeSubDomains", () => {
    assert.equal(headerOf(globalRule, "x-content-type-options"), "nosniff");
    assert.equal(headerOf(globalRule, "x-frame-options"), "DENY");
    assert.equal(headerOf(globalRule, "referrer-policy"), "strict-origin-when-cross-origin");
    assert.match(headerOf(globalRule, "content-security-policy") ?? "", /frame-ancestors 'none'/);
    assert.doesNotMatch(readRoot("vercel.json"), /includeSubDomains|preload/i);
    assert.doesNotMatch(readRoot("vercel.json"), /"regions?"\s*:/);
    assert.equal(vercel.regions, undefined);
    for (const rule of vercel.headers) {
      for (const h of rule.headers) {
        assert.notEqual(h.value, "same-origin", h.key + " must not isolate popups with plain same-origin");
      }
    }
  });

  test("the SSR entry adds the same headers to pages, redirects and error pages", async () => {
    assert.equal(CROSS_ORIGIN_OPENER_POLICY, "same-origin-allow-popups");
    assert.equal(PERMITTED_CROSS_DOMAIN_POLICIES, "none");
    const page = applySecurityHeaders(
      new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    );
    assert.equal(page.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(page.headers.get("x-permitted-cross-domain-policies"), "none");
    assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(await page.text(), "<!doctype html>");

    const redirect = applySecurityHeaders(new Response(null, { status: 301, headers: { location: "/track-order" } }));
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), "/track-order");
    assert.equal(redirect.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");

    const missing = applySecurityHeaders(new Response("nope", { status: 404, headers: { "cache-control": "no-store" } }));
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.equal(missing.headers.get("x-permitted-cross-domain-policies"), "none");

    const server = readRoot("src/server.ts");
    assert.equal((server.match(/applySecurityHeaders\(/g) ?? []).length, 3, "redirect, success and catch paths");
    assert.doesNotMatch(server, /content-security-policy|strict-transport-security|x-powered-by/i);
  });
});

describe("Sprint 82: repo-wide AUD currency copy guardrail", () => {
  const isTest = (file: string) => /\.test\.[cm]?[jt]sx?$/.test(file) || /(^|\/)__tests__\//.test(file);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (!isTest(relative(SRC, full))) files.push(full);
    }
  };
  walk(SRC);

  const banned: Array<[string, RegExp]> = [
    ["dollar guide", /dollar guide/i],
    ["reading guide", /reading guide/i],
    ["A$ ... guide", /A\$[^\n]{0,80}?\bguide\b/i],
    ["guide after a dollar amount", /\$\s?\d[\d.,]*\s+guide\b/i],
  ];

  test("scans a meaningful set of non-test source files", () => {
    assert.ok(files.length > 150, "Expected to scan the src tree, found " + files.length);
    assert.ok(files.some((f) => f.endsWith("lib/trust-copy.ts")));
    assert.equal(files.some((f) => /\.test\./.test(f)), false);
  });

  test("no non-test file in src calls the Australian dollar amount a guide", () => {
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const [label, pattern] of banned) {
        const match = pattern.exec(text);
        if (match) hits.push(relative(ROOT, file) + ": " + label + ": " + match[0]);
      }
    }
    assert.deepEqual(hits, []);
  });

  test("the guardrail patterns catch the old wording", () => {
    const samples = [
      "Prices in NPR, with an Australian dollar guide.",
      "Australian customers can read the dollar guide.",
      "called the A$ figure a reading guide",
      "Priced in NPR, with an A$ guide.",
      "The Australian dollar (A$) amount shown on a listing is a guide only.",
      "NPR with an A$ guide, order tracking",
    ];
    for (const sample of samples) {
      assert.ok(banned.some(([, pattern]) => pattern.test(sample)), sample);
    }
    assert.equal(banned.some(([, pattern]) => /NPR_PER_AUD_GUIDE|formatAudGuide/.test("NPR_PER_AUD_GUIDE formatAudGuide") && pattern.test("NPR_PER_AUD_GUIDE formatAudGuide")), false);
  });

  test("homePriceLine(false) now says approximate AUD conversion", () => {
    assert.equal(homePriceLine(false), "Prices in NPR, with an approximate AUD conversion.");
    assert.doesNotMatch(homePriceLine(true), /guide/i);
    for (const text of [
      marketPricingLine(false),
      currencyTrustPoint(false).title,
      currencyTrustPoint(false).body,
      ...headerNotices(false),
    ]) {
      assert.doesNotMatch(text, /guide/i, text);
    }
  });
});
