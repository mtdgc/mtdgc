import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const ROOT = resolve(import.meta.dirname, "../..");
const readRoot = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };
type VercelConfig = { headers?: HeaderRule[]; regions?: unknown; functions?: unknown };

const config = JSON.parse(readRoot("vercel.json")) as VercelConfig;
const globalRule = config.headers?.find((entry) => entry.source === "/(.*)");
const globalHeaders = new Map((globalRule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));

function parseCsp(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    directives.set(tokens[0]!.toLowerCase(), tokens.slice(1));
  }
  return directives;
}

// Origins the storefront is allowed to reference from CSP fetch directives.
const ALLOWED_CSP_ORIGINS = new Set([
  "'self'",
  "'none'",
  "data:",
  "blob:",
  "https:",
  "https://*.supabase.co",
  "wss://*.supabase.co",
  "https://*.sentry.io",
]);

describe("security header guardrails (vercel.json)", () => {
  test("the global route rule exists and sets the core security headers", () => {
    assert.ok(globalRule, "Missing global /(.*) header rule in vercel.json");
    assert.equal(globalHeaders.get("x-content-type-options"), "nosniff");
    assert.equal(globalHeaders.get("x-frame-options"), "DENY");
    assert.equal(globalHeaders.get("referrer-policy"), "strict-origin-when-cross-origin");
    const permissions = globalHeaders.get("permissions-policy") ?? "";
    for (const feature of ["camera=()", "microphone=()", "geolocation=()"]) {
      assert.ok(permissions.includes(feature), "Permissions-Policy must disable " + feature);
    }
  });

  test("Content-Security-Policy is present and keeps its strict directives", () => {
    const csp = globalHeaders.get("content-security-policy") ?? "";
    assert.ok(csp.length > 0, "Missing Content-Security-Policy");
    const directives = parseCsp(csp);
    assert.deepEqual(directives.get("frame-ancestors"), ["'none'"]);
    assert.deepEqual(directives.get("object-src"), ["'none'"]);
    assert.deepEqual(directives.get("base-uri"), ["'self'"]);
    assert.deepEqual(directives.get("form-action"), ["'self'"]);
  });

  test("CSP never allows unsafe-eval, unsafe-inline scripts, or plain http origins", () => {
    const csp = globalHeaders.get("content-security-policy") ?? "";
    assert.doesNotMatch(csp, /unsafe-eval/i);
    assert.doesNotMatch(csp, /unsafe-inline/i);
    assert.doesNotMatch(csp, /(^|[\s;])http:/i);
    assert.doesNotMatch(csp, /(^|\s)\*(\s|;|$)/);
  });

  test("CSP only references approved origins and never a project-specific Sentry host", () => {
    const csp = globalHeaders.get("content-security-policy") ?? "";
    assert.doesNotMatch(csp, /boxont\.sentry\.io/i);
    for (const [name, values] of parseCsp(csp)) {
      for (const value of values) {
        if (value.startsWith("'") && !["'self'", "'none'"].includes(value)) {
          assert.fail("Unexpected quoted CSP source " + value + " in " + name);
        }
        assert.ok(ALLOWED_CSP_ORIGINS.has(value), "Unexpected CSP source " + value + " in " + name);
      }
    }
  });

  test("no header rule weakens CSP with a report-only or duplicate policy that allows eval", () => {
    for (const rule of config.headers ?? []) {
      for (const header of rule.headers) {
        if (/content-security-policy/i.test(header.key)) {
          assert.doesNotMatch(header.value, /unsafe-eval|boxont\.sentry\.io/i, rule.source);
        }
      }
    }
  });

  test("Strict-Transport-Security never includes includeSubDomains or preload", () => {
    const raw = readRoot("vercel.json");
    assert.doesNotMatch(raw, /includeSubDomains/i);
    assert.doesNotMatch(raw, /"preload"/i);
    for (const rule of config.headers ?? []) {
      for (const header of rule.headers) {
        if (header.key.toLowerCase() === "strict-transport-security") {
          assert.match(header.value, /max-age=\d+/);
          assert.doesNotMatch(header.value, /includeSubDomains|preload/i);
        }
      }
    }
    const server = readRoot("src/server.ts");
    assert.doesNotMatch(server, /includeSubDomains/i);
  });

  test("no X-Powered-By header and no Vercel region pinning are configured", () => {
    for (const rule of config.headers ?? []) {
      for (const header of rule.headers) assert.notEqual(header.key.toLowerCase(), "x-powered-by");
    }
    assert.equal(config.regions, undefined, "vercel.json must not pin regions");
    assert.doesNotMatch(readRoot("vercel.json"), /"regions?"\s*:/);
  });

  test("the SSR entry does not strip or override the platform security headers", () => {
    const server = readRoot("src/server.ts");
    assert.doesNotMatch(server, /content-security-policy|strict-transport-security|x-powered-by/i);
  });
});
