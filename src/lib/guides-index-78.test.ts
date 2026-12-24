import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import ts from "typescript";

import { LANDINGS, landingForPayId, landingPath } from "./landings";
import { isPayIdEnabled } from "./payments";

/**
 * Sprint 78: /guides index hub.
 * Evaluates the real /guides head() (imports stubbed) and checks the route source, sitemap entry,
 * guide breadcrumbs and Supabase JS isolation.
 */

const SRC = join(import.meta.dirname, "..");
const ROOT = join(SRC, "..");
const ROUTES = join(SRC, "routes");
const loadModule = createRequire(import.meta.url);

type Meta = Record<string, unknown>;
type Script = { type?: string; children?: string };
type Head = { meta?: Meta[]; links?: { rel?: string; href?: string; hreflang?: string }[]; scripts?: Script[] };
type Options = { head?: (ctx: unknown) => Head; loader?: unknown };

function loadRoute(file: string): Options {
  const source = readFileSync(join(ROUTES, file), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const captured: { options?: Options } = {};
  const stub: unknown = new Proxy(function () {}, {
    get: (_t, prop) => (prop === "__esModule" ? true : prop === Symbol.toPrimitive ? () => "" : stub),
    apply: () => stub,
  });
  const capture = () => (options: Options) => { captured.options = options; return options; };
  const fakeRequire = (id: string) => {
    if (id === "@tanstack/react-router") {
      return { createFileRoute: capture, redirect: (o: unknown) => o, notFound: () => new Error("notFound"), Link: stub, Outlet: stub };
    }
    if (id.startsWith("@/lib/")) {
      const target = join(SRC, id.slice(2));
      for (const ext of [".ts", ".tsx", "/index.ts"]) {
        try { return loadModule(target + ext); } catch { /* try next */ }
      }
    }
    return stub;
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", js.replace(/import\.meta\b/g, "({ env: {} })"))(fakeRequire, module, module.exports);
  assert.ok(captured.options?.head, file + " did not register a head()");
  return captured.options!;
}

const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const metaValues = (head: Head, key: "name" | "property", value: string) =>
  (head.meta ?? []).filter((m) => m[key] === value).map((m) => String(m["content"]));
const titles = (head: Head) => (head.meta ?? []).filter((m) => "title" in m).map((m) => String(m["title"]));
const ldBlocks = (head: Head) =>
  (head.scripts ?? []).filter((s) => s.type === "application/ld+json").map((s) => JSON.parse(String(s.children)) as Record<string, unknown>);

const indexSource = read("routes/guides.index.tsx");
const index = loadRoute("guides.index.tsx");
const head = index.head!({});

describe("sprint 78: /guides route and metadata", () => {
  test("guides.index.tsx registers the /guides/ index route beside guides.$slug.tsx", () => {
    assert.match(indexSource, /createFileRoute\("\/guides\/"\)/);
    assert.ok(existsSync(join(ROUTES, "guides.$slug.tsx")));
    const tree = read("routeTree.gen.ts");
    assert.match(tree, /routes\/guides\.index/);
    assert.match(tree, /fullPath: '\/guides\/'/);
    assert.match(tree, /fullPath: '\/guides\/\$slug'/);
  });

  test("the hub needs no loader, so it does not depend on the catalog database", () => {
    assert.equal(index.loader, undefined);
  });

  test("title, description, canonical, Open Graph and Twitter tags", () => {
    const [title] = titles(head);
    assert.equal(titles(head).length, 1);
    assert.match(title!, /Guides/);
    assert.match(title!, /MTDGC/);
    const description = metaValues(head, "name", "description");
    assert.equal(description.length, 1);
    assert.ok(description[0]!.length >= 30);
    assert.deepEqual((head.links ?? []).filter((l) => l.rel === "canonical").map((l) => l.href), ["https://mtdgc.com/guides"]);
    assert.deepEqual(metaValues(head, "property", "og:url"), ["https://mtdgc.com/guides"]);
    assert.deepEqual(metaValues(head, "property", "og:title"), [title]);
    assert.deepEqual(metaValues(head, "property", "og:description"), description);
    assert.deepEqual(metaValues(head, "property", "og:type"), ["website"]);
    assert.deepEqual(metaValues(head, "property", "og:image"), ["https://mtdgc.com/og/mtdgc.png"]);
    assert.deepEqual(metaValues(head, "name", "twitter:card"), ["summary_large_image"]);
    assert.deepEqual(metaValues(head, "name", "twitter:title"), [title]);
    assert.deepEqual(metaValues(head, "name", "twitter:description"), description);
    assert.deepEqual(metaValues(head, "name", "twitter:image"), ["https://mtdgc.com/og/mtdgc.png"]);
    assert.deepEqual(metaValues(head, "name", "robots"), [], "hub stays indexable");
  });
});

describe("sprint 78: /guides structured data", () => {
  test("BreadcrumbList is Home > Guides", () => {
    const crumbs = ldBlocks(head).find((b) => b["@type"] === "BreadcrumbList");
    assert.ok(crumbs);
    assert.equal(crumbs!["@context"], "https://schema.org");
    const items = crumbs!["itemListElement"] as { position: number; name: string; item: string }[];
    assert.deepEqual(items.map((i) => [i.position, i.name, i.item]), [
      [1, "Home", "https://mtdgc.com/"],
      [2, "Guides", "https://mtdgc.com/guides"],
    ]);
  });

  test("CollectionPage lists every published guide in an ItemList with absolute URLs", () => {
    const page = ldBlocks(head).find((b) => b["@type"] === "CollectionPage");
    assert.ok(page);
    assert.equal(page!["url"], "https://mtdgc.com/guides");
    const list = page!["mainEntity"] as { "@type": string; numberOfItems: number; itemListElement: { position: number; name: string; url: string }[] };
    assert.equal(list["@type"], "ItemList");
    const payId = isPayIdEnabled();
    const expected = LANDINGS.map((l) => landingForPayId(l, payId));
    assert.equal(list.numberOfItems, expected.length);
    assert.deepEqual(list.itemListElement.map((i) => i.position), expected.map((_, i) => i + 1));
    assert.deepEqual(list.itemListElement.map((i) => i.name), expected.map((g) => g.h1));
    assert.deepEqual(list.itemListElement.map((i) => i.url), expected.map((g) => "https://mtdgc.com" + landingPath(g.slug)));
  });

  test("inline JSON-LD goes through the shared safe serializers", () => {
    assert.match(indexSource, /itemListLd\(/);
    assert.match(indexSource, /breadcrumbLd\(/);
    assert.doesNotMatch(indexSource, /JSON\.stringify/);
  });
});

describe("sprint 78: /guides page content and accessibility", () => {
  test("lists every published guide from LANDINGS with links to /guides/$slug", () => {
    assert.match(indexSource, /LANDINGS\.map\(/);
    assert.match(indexSource, /guides\.map\(\(guide\) =>/);
    assert.match(indexSource, /to="\/guides\/\$slug"\s+params=\{\{ slug: guide\.slug \}\}/);
    assert.match(indexSource, /\{guide\.h1\}/);
    assert.match(indexSource, /\{guide\.description\}/);
  });

  test("links to the catalog, how it works and the FAQ", () => {
    for (const to of ["/catalog", "/how-it-works", "/faq"]) assert.ok(indexSource.includes('<Link to="' + to + '"'), to);
  });

  test("one h1, no skipped heading levels, one main landmark and breadcrumbs", () => {
    assert.equal((indexSource.match(/<h1\b/g) ?? []).length, 1);
    const levels = [...indexSource.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i]! - levels[i - 1]! <= 1, "heading jump " + levels.join(","));
    assert.equal((indexSource.match(/<main\b/g) ?? []).length, 1);
    assert.match(indexSource, /<main id="main-content"/);
    assert.match(indexSource, /<Breadcrumbs items=\{\[\{ label: "Home", to: "\/" \}, \{ label: "Guides" \}\]\} \/>/);
  });

  test("mobile links keep 44px touch targets and the page uses no dead dark: classes", () => {
    const links = indexSource.match(/<Link\b[\s\S]*?>/g) ?? [];
    assert.ok(links.length >= 5);
    for (const link of links) assert.match(link, /min-h-11/, link);
    assert.doesNotMatch(indexSource, /(?<![\w-])dark:/);
  });

  test("copy never calls an AUD amount a guide", () => {
    assert.doesNotMatch(indexSource, /(A\$|AUD)\s*[\d.,]*\s*guide/i);
  });
});

describe("sprint 78: sitemap, guide breadcrumbs and footer discovery", () => {
  test("sitemap.xml lists /guides as a static page", () => {
    assert.match(read("routes/sitemap[.]xml.ts"), /\["\/guides", "0\.\d"\]/);
  });

  test("guide pages link back to the hub in the visible and JSON-LD breadcrumbs", () => {
    const guide = read("routes/guides.$slug.tsx");
    assert.ok(guide.includes('{ label: "Guides", to: "/guides" }'));
    assert.ok(guide.includes('{ name: "Guides", path: "/guides" }'));
  });

  test("the footer links to /guides", () => {
    assert.match(read("components/site-footer.tsx"), /\{ to: "\/guides", label: "Guides" \}/);
  });
});

describe("sprint 78: /guides stays free of static Supabase JS", () => {
  test("the route source imports no Supabase client or catalog server function", () => {
    assert.doesNotMatch(indexSource, /supabase/i);
    assert.doesNotMatch(indexSource, /catalog\.functions|linkable-guides/);
  });

  test("the built guides index chunk never statically imports the Supabase JS chunk", async () => {
    const assets = join(ROOT, ".output/public/assets");
    if (!existsSync(assets)) return; // Source check above covers runs before a build.
    // Same static-import forms the bundle guard matches (dynamic import() is deliberately not matched).
    const staticImports = (source: string): string[] =>
      [...source.matchAll(/(?:^|[\s;{}()])(?:import|export)\s*(?:[^'"(;]*?\s*from\s*)?["']((?:\.{1,2}\/|\/)[^"'?#]+\.m?js)(?:[?#][^"'`]*)?["']/g)].map(
        (m) => m[1]!,
      );
    const files = readdirSync(assets).filter((f) => /\.m?js$/.test(f));
    const entries = files.filter((f) => /^guides\.index-[\w-]+\.m?js$/.test(f));
    assert.ok(entries.length >= 1, "built guides.index chunk exists");
    const seen = new Set<string>();
    const queue = [...entries];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      assert.doesNotMatch(file, /^supabase-[\w-]+\.m?js$/, "Supabase JS reached from " + entries.join(","));
      for (const spec of staticImports(readFileSync(join(assets, file), "utf8"))) {
        const name = spec.split("/").pop()!;
        if (files.includes(name)) queue.push(name);
      }
    }
  });
});
