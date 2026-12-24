#!/usr/bin/env node
/**
 * Post-build HTTP outage contract check.
 *
 * Starts the built Node server (.output/server/index.mjs) on a free localhost port with every
 * SUPABASE* and VITE_SUPABASE* environment variable removed (and the catalog fixture disabled), so the
 * server runs the unconfigured database path without ever contacting a live database. It then checks
 * that catalog-backed pages answer HTTP 503 with Retry-After 60, Cache-Control no-store and
 * "noindex, nofollow", that the internal outage marker header never leaks, that no environment
 * variable names appear in the HTML, that unknown guides stay 404, and that /sitemap.xml serves the
 * short-cached static fallback.
 *
 * Usage: node scripts/check-outage-http.mjs [serverEntry]
 * Requires a prior production build. Exits 0 on pass and 1 on failure. The child server is always stopped.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_SERVER_ENTRY = ".output/server/index.mjs";
export const STARTUP_TIMEOUT_MS = 30_000;
export const REQUEST_TIMEOUT_MS = 20_000;

export const OUTAGE_PATHS = [
  "/",
  "/catalog",
  "/categories",
  "/categories/game-top-ups",
  "/products",
  "/products/pubg-mobile-uc",
  "/guides/pubg-uc-nepal",
];
export const UNKNOWN_GUIDE_PATH = "/guides/nope-not-a-guide";
export const SITEMAP_PATH = "/sitemap.xml";
/** Malformed slugs can never match a listing, so they stay 404 even while the database is unavailable. */
export const MALFORMED_SLUG_PATHS = ["/categories/Bad_Slug!", "/products/Bad_Slug!"];
/** Well-formed but unverifiable slugs cannot be confirmed during an outage, so they use the outage contract. */
export const UNVERIFIABLE_SLUG_PATHS = ["/categories/nope-unknown-category", "/products/nope-unknown-product"];
/** Static public pages and private order pages that must keep working (never 5xx) during a database outage. */
export const STATIC_PATHS = [
  "/deals",
  "/faq",
  "/guides",
  "/policies",
  "/policies/privacy",
  "/policies/terms",
  "/policies/refunds",
  "/policies/delivery",
  "/cart",
  "/checkout",
  "/track-order",
];
export const MISSING_PATH = "/nope-not-a-page";

/** Private and transactional pages: never stored, never indexed. Nested paths are included. */
export const PRIVATE_HEADER_PATHS = [
  "/cart",
  "/checkout",
  "/auth",
  "/account",
  "/orders",
  "/wishlist",
  "/admin",
  "/admin/nested-check",
  "/order/MTD-HEADER-CHECK",
];
/** Public pages that must not pick up the private headers. /track-order stays indexable. */
export const PUBLIC_HEADER_PATHS = ["/deals", "/faq", "/policies/privacy", "/track-order"];

const ENV_NAME_PATTERN = /SUPABASE|VITE_SUPABASE/;

/** Hides key-like values before any server output is printed. */
function redact(text) {
  return text.replace(/sb_[a-z]+_[\w-]+/g, "[redacted]").replace(/eyJ[\w.-]+/g, "[redacted]");
}

/** Child environment without any database configuration or catalog fixture. */
export function outageEnv(source = process.env, port) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (/^(VITE_)?SUPABASE/.test(key)) continue;
    if (
      key === "MTDGC_CATALOG_FIXTURE" ||
      key === "PORT" ||
      key === "NITRO_PORT" ||
      key === "HOST" ||
      key === "NITRO_HOST"
    )
      continue;
    if (value !== undefined) env[key] = value;
  }
  env.PORT = String(port);
  env.HOST = "127.0.0.1";
  env.NODE_ENV = "production";
  return env;
}

/** Asks the OS for a free ephemeral port, then releases it for the child server. */
export function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => (port ? resolve(port) : reject(new Error("could not find a free port"))));
    });
  });
}

async function waitForServer(base, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("server exited before it started listening");
    }
    try {
      await fetch(base + "/robots.txt", { signal: AbortSignal.timeout(2000) });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error("server did not start listening within " + timeoutMs + "ms");
}

async function get(base, pathname) {
  const res = await fetch(base + pathname, {
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

/** Checks one outage page response and returns a list of failure descriptions. */
export function checkOutagePage(pathname, res) {
  const failures = [];
  if (res.status !== 503) failures.push(pathname + ": expected HTTP 503, got " + res.status);
  if (res.headers.get("retry-after") !== "60")
    failures.push(pathname + ": expected retry-after 60, got " + res.headers.get("retry-after"));
  const cacheControl = res.headers.get("cache-control") ?? "";
  if (!cacheControl.includes("no-store"))
    failures.push(
      pathname + ": expected cache-control to include no-store, got " + (cacheControl || "(none)"),
    );
  if (res.headers.has("x-mtdgc-outage"))
    failures.push(pathname + ": internal outage marker header leaked");
  if (!res.body.includes("noindex, nofollow"))
    failures.push(pathname + ": HTML is missing noindex, nofollow");
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(pathname + ": HTML mentions a database environment variable name");
  return failures;
}

export function checkUnknownGuide(res) {
  const failures = [];
  if (res.status !== 404)
    failures.push(UNKNOWN_GUIDE_PATH + ": expected HTTP 404, got " + res.status);
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(UNKNOWN_GUIDE_PATH + ": HTML mentions a database environment variable name");
  return failures;
}

export function checkMalformedSlug(pathname, res) {
  const failures = [];
  if (res.status !== 404) failures.push(pathname + ": expected HTTP 404 for a malformed slug, got " + res.status);
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(pathname + ": HTML mentions a database environment variable name");
  return failures;
}

export function checkStaticPage(pathname, res) {
  const failures = [];
  if (res.status !== 200) failures.push(pathname + ": expected HTTP 200 during an outage, got " + res.status);
  if (res.headers.has("x-mtdgc-outage"))
    failures.push(pathname + ": internal outage marker header leaked");
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(pathname + ": HTML mentions a database environment variable name");
  return failures;
}

export function checkPrivateHeaders(pathname, res) {
  const failures = [];
  if (res.status >= 500) failures.push(pathname + ": private page returned HTTP " + res.status);
  const cacheControl = (res.headers.get("cache-control") ?? "").toLowerCase();
  if (cacheControl !== "private, no-store")
    failures.push(pathname + ": expected cache-control private, no-store, got " + (cacheControl || "(none)"));
  if (res.headers.get("x-robots-tag") !== "noindex, nofollow")
    failures.push(
      pathname + ": expected x-robots-tag noindex, nofollow, got " + (res.headers.get("x-robots-tag") ?? "(none)"),
    );
  if (res.headers.has("vercel-cdn-cache-control"))
    failures.push(pathname + ": private page carries a CDN cache header");
  return failures;
}

export function checkPublicHeaders(pathname, res) {
  const failures = [];
  const cacheControl = (res.headers.get("cache-control") ?? "").toLowerCase();
  if (cacheControl.includes("no-store") && res.status === 200)
    failures.push(pathname + ": public page is no-store, got " + cacheControl);
  if (res.headers.has("x-robots-tag"))
    failures.push(pathname + ": public page carries x-robots-tag " + res.headers.get("x-robots-tag"));
  if (pathname === "/track-order" && /noindex/.test(res.body))
    failures.push(pathname + ": /track-order HTML is noindex but must stay indexable");
  return failures;
}

export function checkMissingPage(res) {
  const failures = [];
  if (res.status !== 404) failures.push(MISSING_PATH + ": expected HTTP 404, got " + res.status);
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(MISSING_PATH + ": HTML mentions a database environment variable name");
  return failures;
}

export function checkSitemap(res) {
  const failures = [];
  if (res.status !== 200) failures.push(SITEMAP_PATH + ": expected HTTP 200, got " + res.status);
  const cacheControl = res.headers.get("cache-control") ?? "";
  if (!cacheControl.includes("max-age=60") || !cacheControl.includes("s-maxage=60")) {
    failures.push(
      SITEMAP_PATH +
        ": expected fallback cache-control max-age=60 and s-maxage=60, got " +
        (cacheControl || "(none)"),
    );
  }
  if (!res.body.includes("<urlset")) failures.push(SITEMAP_PATH + ": body is not a urlset sitemap");
  if (ENV_NAME_PATTERN.test(res.body))
    failures.push(SITEMAP_PATH + ": XML mentions a database environment variable name");
  return failures;
}

/** The server child started by the current run, tracked so signal handlers can stop it. */
let activeChild;

/** Synchronously stop a child server (used from signal and exit handlers). */
export function killChildSync(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return false;
  try {
    // Kill only this exact child PID, never a name-based process match.
    return child.kill("SIGTERM");
  } catch {
    return false;
  }
}

let signalHandlersInstalled = false;
/**
 * Stop the spawned server if the check is interrupted (Ctrl+C, CI cancellation, runner timeout)
 * so no background server is left listening.
 */
export function installSignalCleanup(proc = process) {
  if (signalHandlersInstalled) return;
  signalHandlersInstalled = true;
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    proc.on(signal, () => {
      killChildSync(activeChild);
      proc.exit(code);
    });
  }
  proc.on("exit", () => {
    killChildSync(activeChild);
  });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timer = new Promise((resolve) => setTimeout(() => resolve("timeout"), 5000).unref());
  if ((await Promise.race([exited, timer])) === "timeout") {
    child.kill("SIGKILL");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
  }
}

export async function runOutageCheck(options = {}) {
  const entry = path.resolve(options.entry ?? DEFAULT_SERVER_ENTRY);
  const log = options.log ?? console.log;
  const failures = [];
  let child;
  try {
    if (!existsSync(entry))
      throw new Error(
        "built server not found at " +
          path.relative(process.cwd(), entry) +
          " (run the production build first)",
      );
    const port = await findFreePort();
    const base = "http://127.0.0.1:" + port;
    child = spawn(process.execPath, [entry], {
      env: outageEnv(process.env, port),
      stdio: ["ignore", "ignore", "pipe"],
      detached: false,
    });
    activeChild = child;
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    child.on("error", (error) => {
      stderr += "\n" + String(error?.message ?? error);
    });
    await waitForServer(base, child, STARTUP_TIMEOUT_MS).catch((error) => {
      throw new Error(error.message + (stderr ? "\nserver stderr (tail):\n" + redact(stderr) : ""));
    });

    for (const pathname of OUTAGE_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkOutagePage(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " -> " + res.status);
    }
    const unknown = await get(base, UNKNOWN_GUIDE_PATH);
    const unknownFailures = checkUnknownGuide(unknown);
    failures.push(...unknownFailures);
    log(
      (unknownFailures.length ? "FAIL " : "ok   ") + UNKNOWN_GUIDE_PATH + " -> " + unknown.status,
    );

    for (const pathname of UNVERIFIABLE_SLUG_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkOutagePage(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " -> " + res.status);
    }
    for (const pathname of MALFORMED_SLUG_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkMalformedSlug(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " -> " + res.status);
    }
    for (const pathname of STATIC_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkStaticPage(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " -> " + res.status);
    }
    for (const pathname of PRIVATE_HEADER_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkPrivateHeaders(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " private headers -> " + res.status);
    }
    for (const pathname of PUBLIC_HEADER_PATHS) {
      const res = await get(base, pathname);
      const pageFailures = checkPublicHeaders(pathname, res);
      failures.push(...pageFailures);
      log((pageFailures.length ? "FAIL " : "ok   ") + pathname + " public headers -> " + res.status);
    }
    const missing = await get(base, MISSING_PATH);
    const missingFailures = checkMissingPage(missing);
    failures.push(...missingFailures);
    log((missingFailures.length ? "FAIL " : "ok   ") + MISSING_PATH + " -> " + missing.status);

    const sitemap = await get(base, SITEMAP_PATH);
    const sitemapFailures = checkSitemap(sitemap);
    failures.push(...sitemapFailures);
    log((sitemapFailures.length ? "FAIL " : "ok   ") + SITEMAP_PATH + " -> " + sitemap.status);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    await stopChild(child);
    if (activeChild === child) activeChild = undefined;
  }
  return failures;
}

async function main() {
  const failures = await runOutageCheck({ entry: process.argv[2] });
  if (failures.length) {
    for (const failure of failures) console.error("FAIL " + failure);
    console.error(
      "check-outage-http: FAILED (" +
        failures.length +
        " problem" +
        (failures.length === 1 ? "" : "s") +
        ")",
    );
    process.exit(1);
  }
  console.log(
    "check-outage-http: PASSED (" +
      OUTAGE_PATHS.length +
      " outage pages, unknown guide 404, " +
        UNVERIFIABLE_SLUG_PATHS.length +
        " unverifiable slugs, " +
        MALFORMED_SLUG_PATHS.length +
        " malformed slugs 404, " +
        STATIC_PATHS.length +
        " static pages, " +
        PRIVATE_HEADER_PATHS.length +
        " private header pages, " +
        PUBLIC_HEADER_PATHS.length +
        " public header pages, missing page 404, sitemap fallback)",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  installSignalCleanup();
  main().catch((error) => {
    console.error(
      "check-outage-http: FAILED (" +
        (error instanceof Error ? error.message : String(error)) +
        ")",
    );
    process.exit(1);
  });
}
