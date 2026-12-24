import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { LANDINGS } from "./landings";

/**
 * Internal link integrity guardrail.
 *
 * Scans src/routes and src/components for hardcoded internal link targets (<Link to="...">, <a href="/...">,
 * link data such as { to: "/..." } used by the header, footer, breadcrumbs and policy lists, navigate() and
 * redirect() targets, and static prefixes of template targets such as `/guides/${slug}`). Every static target
 * must match a route defined in src/routeTree.gen.ts, and every literal guide slug must exist in the guide
 * registry (LANDINGS), so a renamed or removed route cannot silently leave a dead internal link.
 */

const SRC = join(import.meta.dirname, "..");
const ROOT = join(SRC, "..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/** Route paths defined by the generated route tree, for example "/products/$slug" and "/policies/". */
export function definedRoutes(routeTreeSource = readFileSync(join(SRC, "routeTree.gen.ts"), "utf8")): string[] {
  return [...routeTreeSource.matchAll(/fullPath: '([^']*)'/g)].map((m) => m[1] ?? "");
}

const normalize = (path: string) => {
  const clean = path.split(/[?#]/)[0] ?? "";
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
};

function routeMatches(route: string, target: string): boolean {
  const a = normalize(route).split("/");
  const b = normalize(target).split("/");
  if (a.length !== b.length) return false;
  return a.every((seg, i) => {
    const other = b[i] ?? "";
    if (seg.startsWith("$")) return other.startsWith("$") || other.length > 0;
    return seg === other;
  });
}

export type LinkRef = { file: string; line: number; target: string; kind: string; paramSlug?: string };

const isInternal = (target: string) => target.startsWith("/") && !target.startsWith("//");

function lineOf(source: string, index: number) {
  return source.slice(0, index).split("\n").length;
}

/** Literal slug passed alongside a dynamic route target, for example params={{ slug: "gift-cards" }}. */
function literalParamSlug(tail: string): string | undefined {
  const stop = tail.search(/\/?>|<\/Link>|\}\s*,|\n\s*\n/);
  const scope = tail.slice(0, stop === -1 ? 300 : Math.min(stop + 1, 300));
  return /(?:params:\s*\{\s*|params=\{\{\s*)slug:\s*"([^"]+)"/.exec(scope)?.[1];
}

export function collectLinks(file: string, source: string): LinkRef[] {
  const refs: LinkRef[] = [];
  const rel = relative(ROOT, file);
  const add = (index: number, target: string, kind: string, tail = "") => {
    if (!isInternal(target)) return;
    const paramSlug = literalParamSlug(tail);
    refs.push({ file: rel, line: lineOf(source, index), target, kind, ...(paramSlug ? { paramSlug } : {}) });
  };
  // JSX attributes: to="...", href="/...", to={'...'}, href={'/...'}.
  for (const m of source.matchAll(/\b(to|href)=(?:"([^"]*)"|\{'(\s*[^']*)'\}|\{"([^"]*)"\})/g)) {
    const target = m[2] ?? m[3] ?? m[4] ?? "";
    const index = m.index ?? 0;
    add(index, target, m[1] === "href" ? "href" : "to", source.slice(index + m[0].length));
  }
  // Template literal attributes: to={`/guides/${slug}`}; only the static prefix is checked.
  for (const m of source.matchAll(/\b(to|href)=\{`([^^*$]*)\$\{/g)) {
    const prefix = m[2] ?? "";
    if (isInternal(prefix)) refs.push({ file: rel, line: lineOf(source, m.index ?? 0), target: prefix, kind: "template-prefix" });
  }
  // Object targets: { to: "/..." } in nav data, breadcrumbs, redirects and navigate() calls.
  for (const m of source.matchAll(/\bto:\s*(?:"(\/[^"]*)"|'(\/[^']*)'|`(\/[^^*$]*)(\$\{)?)/g)) {
    const target = m[1] ?? m[2] ?? m[3] ?? "";
    const index = m.index ?? 0;
    const template = m[3] !== undefined && m[4] !== undefined;
    if (template) refs.push({ file: rel, line: lineOf(source, index), target, kind: "template-prefix" });
    else add(index, target, "to:", source.slice(index + m[0].length));
  }
  return refs;
}

const GUIDE_SLUGS = new Set(LANDINGS.map((landing) => landing.slug));

/** Returns null when the target resolves, otherwise a short reason. */
export function unresolvedReason(ref: LinkRef, routes: string[]): string | null {
  const target = normalize(ref.target);
  if (ref.kind === "template-prefix") {
    const prefix = ref.target.replace(/\/+$/, "");
    const ok = routes.some((route) => {
      const r = normalize(route);
      return r === prefix || r.startsWith(prefix + "/") || r.startsWith(ref.target);
    });
    return ok ? null : "no route starts with " + ref.target;
  }
  if (target.includes("$" + "{")) return null;
  const matched = routes.filter((route) => routeMatches(route, target));
  if (matched.length === 0) return target + " matches no defined route";
  // Literal guide slugs must exist in the guide registry.
  const guide = /^\/guides\/([^/$]+)$/.exec(target);
  if (guide && !GUIDE_SLUGS.has(guide[1] ?? "")) return 'guide slug "' + guide[1] + '" is not in LANDINGS';
  if (target === "/guides/$slug" && ref.paramSlug && !ref.paramSlug.startsWith("$") && !GUIDE_SLUGS.has(ref.paramSlug))
    return 'guide slug "' + ref.paramSlug + '" is not in LANDINGS';
  // Literal policy paths must be defined policy routes.
  if (/^\/policies\/./.test(target) && !routes.map(normalize).includes(target)) return target + " is not a defined policy route";
  return null;
}

const FILES = [...walk(join(SRC, "routes")), ...walk(join(SRC, "components"))];

describe("internal link integrity", () => {
  const routes = definedRoutes();
  const refs = FILES.flatMap((file) => collectLinks(file, readFileSync(file, "utf8")));

  test("route tree lists the storefront routes", () => {
    for (const route of ["/", "/catalog", "/guides/$slug", "/policies/refunds", "/support"]) assert.ok(routes.includes(route), route);
  });

  test("scanner finds the hardcoded internal links", () => {
    assert.ok(refs.length >= 150, "expected many internal links, found " + refs.length);
    assert.ok(refs.some((r) => r.kind === "href" && r.target === "/catalog"), "root error page anchors");
    assert.ok(refs.some((r) => r.kind === "to:" && r.target === "/categories/software"), "footer link data");
    assert.ok(refs.some((r) => r.kind === "template-prefix" && r.target === "/guides/"), "footer guide template links");
    assert.ok(refs.some((r) => r.target === "/categories/$slug" && r.paramSlug === "gift-cards"), "literal category slug params");
  });

  test("every static internal link resolves to a defined route or known guide", () => {
    const broken = refs
      .map((ref) => ({ ref, reason: unresolvedReason(ref, routes) }))
      .filter((x) => x.reason)
      .map((x) => x.ref.file + ":" + x.ref.line + " " + x.ref.target + " (" + x.reason + ")");
    assert.deepEqual(broken, []);
  });

  test("external, mail, phone, WhatsApp and hash targets are ignored", () => {
    const sample = '<a href="https://example.com/x"><a href="mailto:a@b.c"><a href="tel:+123"><a href="https://wa.me/123"><a href="#main-content"><Link to="/faq">';
    assert.deepEqual(collectLinks(join(ROOT, "sample.tsx"), sample).map((r) => r.target), ["/faq"]);
  });

  test("a renamed or removed route and an unknown guide slug are reported", () => {
    const sample = '<Link to="/catalogue">x</Link> <Link to="/guides/$slug" params={{ slug: "missing-guide" }}>y</Link> <a href="/policies/refund-policy">z</a> { to: `/guides/${slug}` }';
    const found = collectLinks(join(ROOT, "sample.tsx"), sample);
    assert.equal(found.length, 4);
    const reasons = found.map((ref) => unresolvedReason(ref, routes));
    assert.ok(reasons[0]?.includes("matches no defined route"));
    assert.ok(reasons[1]?.includes("not in LANDINGS"));
    assert.ok(reasons[2]?.includes("matches no defined route"));
    assert.equal(reasons[3], null);
    assert.ok(unresolvedReason({ file: "x", line: 1, target: "/guides/unknown-guide", kind: "to" }, routes)?.includes("not in LANDINGS"));
    assert.equal(unresolvedReason({ file: "x", line: 1, target: "/guides/pubg-uc-nepal", kind: "to" }, routes), null);
  });
});
