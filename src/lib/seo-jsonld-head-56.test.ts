
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import ts from "typescript";

import { LANDINGS, landingPath } from "./landings";

/**
 * Sprint 56: SSR head and JSON-LD fixes.
 * Evaluates the real route head() functions (imports stubbed) so the 404 head, guide breadcrumbs
 * and product share-image tags are checked by behaviour, not only by source text.
 * Sprint 78: /guides is a real hub page, so guide breadcrumbs are Home > Guides (/guides) > guide.
 */

const SRC = join(import.meta.dirname, "..");
const ROUTES = join(SRC, "routes");
const loadModule = createRequire(import.meta.url);

type Meta = Record<string, unknown>;
type Script = { type?: string; children?: string };
type Head = { meta?: Meta[]; links?: { rel?: string; href?: string }[]; scripts?: Script[] };
type Options = { head?: (ctx: unknown) => Head };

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
      return {
        createFileRoute: capture,
        createRootRouteWithContext: () => capture(),
        redirect: (o: unknown) => o,
        notFound: () => new Error("notFound"),
        Link: stub, Outlet: stub, useNavigate: stub,
      };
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

const metaValues = (head: Head, key: "name" | "property", value: string) =>
  (head.meta ?? []).filter((m) => m[key] === value).map((m) => m["content"]);
const titles = (head: Head) => (head.meta ?? []).filter((m) => "title" in m).map((m) => m["title"]);
const ldBlocks = (head: Head) =>
  (head.scripts ?? []).filter((s) => s.type === "application/ld+json").map((s) => JSON.parse(String(s.children)) as Record<string, unknown>);

const root = loadRoute("__root.tsx");
const guides = loadRoute("guides.$slug.tsx");
const productRoute = loadRoute("products.$slug.tsx");

describe("404 pages get their own title, description and noindex robots", () => {
  const notFoundMatchSets: { label: string; matches: Record<string, unknown>[] }[] = [
    { label: "root _notFound", matches: [{ routeId: "__root__", status: "success", _notFound: true }] },
    { label: "status notFound", matches: [{ routeId: "__root__", status: "success" }, { routeId: "/products/$slug", status: "notFound" }] },
  ];
  for (const { label, matches } of notFoundMatchSets) {
    test(label + ": title, description, robots noindex, nofollow and matching share tags", () => {
      const head = root.head!({ matches });
      assert.deepEqual(titles(head), ["Page not found | MTDGC"]);
      assert.deepEqual(metaValues(head, "name", "description"), ["This MTDGC page could not be found. Browse the catalog or contact support."]);
      assert.deepEqual(metaValues(head, "name", "robots"), ["noindex, nofollow"]);
      assert.deepEqual(metaValues(head, "property", "og:title"), ["Page not found | MTDGC"]);
      assert.deepEqual(metaValues(head, "name", "twitter:title"), ["Page not found | MTDGC"]);
      for (const key of ["og:title", "og:description"] as const) {
        for (const value of metaValues(head, "property", key)) assert.doesNotMatch(String(value), /^MTDGC \| Matrix Digital Goods/);
      }
      assert.equal((head.links ?? []).some((l) => l.rel === "canonical"), false, "404 must not claim a canonical");
    });
  }

  test("normal pages keep the homepage fallback and stay indexable", () => {
    const head = root.head!({ matches: [{ routeId: "__root__", status: "success" }] });
    assert.deepEqual(titles(head), []);
    assert.deepEqual(metaValues(head, "name", "robots"), []);
    assert.equal(metaValues(head, "property", "og:title").length, 1);
    assert.notEqual(metaValues(head, "property", "og:title")[0], "Page not found | MTDGC");
  });
});

describe("guide JSON-LD breadcrumbs match the visible Home > Guides > guide trail", () => {
  for (const landing of LANDINGS) {
    test(landingPath(landing.slug), () => {
      const head = guides.head!({
        params: { slug: landing.slug },
        loaderData: { landing, products: [], guideListed: true, catalogUnavailable: false },
      });
      const crumbs = ldBlocks(head).find((b) => b["@type"] === "BreadcrumbList");
      assert.ok(crumbs, "guide has a BreadcrumbList");
      const items = crumbs!["itemListElement"] as { position: number; name: string; item: string }[];
      assert.equal(items.length, 3);
      assert.deepEqual(items.map((i) => i.position), [1, 2, 3]);
      assert.deepEqual(items.map((i) => i.name), ["Home", "Guides", landing.h1]);
      assert.deepEqual(items.map((i) => i.item), ["https://mtdgc.com/", "https://mtdgc.com/guides", "https://mtdgc.com" + landingPath(landing.slug)]);
      if (landing.slug !== LANDINGS[0]!.slug) {
        assert.equal(items.some((i) => i.item === "https://mtdgc.com" + landingPath(LANDINGS[0]!.slug)), false);
      }
    });
  }

  test("the visible guide breadcrumb links Home and the /guides hub, with the guide as the current page", () => {
    const source = readFileSync(join(ROUTES, "guides.$slug.tsx"), "utf8");
    assert.ok(source.includes('<Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Guides", to: "/guides" }, { label: landing.h1 }]} />'));
  });
});

describe("product share images do not inherit the brand card type and size", () => {
  const product = (image_url: string | null) => ({
    id: "p1", slug: "pubg-mobile-uc", name: "PUBG Mobile UC", category_slug: "game-top-ups",
    category: { slug: "game-top-ups", name: "Game Top-Ups" },
    short_description: "PUBG Mobile UC top-up.", description: "PUBG Mobile UC top-up.", image_url,
    region: "Global", platform: "Mobile", currency: "NPR", status: "active",
    variants: [{ sku: "PUBG-60", name: "60 UC", price_minor: 15500, currency: "NPR", status: "active" }],
  });
  const rootFor = (image_url: string | null) =>
    root.head!({ matches: [
      { routeId: "__root__", status: "success" },
      { routeId: "/products/$slug", status: "success", loaderData: { product: product(image_url), related: [] } },
    ] });
  const brandTags = (head: Head) => [
    ...metaValues(head, "property", "og:image:type"),
    ...metaValues(head, "property", "og:image:width"),
    ...metaValues(head, "property", "og:image:height"),
  ];

  test("product with its own image_url: root omits brand og:image, PNG type and 1200x630", () => {
    const head = rootFor("/images/pubg.jpg");
    assert.deepEqual(metaValues(head, "property", "og:image"), []);
    assert.deepEqual(brandTags(head), []);
    const leaf = productRoute.head!({ params: { slug: "pubg-mobile-uc" }, loaderData: { product: product("/images/pubg.jpg"), related: [] } });
    assert.deepEqual(metaValues(leaf, "property", "og:image"), ["https://mtdgc.com/images/pubg.jpg"]);
    assert.deepEqual(brandTags(leaf), []);
  });

  test("product without an image keeps the brand card and its PNG 1200x630 tags", () => {
    const head = rootFor(null);
    assert.deepEqual(metaValues(head, "property", "og:image"), ["/og/mtdgc.png"]);
    assert.deepEqual(brandTags(head), ["image/png", "1200", "630"]);
  });

  test("non-product pages keep the brand card", () => {
    const head = root.head!({ matches: [{ routeId: "__root__", status: "success" }, { routeId: "/catalog", status: "success", loaderData: {} }] });
    assert.deepEqual(brandTags(head), ["image/png", "1200", "630"]);
  });
});

