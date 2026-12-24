import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import ts from "typescript";

import { BARE_PREFIX_REDIRECTS, pathRedirect } from "./path-redirects";

/**
 * Sprint 79: /policies index hub and bare /order redirect.
 * Evaluates the real /policies and policy page head() functions (imports stubbed) and checks the route
 * sources, sitemap, cache/outage coverage, 3-step policy breadcrumbs, Supabase JS isolation and the
 * /order -> /track-order single-hop 301.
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

const POLICIES = [
  { slug: "privacy", name: "Privacy policy", intro: "What MTDGC collects to deliver an order, and how to ask about your data." },
  { slug: "terms", name: "Terms of service", intro: "The terms for ordering game top-ups and gift cards from MTDGC." },
  { slug: "refunds", name: "Refund policy", intro: "When a payment is returned, and when a delivered code or top-up cannot be reversed." },
  { slug: "delivery", name: "Delivery policy", intro: "How digital delivery works after your payment is verified." },
] as const;

const indexSource = read("routes/policies/index.tsx");
const index = loadRoute("policies/index.tsx");
const head = index.head!({});

describe("sprint 79: /policies route and metadata", () => {
  test("policies/index.tsx registers the /policies/ index route beside the four policy pages", () => {
    assert.match(indexSource, /createFileRoute\("\/policies\/"\)/);
    for (const policy of POLICIES) assert.ok(existsSync(join(ROUTES, "policies", policy.slug + ".tsx")), policy.slug);
    const tree = read("routeTree.gen.ts");
    assert.match(tree, /routes\/policies\/index/);
    assert.match(tree, /fullPath: '\/policies\/'/);
  });

  test("the hub needs no loader, so it does not depend on the database", () => {
    assert.equal(index.loader, undefined);
  });

  test("title, description, canonical, Open Graph and Twitter tags", () => {
    const [title] = titles(head);
    assert.equal(titles(head).length, 1);
    assert.match(title!, /Policies/);
    assert.match(title!, /MTDGC/);
    const description = metaValues(head, "name", "description");
    assert.equal(description.length, 1);
    assert.ok(description[0]!.length >= 30);
    for (const word of ["privacy", "terms", "refund", "delivery"]) assert.match(description[0]!, new RegExp(word, "i"));
    assert.deepEqual((head.links ?? []).filter((l) => l.rel === "canonical").map((l) => l.href), ["https://mtdgc.com/policies"]);
    assert.deepEqual(metaValues(head, "property", "og:url"), ["https://mtdgc.com/policies"]);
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

describe("sprint 79: /policies structured data", () => {
  test("BreadcrumbList is Home > Policies", () => {
    const crumbs = ldBlocks(head).find((b) => b["@type"] === "BreadcrumbList");
    assert.ok(crumbs);
    assert.equal(crumbs!["@context"], "https://schema.org");
    const items = crumbs!["itemListElement"] as { position: number; name: string; item: string }[];
    assert.deepEqual(items.map((i) => [i.position, i.name, i.item]), [
      [1, "Home", "https://mtdgc.com/"],
      [2, "Policies", "https://mtdgc.com/policies"],
    ]);
  });

  test("CollectionPage lists all four policies in an ItemList with absolute URLs", () => {
    const page = ldBlocks(head).find((b) => b["@type"] === "CollectionPage");
    assert.ok(page);
    assert.equal(page!["url"], "https://mtdgc.com/policies");
    const list = page!["mainEntity"] as { "@type": string; numberOfItems: number; itemListElement: { position: number; name: string; url: string }[] };
    assert.equal(list["@type"], "ItemList");
    assert.equal(list.numberOfItems, 4);
    assert.deepEqual(list.itemListElement.map((i) => i.position), [1, 2, 3, 4]);
    assert.deepEqual([...list.itemListElement.map((i) => i.name)].sort(), POLICIES.map((p) => p.name).sort());
    assert.deepEqual(
      [...list.itemListElement.map((i) => i.url)].sort(),
      POLICIES.map((p) => "https://mtdgc.com/policies/" + p.slug).sort(),
    );
  });

  test("inline JSON-LD goes through the shared safe serializers", () => {
    assert.match(indexSource, /itemListLd\(/);
    assert.match(indexSource, /breadcrumbLd\(/);
    assert.doesNotMatch(indexSource, /JSON\.stringify/);
    for (const script of head.scripts ?? []) assert.doesNotMatch(String(script.children), /</);
  });
});

describe("sprint 79: /policies page content and accessibility", () => {
  test("lists all four policies with summaries matching each policy page intro and links to each page", () => {
    for (const policy of POLICIES) {
      const page = read("routes/policies/" + policy.slug + ".tsx");
      assert.ok(page.includes(`intro="${policy.intro}"`), policy.slug + " intro changed; update the hub summary");
      assert.ok(indexSource.includes(`to: "/policies/${policy.slug}"`), policy.slug);
      assert.ok(indexSource.includes(`title: "${policy.name}"`), policy.name);
      assert.ok(indexSource.includes(`body: "${policy.intro}"`), policy.slug + " summary");
    }
    assert.match(indexSource, /POLICIES\.map\(\(policy\) =>/);
    assert.match(indexSource, /<Link to=\{policy\.to\}/);
  });

  test("links to support and the FAQ", () => {
    for (const to of ["/support", "/faq"]) assert.ok(indexSource.includes('<Link to="' + to + '"'), to);
  });

  test("one h1, no skipped heading levels, one main landmark and breadcrumbs", () => {
    assert.equal((indexSource.match(/<h1\b/g) ?? []).length, 1);
    const levels = [...indexSource.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i]! - levels[i - 1]! <= 1, "heading jump " + levels.join(","));
    assert.equal((indexSource.match(/<main\b/g) ?? []).length, 1);
    assert.match(indexSource, /<main id="main-content"/);
    assert.match(indexSource, /<Breadcrumbs items=\{\[\{ label: "Home", to: "\/" \}, \{ label: "Policies" \}\]\} \/>/);
  });

  test("mobile links keep 44px touch targets and the page uses no dead dark: classes", () => {
    const links = indexSource.match(/<Link\b[\s\S]*?>/g) ?? [];
    assert.ok(links.length >= 6);
    for (const link of links) assert.match(link, /min-h-11/, link);
    assert.doesNotMatch(indexSource, /(?<![\w-])dark:/);
  });

  test("copy never calls an AUD amount a guide", () => {
    assert.doesNotMatch(indexSource, /(A\$|AUD)\s*[\d.,]*\s*guide/i);
  });
});

describe("sprint 79: sitemap, cache, outage coverage and policy breadcrumbs", () => {
  test("sitemap.xml lists /policies as a static page", () => {
    assert.match(read("routes/sitemap[.]xml.ts"), /\["\/policies", "0\.\d"\]/);
  });

  test("/policies is a cacheable public HTML page", () => {
    assert.match(read("lib/html-cache.ts"), /^\s*"\/policies",$/m);
  });

  test("the outage check covers /policies", () => {
    assert.match(readFileSync(join(ROOT, "scripts/check-outage-http.mjs"), "utf8"), /^\s*"\/policies",$/m);
  });

  test("/policies is part of the SEO metadata contract", () => {
    assert.match(read("lib/seo-metadata-contract.test.ts"), /"\/policies",/);
  });

  for (const policy of POLICIES) {
    test(`/policies/${policy.slug} uses Home > Policies (/policies) > ${policy.name} breadcrumbs`, () => {
      const source = read("routes/policies/" + policy.slug + ".tsx");
      assert.ok(
        source.includes(`{ label: "Home", to: "/" }, { label: "Policies", to: "/policies" }, { label: "${policy.name}" }`),
        "visible breadcrumb",
      );
      const pageHead = loadRoute("policies/" + policy.slug + ".tsx").head!({});
      const crumbs = ldBlocks(pageHead).find((b) => b["@type"] === "BreadcrumbList");
      assert.ok(crumbs, "policy has a BreadcrumbList");
      const items = crumbs!["itemListElement"] as { position: number; name: string; item: string }[];
      assert.deepEqual(items.map((i) => [i.position, i.name, i.item]), [
        [1, "Home", "https://mtdgc.com/"],
        [2, "Policies", "https://mtdgc.com/policies"],
        [3, policy.name, "https://mtdgc.com/policies/" + policy.slug],
      ]);
    });
  }
});

describe("sprint 79: /policies stays free of static Supabase JS", () => {
  test("the route source imports no Supabase client or catalog server function", () => {
    assert.doesNotMatch(indexSource, /supabase/i);
    assert.doesNotMatch(indexSource, /catalog\.functions|linkable-guides/);
  });

  test("the built policies index chunk never statically imports the Supabase JS chunk", async () => {
    const assets = join(ROOT, ".output/public/assets");
    if (!existsSync(assets)) return; // Source check above covers runs before a build.
    const staticImports = (source: string): string[] =>
      [...source.matchAll(/(?:^|[\s;{}()])(?:import|export)\s*(?:[^'"(;]*?\s*from\s*)?["']((?:\.{1,2}\/|\/)[^"'?#]+\.m?js)(?:[?#][^"'`]*)?["']/g)].map(
        (m) => m[1]!,
      );
    const files = readdirSync(assets).filter((f) => /\.m?js$/.test(f));
    const entries = files.filter((f) => /^policies(?:\.index)?-[\w-]+\.m?js$/.test(f));
    assert.ok(entries.length >= 1, "built policies.index chunk exists");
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

describe("sprint 79: bare /order redirects to /track-order in one hop", () => {
  const ORIGIN = "https://mtdgc.com";
  const location = (path: string, method = "GET") => {
    const res = pathRedirect(new Request(ORIGIN + path, { method }));
    return res ? { status: res.status, location: res.headers.get("location") } : null;
  };

  test("the bare prefix map sends /order to /track-order", () => {
    assert.equal(BARE_PREFIX_REDIRECTS["/order"], "/track-order");
  });

  for (const path of ["/order", "/order/", "/order///", "/ORDER", "/Order/", "/ORDER///"]) {
    test(`${path} redirects straight to /track-order`, () => {
      assert.deepEqual(location(path), { status: 301, location: "/track-order" });
    });
  }

  test("query strings are kept", () => {
    assert.deepEqual(location("/order?utm_source=x&b=2"), { status: 301, location: "/track-order?utm_source=x&b=2" });
    assert.deepEqual(location("/order/?utm_source=x"), { status: 301, location: "/track-order?utm_source=x" });
    assert.deepEqual(location("/ORDER/?order=MT-1"), { status: 301, location: "/track-order?order=MT-1" });
  });

  test("HEAD is redirected like GET; POST is left alone", () => {
    assert.deepEqual(location("/order/", "HEAD"), { status: 301, location: "/track-order" });
    assert.equal(location("/order", "POST"), null);
    assert.equal(location("/order/", "POST"), null);
  });

  test("the redirect is permanent and cacheable", () => {
    const res = pathRedirect(new Request(ORIGIN + "/order"));
    assert.equal(res?.status, 301);
    assert.equal(res?.headers.get("cache-control"), "public, max-age=3600");
  });

  test("/order/<orderNumber> pages and lookalike paths are not redirected", () => {
    for (const path of ["/order/MT-123", "/order/MTD-12345", "/order/MT-123?x=1", "/orders", "/orders/", "/ordering", "/track-order"]) {
      const result = location(path);
      if (path === "/orders/") {
        assert.deepEqual(result, { status: 301, location: "/orders" });
      } else {
        assert.equal(result, null, path);
      }
    }
    // A trailing slash on an order page still only drops the slash; it is never sent to /track-order.
    assert.deepEqual(location("/order/MT-123/"), { status: 301, location: "/order/MT-123" });
  });
});
