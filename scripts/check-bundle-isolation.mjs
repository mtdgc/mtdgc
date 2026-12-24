#!/usr/bin/env node
/**
 * Bundle-isolation regression guard.
 *
 * Fails the build when a public storefront chunk (the root entry, the site
 * header, the Sheet dialog, or the guest route chunks for product detail,
 * checkout, track order, support and order view) statically imports the
 * Supabase JS chunk (supabase-*.js) or the Sentry chunk (esm-*.js), directly or
 * through another statically imported chunk. Dynamic import() is allowed,
 * because those chunks are only fetched when a signed-in session needs them.
 *
 * Usage: node scripts/check-bundle-isolation.mjs [assetsDir]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_ASSET_DIRS = [".output/public/assets", ".vercel/output/static/assets", "dist/client/assets", "dist/assets"];

/** Chunk name prefixes that must stay free of static Supabase and Sentry imports. */
export const GUARDED_PREFIXES = [
  "index-",
  "site-header-",
  "sheet-",
  "products._slug-",
  "checkout-",
  "track-order-",
  "support-",
  "order._orderNumber-",
];

/** Chunks that guarded chunks must never statically import. */
export const FORBIDDEN_PATTERNS = [
  { label: "Supabase JS", pattern: /^supabase-[\w-]+\.m?js$/ },
  { label: "Sentry", pattern: /^esm-[\w-]+\.m?js$/ },
];

/** Chunks excluded from a guarded prefix because they belong to other areas (for example admin panels). */
const EXCLUDED = [/^checkout-region-/, /^support-panel-/];

/**
 * Collect static ES module specifiers from a built chunk.
 * Matches "import ... from './x.js'", "export ... from './x.js'" and bare "import './x.js'".
 * Dynamic "import('./x.js')" is deliberately not matched.
 */
/** @param {string} source @returns {string[]} */
export function staticImports(source) {
  const found = new Set();
  // Accept single quotes, double quotes and backticks; relative ("./x", "../x") and
  // root-relative ("/assets/x") specifiers; ".js" and ".mjs"; and "?query" / "#hash" suffixes.
  const fromRe =
    /(?:^|[\s;{}()])(?:import|export)\s*(?:[^'"`();]*?\s*from\s*)?["'`]((?:\.{1,2}\/|\/)[^"'`?#]+\.m?js)(?:[?#][^"'`]*)?["'`]/g;
  for (const match of source.matchAll(fromRe)) found.add(match[1]);
  return [...found];
}

function resolveSpecifier(fromFile, specifier, assetsDir) {
  const bare = specifier.replace(/[?#].*$/, "");
  // Root-relative specifiers such as "/assets/x.js" are served from the client output root.
  if (bare.startsWith("/")) {
    const rooted = bare.replace(/^\/+/, "");
    if (rooted.startsWith("assets/")) return path.join(assetsDir, rooted.slice("assets/".length));
    return path.join(assetsDir, rooted);
  }
  const clean = bare.replace(/^\.\//, "");
  if (clean.startsWith("assets/")) return path.join(assetsDir, clean.slice("assets/".length));
  return path.resolve(path.dirname(fromFile), bare);
}

export function findAssetsDir(cwd = process.cwd(), explicit) {
  if (explicit) return path.resolve(cwd, explicit);
  for (const dir of DEFAULT_ASSET_DIRS) {
    const full = path.join(cwd, dir);
    if (existsSync(full) && statSync(full).isDirectory()) return full;
  }
  return null;
}

/** @param {string[]} files @returns {string[]} */
export function guardedChunks(files) {
  return files.filter((file) => {
    if (!file.endsWith(".js")) return false;
    if (EXCLUDED.some((re) => re.test(file))) return false;
    return GUARDED_PREFIXES.some((prefix) => file.startsWith(prefix));
  });
}

/** Walk the static import graph from one chunk and return paths to any forbidden chunk. */
export function findStaticViolations(entryFile, assetsDir) {
  const violations = [];
  const visited = new Set();
  const stack = [[entryFile, [path.basename(entryFile)]]];
  while (stack.length > 0) {
    const [file, chain] = stack.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    if (!existsSync(file)) {
      // A statically imported chunk that is missing means the graph cannot be verified.
      // Fail instead of silently skipping it and passing.
      violations.push({ label: "missing chunk", chain });
      continue;
    }
    const source = readFileSync(file, "utf8");
    for (const specifier of staticImports(source)) {
      const target = resolveSpecifier(file, specifier, assetsDir);
      const name = path.basename(target);
      const nextChain = [...chain, name];
      const forbidden = FORBIDDEN_PATTERNS.find((entry) => entry.pattern.test(name));
      if (forbidden) {
        violations.push({ label: forbidden.label, chain: nextChain });
        continue;
      }
      if (!existsSync(target)) {
        violations.push({ label: "missing chunk", chain: nextChain });
        continue;
      }
      stack.push([target, nextChain]);
    }
  }
  return violations;
}

/**
 * @typedef {{ label: string, chain: string[] }} Violation
 * @typedef {{ file: string, violations: Violation[] }} ChunkResult
 * @param {string} assetsDir
 * @returns {{ assetsDir: string, guarded: string[], missingPrefixes: string[], results: ChunkResult[] }}
 */
export function checkBundleIsolation(assetsDir) {
  const files = readdirSync(assetsDir);
  const guarded = guardedChunks(files);
  const missingPrefixes = GUARDED_PREFIXES.filter((prefix) => !guarded.some((file) => file.startsWith(prefix)));
  const results = guarded.map((file) => ({ file, violations: findStaticViolations(path.join(assetsDir, file), assetsDir) }));
  return { assetsDir, guarded, missingPrefixes, results };
}

function main() {
  const assetsDir = findAssetsDir(process.cwd(), process.argv[2]);
  if (!assetsDir) {
    console.error("check-bundle-isolation: no built client assets directory found. Run the production build first.");
    process.exit(1);
  }
  const { guarded, missingPrefixes, results } = checkBundleIsolation(assetsDir);
  let failed = false;
  if (missingPrefixes.length > 0) {
    failed = true;
    console.error("check-bundle-isolation: expected guarded chunks not found: " + missingPrefixes.join(", "));
  }
  for (const { file, violations } of results) {
    if (violations.length === 0) {
      console.log("ok   " + file);
      continue;
    }
    failed = true;
    for (const violation of violations) {
      console.error("FAIL " + file + " statically imports " + violation.label + ": " + violation.chain.join(" -> "));
    }
  }
  if (failed) {
    console.error("check-bundle-isolation: FAILED (" + guarded.length + " guarded chunks checked in " + path.relative(process.cwd(), assetsDir) + ")");
    process.exit(1);
  }
  console.log("check-bundle-isolation: PASSED (" + guarded.length + " guarded chunks checked in " + path.relative(process.cwd(), assetsDir) + ")");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
