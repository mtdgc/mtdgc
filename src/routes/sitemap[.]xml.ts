import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { SITE_URL } from "@/lib/format";
import { LANDINGS, LANDING_PATHS, landingPath } from "@/lib/landings";
import { dealsListed } from "@/lib/pricing";
import { guidesListedInSitemap } from "@/lib/guide-seo";
import { productListedInSitemap } from "@/lib/product-seo";

// Static pages. No lastmod: we only publish dates we can stand behind.
const STATIC_PAGES: [string, string][] = [
  ["/", "1.0"],
  ["/catalog", "0.9"],
  ["/products", "0.8"],
  ["/categories", "0.8"],
  ["/guides", "0.7"],
  ["/about", "0.6"],
  ["/how-it-works", "0.6"],
  ["/faq", "0.6"],
  ["/support", "0.5"],
  ["/track-order", "0.5"],
  ["/policies/refunds", "0.4"],
  ["/policies/delivery", "0.4"],
  ["/policies/privacy", "0.4"],
  ["/policies/terms", "0.4"],
  ["/policies", "0.3"],
  // Deals only once a real previous price is published; until then the page is empty and noindex.
  ...(dealsListed() ? [["/deals", "0.5"] as [string, string]] : []),
];

/** Normal caching for a sitemap built from the live database. */
export const SITEMAP_LIVE_CACHE_CONTROL = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";
/** Short caching for the static fallback, so a brief database outage or timeout does not stick at the CDN edge for hours. */
export const SITEMAP_FALLBACK_CACHE_CONTROL = "public, max-age=60, s-maxage=60";
/** Upper bound for the database read. Past this the static fallback is served. */
export const SITEMAP_DB_TIMEOUT_MS = 3500;

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function entry(path: string, priority: string, lastmod?: string | null) {
  const mod = lastmod ? `\n    <lastmod>${lastmod.slice(0, 10)}</lastmod>` : "";
  return `  <url>\n    <loc>${esc(`${SITE_URL}${path}`)}</loc>${mod}\n    <priority>${priority}</priority>\n  </url>`;
}

function renderSitemap(urls: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

function staticSitemap() {
  const urls = STATIC_PAGES.map(([path, priority]) => entry(path, priority));
  urls.push(...LANDING_PATHS.map((path) => entry(path, "0.8")));
  return renderSitemap(urls);
}

type SitemapResult = { body: string; fallback: boolean };

/** Races work against a timeout. The timer is always cleared, and a late settlement of work is ignored. */
function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error("sitemap database timeout"));
    }, ms);
  });
  work.catch(() => undefined);
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function buildSitemap(timeoutMs: number): Promise<SitemapResult> {
  const urls = STATIC_PAGES.map(([path, priority]) => entry(path, priority));
  const staticCount = urls.length;
  // Guides: without live availability, keep the full list (previous behaviour); with it, only general guides
  // and guides whose product can be ordered now.
  let guidePaths: string[] = LANDING_PATHS;
  // Fallback means the XML has no live product or category URLs: missing config, a database error, a timeout or a thrown error.
  let fallback = false;
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (url && key) {
    const controller = new AbortController();
    try {
      const db = createClient<Database>(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input, init) => {
            const headers = new Headers(init?.headers);
            if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
            headers.set("apikey", key);
            return fetch(input, { ...init, headers });
          },
        },
      });
      const [categories, products] = await withTimeout(
        Promise.all([
          db.from("categories").select("slug").eq("is_published", true).order("sort_order").abortSignal(controller.signal),
          db.from("products").select("slug, tags, status, currency, updated_at, product_variants(sku, name, status, price_minor, currency)").eq("is_published", true).order("slug").abortSignal(controller.signal),
        ]),
        timeoutMs,
        () => controller.abort(),
      );
      // A database error response is a fallback, not a live sitemap without products.
      if (products.error || !products.data || categories.error) throw new Error("sitemap database read failed");
      const availability = products.data.map((row) => ({ slug: row.slug, status: row.status, currency: row.currency, tags: row.tags, variants: row.product_variants ?? [] }));
      guidePaths = guidesListedInSitemap(LANDINGS, availability).map((guide) => landingPath(guide.slug));
      for (const c of categories.data ?? []) urls.push(entry(`/categories/${c.slug}`, "0.7"));
      // Product URLs: real listings that are open for orders. Samples, coming-soon and unavailable pages stay out.
      for (const p of products.data.filter((row) =>
        productListedInSitemap({ slug: row.slug, status: row.status, currency: row.currency, tags: row.tags, variants: row.product_variants ?? [] }),
      )) urls.push(entry(`/products/${p.slug}`, "0.8", p.updated_at));
    } catch {
      // Database unreachable, slow or misconfigured: fall back to the static pages and the full guide list below.
      // Never include configuration names or database error text in the XML response.
      urls.splice(staticCount);
      guidePaths = LANDING_PATHS;
      fallback = true;
    }
  } else {
    fallback = true;
  }
  urls.push(...guidePaths.map((path) => entry(path, "0.8")));
  return { body: renderSitemap(urls), fallback };
}

/** Builds the sitemap HTTP response. Exported for unit tests; the route handler below uses it. */
export async function sitemapResponse(timeoutMs: number = SITEMAP_DB_TIMEOUT_MS): Promise<Response> {
  let body: string;
  let fallback = true;
  try {
    const result = await buildSitemap(timeoutMs);
    body = result.body;
    fallback = result.fallback;
  } catch {
    // Last resort: still answer with valid XML listing the static pages.
    body = staticSitemap();
    fallback = true;
  }
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": fallback ? SITEMAP_FALLBACK_CACHE_CONTROL : SITEMAP_LIVE_CACHE_CONTROL,
    },
  });
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: () => sitemapResponse(),
    },
  },
});
