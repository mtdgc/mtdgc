import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import ts from "typescript";

import { SITE_URL } from "./format";
import { LANDINGS, landingPath } from "./landings";
import { applyPrivateRobotsHeader, isClientOnlyPrivatePath, PRIVATE_ROBOTS_HEADER } from "./private-robots";

/**
 * Sitewide SEO metadata contract.
 *
 * Evaluates the real head() of every route module (with its imports stubbed) instead of matching source
 * text, so a dropped canonical, a duplicated title, a missing description or a newly indexable private
 * route fails here regardless of how the route writes its metadata.
 */

const SRC = join(import.meta.dirname, "..");
const loadModule = createRequire(import.meta.url);
const ROUTES = join(SRC, "routes");

const PRIVATE_ROUTES = ["/cart", "/checkout", "/auth", "/account", "/orders", "/wishlist", "/admin", "/order/$orderNumber"];
const PUBLIC_ROUTES = [
  "/", "/catalog", "/categories", "/categories/$slug", "/products", "/products/$slug", "/deals", "/faq",
  "/about", "/how-it-works", "/support", "/policies", "/policies/privacy", "/policies/terms",
  "/policies/refunds", "/policies/delivery", "/guides", "/guides/$slug", "/track-order",
];
const REDIRECT_ROUTES = ["/delivery", "/privacy", "/terms", "/refund", "/refund-policy", "/track"];

type Meta = Record<string, unknown>;
type Head = { meta?: Meta[]; links?: { rel?: string; href?: string }[] };
type RouteOptions = { head?: (ctx: unknown) => Head; beforeLoad?: unknown; loader?: unknown };

function routeFiles(dir = ROUTES, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.isDirectory()) return routeFiles(join(dir, entry.name), rel);
    return /\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}

function routeIdOf(file: string): string {
  const rel = file.replace(/\.tsx?$/, "").replace(/\[\.]/g, ".");
  const segments = rel.split("/").filter((s) => !/^_/.test(s));
  const last = segments[segments.length - 1];
  if (last === "index") segments.pop();
  else if (last?.endsWith(".index")) segments[segments.length - 1] = last.slice(0, -".index".length);
  return ("/" + segments.join("/")).replace(/\.\$/g, "/$");
}

/** Load a route module with every import replaced by a harmless stub, and capture createFileRoute options. */
function loadRoute(file: string): RouteOptions {
  const source = readFileSync(join(ROUTES, file), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const captured: { options?: RouteOptions } = {};
  const stub: unknown = new Proxy(function () {}, {
    get: (_t, prop) => (prop === "__esModule" ? true : prop === Symbol.toPrimitive ? () => "" : stub),
    apply: () => stub,
  });
  const fakeRequire = (id: string) => {
    if (id === "@tanstack/react-router") {
      return {
        createFileRoute: () => (options: RouteOptions) => { captured.options = options; return options; },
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
  new Function("require", "module", "exports", js.replace(/import\.meta\b/g, "({ env: {} })"))(fakeRequire, module, captured && module.exports);
  assert.ok(captured.options, file + " did not register a route");
  return captured.options!;
}

const product = {
  id: "p1", slug: "pubg-mobile-uc", name: "PUBG Mobile UC", category_slug: "game-top-ups",
  short_description: "PUBG Mobile UC top-up.", description: "PUBG Mobile UC top-up.", image_url: null,
  region: "Global", variants: [{ sku: "PUBG-60", name: "60 UC", price_minor: 15500, currency: "NPR" }],
};
const category = { slug: "game-top-ups", name: "Game top-ups", description: "Game top-up listings." };

function contextFor(route: string, slug?: string): Record<string, unknown> {
  const params = { slug: slug ?? "", orderNumber: "MT123456" };
  let loaderData: unknown = undefined;
  if (route === "/products/$slug") loaderData = { product, related: [] };
  if (route === "/categories/$slug") loaderData = { category, products: [product], categories: [category] };
  if (route === "/guides/$slug") {
    const landing = LANDINGS.find((l) => l.slug === slug);
    loaderData = { landing, products: [product], guideListed: true, catalogUnavailable: false };
  }
  if (["/", "/catalog", "/products", "/categories"].includes(route)) loaderData = { products: [product], categories: [category] };
  return { params, loaderData, matches: [] };
}

function instances(route: string): { label: string; path: string; ctx: Record<string, unknown> }[] {
  if (route === "/guides/$slug") return LANDINGS.map((l) => ({ label: landingPath(l.slug), path: landingPath(l.slug), ctx: contextFor(route, l.slug) }));
  if (route === "/products/$slug") return [{ label: route, path: "/products/pubg-mobile-uc", ctx: contextFor(route, "pubg-mobile-uc") }];
  if (route === "/categories/$slug") return [{ label: route, path: "/categories/game-top-ups", ctx: contextFor(route, "game-top-ups") }];
  if (route === "/order/$orderNumber") return [{ label: route, path: "/order/MT123456", ctx: contextFor(route) }];
  return [{ label: route, path: route, ctx: contextFor(route) }];
}

const files = routeFiles().filter((f) => !f.startsWith("__root") && f !== "README.md");
const routes = new Map<string, { file: string; options: RouteOptions }>();
for (const file of files) {
  if ((file.endsWith(".ts") && !file.endsWith(".tsx")) || file.endsWith("route.tsx")) continue;
  routes.set(routeIdOf(file), { file, options: loadRoute(file) });
}

function headOf(route: string, ctx: Record<string, unknown>): Head {
  const entry = routes.get(route);
  assert.ok(entry, "route " + route + " exists");
  assert.equal(typeof entry!.options.head, "function", route + " declares head()");
  return entry!.options.head!(ctx) ?? {};
}
const metaValue = (head: Head, pick: (m: Meta) => boolean) => (head.meta ?? []).filter((m) => m && pick(m));
const title = (head: Head) => metaValue(head, (m) => "title" in m).map((m) => String(m["title"])).pop();
const named = (head: Head, name: string) => metaValue(head, (m) => m["name"] === name).map((m) => String(m["content"]));
const prop = (head: Head, property: string) => metaValue(head, (m) => m["property"] === property).map((m) => String(m["content"]));
const canonical = (head: Head) => (head.links ?? []).filter((l) => l.rel === "canonical").map((l) => l.href);

const expectedCanonical = (path: string) => SITE_URL + path;

// Built from parts so the banned platform name is never spelled out in this file.
const BANNED_PLATFORM = ["lov", "able"].join("");

describe("SEO metadata contract: route inventory", () => {
  test("every route is classified as public, private or redirect-only", () => {
    const known = new Set([...PRIVATE_ROUTES, ...PUBLIC_ROUTES, ...REDIRECT_ROUTES]);
    for (const route of routes.keys()) assert.ok(known.has(route), "unclassified route " + route + " (" + routes.get(route)!.file + ")");
    for (const route of known) assert.ok(routes.has(route), "missing route " + route);
  });

  test("redirect-only legacy routes do not render their own page metadata", () => {
    for (const route of REDIRECT_ROUTES) assert.equal(routes.get(route)!.options.head, undefined, route);
  });
});

describe("SEO metadata contract: private and transactional routes are noindex, nofollow", () => {
  for (const route of PRIVATE_ROUTES) {
    test(route + " emits robots noindex, nofollow", () => {
      for (const { ctx } of instances(route)) {
        const robots = named(headOf(route, ctx), "robots");
        assert.ok(robots.some((r) => /noindex/.test(r) && /nofollow/.test(r)), route + " robots: " + JSON.stringify(robots));
      }
    });
  }

  test("client-only account routes send X-Robots-Tag noindex, nofollow on their server HTML shell", async () => {
    for (const path of ["/account", "/orders", "/wishlist", "/admin", "/admin/anything"]) {
      assert.equal(isClientOnlyPrivatePath(path), true, path);
      const out = applyPrivateRobotsHeader(
        new Request("https://mtdgc.com" + path),
        new Response("<html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
      );
      assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER, path);
      assert.equal(await out.text(), "<html></html>");
    }
    // /cart, /checkout, /auth and /order/* now also carry the header (see private-cache-mobile-32.test.ts).
    for (const path of ["/", "/catalog", "/track-order", "/accountant", "/carts"]) {
      assert.equal(isClientOnlyPrivatePath(path), false, path);
      const res = new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
      assert.equal(applyPrivateRobotsHeader(new Request("https://mtdgc.com" + path), res).headers.has("x-robots-tag"), false, path);
    }
    const asset = new Response("x", { status: 200, headers: { "content-type": "application/javascript" } });
    assert.equal(applyPrivateRobotsHeader(new Request("https://mtdgc.com/account"), asset).headers.has("x-robots-tag"), false);
    assert.match(readFileSync(join(SRC, "server.ts"), "utf8"), /applyPrivateRobotsHeader\(/);
  });

  test("noindex transactional pages are not listed in sitemap.xml, while /track-order stays listed", () => {
    const sitemap = readFileSync(join(ROUTES, "sitemap[.]xml.ts"), "utf8");
    for (const path of ["/cart", "/checkout", "/auth", "/account", "/orders", "/wishlist", "/admin"]) {
      assert.equal(sitemap.includes('["' + path + '"'), false, path);
    }
    assert.equal(sitemap.includes('["/track-order"'), true, "/track-order stays in the sitemap");
  });
});

describe("SEO metadata contract: public indexable routes", () => {
  const seenTitles = new Map<string, string>();

  for (const route of PUBLIC_ROUTES) {
    for (const { label, path, ctx } of instances(route)) {
      test(label + " has a unique descriptive title, description, absolute canonical and matching Open Graph tags", () => {
        const head = headOf(route, ctx);
        const t = title(head);
        assert.ok(t && t.trim().length >= 5, label + " title: " + t);
        assert.match(t!, /MTDGC/, label + " title names MTDGC");
        assert.equal(t!.toLowerCase().includes(BANNED_PLATFORM), false, label);
        assert.doesNotMatch(t!, /\u2014/, label + " title has an em dash");
        assert.doesNotMatch(t!, /\b(instant|official|best|#1|guaranteed)\b/i, label + " title claim");
        const previous = seenTitles.get(t!);
        assert.equal(previous, undefined, label + " duplicates the title of " + previous);
        seenTitles.set(t!, label);

        const descriptions = named(head, "description");
        assert.ok(descriptions.length === 1 && descriptions[0]!.trim().length >= 30, label + " description: " + JSON.stringify(descriptions));
        assert.equal(descriptions[0]!.toLowerCase().includes(BANNED_PLATFORM), false, label);
        assert.equal(descriptions[0]!.includes("\u2014"), false, label);

        const links = canonical(head);
        assert.deepEqual(links, [expectedCanonical(path)], label + " canonical");
        assert.ok(path === "/" || !path.endsWith("/"), label + " path has no trailing slash");

        const ogUrl = prop(head, "og:url");
        assert.deepEqual(ogUrl, [expectedCanonical(path)], label + " og:url");
        assert.deepEqual(prop(head, "og:title"), [t], label + " og:title matches title");
        assert.deepEqual(prop(head, "og:description"), descriptions, label + " og:description matches description");

        const robots = named(head, "robots");
        if (route === "/deals") {
          // /deals stays noindex only while no real sale price is published.
          for (const r of robots) assert.match(r, /^noindex/);
        } else if (route === "/guides/$slug") {
          for (const r of robots) assert.equal(r, "noindex, follow", label);
        } else {
          assert.deepEqual(robots, [], label + " is indexable");
        }
      });
    }
  }
});

describe("SEO metadata contract: intentional noindex states are preserved", () => {
  test("coming-soon guides keep noindex, follow", () => {
    const steam = LANDINGS.find((l) => l.slug === "steam-gift-card-nepal")!;
    const ctx = contextFor("/guides/$slug", steam.slug);
    (ctx["loaderData"] as Record<string, unknown>)["guideListed"] = false;
    assert.deepEqual(named(headOf("/guides/$slug", ctx), "robots"), ["noindex, follow"]);
  });

  test("catalog outages keep noindex, nofollow", () => {
    const unavailable = { unavailable: true };
    for (const route of ["/products/$slug", "/categories/$slug", "/guides/$slug"]) {
      const ctx = contextFor(route, route === "/guides/$slug" ? "pubg-uc-nepal" : "x");
      ctx["loaderData"] = route === "/guides/$slug" ? { ...(ctx["loaderData"] as object), catalogUnavailable: true } : unavailable;
      const robots = named(headOf(route, ctx), "robots");
      assert.ok(robots.includes("noindex, nofollow"), route + " " + JSON.stringify(robots));
    }
  });
});
