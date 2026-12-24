import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { catalogFixtureEnabled, fixtureCatalog, fixtureCategory, fixtureProduct } from "@/lib/catalog-fixture";
import { publicDeliveryMethod } from "@/lib/format";
import { pricesHidden } from "@/lib/price-visibility";
import { LANDINGS } from "@/lib/landings";
import { guidesWithOrderable, orderableOnly } from "@/lib/storefront-lists";
import { isValidCatalogSlug } from "@/lib/server-input-validation";
import { safeCatalogServerErrors } from "@/lib/safe-server-errors";
import { CATALOG_DB_TIMEOUT_MS, withDbTimeout } from "@/lib/db-timeout";

export type Variant = {
  id: string;
  sku: string;
  name: string;
  price_minor: number;
  currency: string;
  stock_quantity: number | null;
  status: Database["public"]["Enums"]["product_status"];
  is_default: boolean;
  sort_order: number;
};

export type CatalogProduct = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  summary: string;
  description: string;
  platform: string | null;
  region: string;
  currency: string;
  delivery_method: string;
  delivery_time: string;
  requirements: string[];
  redemption_instructions: string | null;
  refund_eligibility: string;
  tags: string[];
  badges: string[];
  status: Database["public"]["Enums"]["product_status"];
  image_url: string | null;
  featured_rank: number | null;
  created_at: string;
  category: { slug: string; name: string } | null;
  variants: Variant[];
};

export type PublicReview = {
  id: string;
  rating: number;
  body: string;
  created_at: string;
  is_verified_purchase: boolean;
};

export type CatalogCategory = {
  id: string;
  slug: string;
  name: string;
  description: string;
  is_published: boolean;
  sort_order: number;
};

function publicClient() {
  const url = process.env["SUPABASE_URL"]!;
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}

const PRODUCT_SELECT =
  "id, slug, name, brand, summary, description, platform, region, currency, delivery_method, delivery_time, requirements, redemption_instructions, refund_eligibility, tags, badges, status, image_url, featured_rank, created_at, categories(slug, name), product_variants(id, sku, name, price_minor, currency, stock_quantity, status, is_default, sort_order)";

type RawProduct = Record<string, unknown> & {
  categories?: { slug: string; name: string } | null;
  product_variants?: Variant[] | null;
  requirements?: unknown;
};

function shape(row: RawProduct): CatalogProduct {
  const variants = [...(row.product_variants ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const requirements = Array.isArray(row.requirements) ? (row.requirements as string[]) : [];
  const { categories, product_variants: _ignored, ...rest } = row;
  const base = rest as unknown as Omit<CatalogProduct, "category" | "variants" | "requirements">;
  // Sample and coming-soon prices never leave the server: no price, and no option can be ordered.
  const hidden = pricesHidden(base);
  return {
    ...base,
    // Stored wording can promise email delivery the site does not send; only the display-safe form is published.
    delivery_method: publicDeliveryMethod(base.delivery_method),
    requirements,
    category: categories ?? null,
    variants: hidden
      ? variants.map((variant) => ({
          ...variant,
          price_minor: 0,
          status: variant.status === "available" || variant.status === "low_stock" ? "coming_soon" : variant.status,
        }))
      : variants,
  };
}

// Published catalog reads only. Never cache admin, cart, order or user data here.
export const CACHE_TTL_MS = 60_000;
export const MAX_CACHE_ENTRIES = 200;

export function createTtlCache(options?: { ttlMs?: number; maxEntries?: number; now?: () => number }) {
  const ttlMs = options?.ttlMs ?? CACHE_TTL_MS;
  const maxEntries = options?.maxEntries ?? MAX_CACHE_ENTRIES;
  const getNow = options?.now ?? (() => Date.now());
  const entries = new Map<string, { at: number; value: unknown }>();

  async function getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
    const now = getNow();
    const hit = entries.get(key);
    if (hit && now - hit.at < ttlMs) return hit.value as T;
    const value = await load();
    const writeNow = getNow();
    if (entries.size >= maxEntries && !entries.has(key)) {
      for (const [k, entry] of entries) {
        if (writeNow - entry.at >= ttlMs) entries.delete(k);
      }
      if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) entries.delete(oldestKey);
      }
    }
    entries.set(key, { at: writeNow, value });
    return value;
  }

  return {
    getOrLoad,
    size: () => entries.size,
    has: (key: string) => entries.has(key),
    clear: () => entries.clear(),
  };
}

const publicCache = createTtlCache({ ttlMs: CACHE_TTL_MS, maxEntries: MAX_CACHE_ENTRIES });
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  return publicCache.getOrLoad(key, load);
}

export function parseSlugInput(data: { slug: string }): { slug: string } {
  const slug = typeof data?.slug === "string" ? data.slug.trim() : "";
  if (!isValidCatalogSlug(slug)) {
    throw new Error("Invalid catalog address.");
  }
  return { slug };
}

function loadCatalog() {
  if (catalogFixtureEnabled()) return fixtureCatalog();
  return cached("catalog", () => withDbTimeout(async (signal) => {
  const supabase = publicClient();
  const [products, categories] = await Promise.all([
    supabase.from("products").select(PRODUCT_SELECT).eq("is_published", true).abortSignal(signal),
    supabase.from("categories").select("id, slug, name, description, is_published, sort_order").eq("is_published", true).order("sort_order").abortSignal(signal),
  ]);
  if (products.error || categories.error) throw new Error("Could not load the catalog.");
  return {
    products: (products.data ?? []).map((row) => shape(row as RawProduct)),
    categories: (categories.data ?? []) as CatalogCategory[],
  };
  }, { timeoutMs: CATALOG_DB_TIMEOUT_MS }));
}

export const listCatalog = createServerFn({ method: "GET" }).middleware([safeCatalogServerErrors]).handler(() => loadCatalog());

/** Slugs of buying guides worth linking: general guides, or guides with a product that can be ordered now. */
export const listLinkableGuideSlugs = createServerFn({ method: "GET" }).middleware([safeCatalogServerErrors]).handler(async () => {
  const { products } = await loadCatalog();
  return guidesWithOrderable(LANDINGS, products).map((guide) => guide.slug);
});

export const getProductBySlug = createServerFn({ method: "GET" })
  .middleware([safeCatalogServerErrors])
  .validator(parseSlugInput)
  .handler(({ data }) => {
    if (catalogFixtureEnabled()) return fixtureProduct(data.slug);
    return cached(`product:${data.slug}`, () => withDbTimeout(async (signal) => {
    const supabase = publicClient();
    const { data: row, error } = await supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .eq("slug", data.slug)
      .eq("is_published", true)
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error("Could not load this product.");
    if (!row) return { product: null, related: [] as CatalogProduct[], explore: [] as CatalogProduct[], reviews: [] as PublicReview[] };

    const product = shape(row as RawProduct);
    const [{ data: relatedRows }, { data: reviewRows }] = await Promise.all([
      supabase.from("products").select(PRODUCT_SELECT).eq("is_published", true).neq("slug", data.slug).limit(100).abortSignal(signal),
      supabase
        .from("reviews")
        .select("id, rating, body, created_at, is_verified_purchase")
        .eq("product_id", product.id)
        .eq("is_approved", true)
        .order("created_at", { ascending: false })
        .abortSignal(signal),
    ]);
    // Related and explore rails only suggest products that can be ordered now.
    const others = orderableOnly((relatedRows ?? []).map((r) => shape(r as RawProduct)))
      .sort((a, b) => (a.featured_rank ?? 999) - (b.featured_rank ?? 999) || a.name.localeCompare(b.name));
    const sameCategory = others.filter((r) => r.category?.slug === product.category?.slug);
    const otherCategories = others.filter((r) => r.category?.slug !== product.category?.slug);
    return {
      product,
      related: (sameCategory.length ? sameCategory : others).slice(0, 4),
      explore: sameCategory.length ? otherCategories.slice(0, 4) : [],
      reviews: (reviewRows ?? []) as PublicReview[],
    };
    }, { timeoutMs: CATALOG_DB_TIMEOUT_MS }));
  });

export const getCategoryBySlug = createServerFn({ method: "GET" })
  .middleware([safeCatalogServerErrors])
  .validator(parseSlugInput)
  .handler(async ({ data }) => {
    if (catalogFixtureEnabled()) return fixtureCategory(data.slug);
    return withDbTimeout(async (signal) => {
    const supabase = publicClient();
    const { data: category, error } = await supabase
      .from("categories")
      .select("id, slug, name, description, is_published, sort_order")
      .eq("slug", data.slug)
      .eq("is_published", true)
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error("Could not load this category.");
    if (!category) return { category: null, products: [] as CatalogProduct[] };
    const { data: rows, error: rowsError } = await supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .eq("is_published", true)
      .eq("category_id", category.id)
      .abortSignal(signal);
    if (rowsError) throw new Error("Could not load this category.");
    return {
      category: category as CatalogCategory,
      products: (rows ?? []).map((r) => shape(r as RawProduct)),
    };
    }, { timeoutMs: CATALOG_DB_TIMEOUT_MS });
  });
