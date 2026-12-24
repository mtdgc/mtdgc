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

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function entry(path: string, priority: string, lastmod?: string | null) {
  const mod = lastmod ? `\n    <lastmod>${lastmod.slice(0, 10)}</lastmod>` : "";
  return `  <url>\n    <loc>${esc(`${SITE_URL}${path}`)}</loc>${mod}\n    <priority>${priority}</priority>\n  </url>`;
}

function staticSitemap() {
  const urls = STATIC_PAGES.map(([path, priority]) => entry(path, priority));
  urls.push(...LANDING_PATHS.map((path) => entry(path, "0.8")));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

async function buildSitemap() {
  const urls = STATIC_PAGES.map(([path, priority]) => entry(path, priority));
  const staticCount = urls.length;
  // Guides: without live availability, keep the full list (previous behaviour); with it, only general guides
  // and guides whose product can be ordered now.
  let guidePaths: string[] = LANDING_PATHS;
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (url && key) {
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
    const [categories, products] = await Promise.all([
      db.from("categories").select("slug").eq("is_published", true).order("sort_order"),
      db.from("products").select("slug, tags, status, currency, updated_at, product_variants(sku, name, status, price_minor, currency)").eq("is_published", true).order("slug"),
    ]);
    if (!products.error && products.data) {
      const availability = products.data.map((row) => ({ slug: row.slug, status: row.status, currency: row.currency, tags: row.tags, variants: row.product_variants ?? [] }));
      guidePaths = guidesListedInSitemap(LANDINGS, availability).map((guide) => landingPath(guide.slug));
    }
    for (const c of categories.data ?? []) urls.push(entry(`/categories/${c.slug}`, "0.7"));
    // Product URLs: real listings that are open for orders. Samples, coming-soon and unavailable pages stay out.
    for (const p of (products.data ?? []).filter((row) =>
      productListedInSitemap({ slug: row.slug, status: row.status, currency: row.currency, tags: row.tags, variants: row.product_variants ?? [] }),
    )) urls.push(entry(`/products/${p.slug}`, "0.8", p.updated_at));
    } catch {
    // Database unreachable or misconfigured: fall back to the static pages and the full guide list below.
    // Never include configuration names or database error text in the XML response.
    urls.splice(staticCount);
    guidePaths = LANDING_PATHS;
    }
  }
  urls.push(...guidePaths.map((path) => entry(path, "0.8")));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        let body: string;
        try {
          body = await buildSitemap();
        } catch {
          // Last resort: still answer with valid XML listing the static pages.
          body = staticSitemap();
        }
        return new Response(body, {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
          },
        });
      },
    },
  },
});
