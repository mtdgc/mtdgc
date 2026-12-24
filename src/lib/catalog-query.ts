import { sanitizeCustomerText } from "./customer-text";

/**
 * Catalog URL search parameters come from shared links, typed addresses and old bookmarks, so they can be
 * oversized, numeric, repeated, malformed or simply unknown. These helpers turn any parsed value into a
 * safe, bounded value (or drop it) so the catalog always renders a normal listing instead of an error or a
 * misleading "no products match" page. Pure functions, unit-tested without a router or database.
 */

/** Longest search text kept from the URL. Longer values are cut cleanly to this length. */
export const CATALOG_QUERY_MAX = 120;
/** Longest category, platform or region value kept from the URL. */
export const CATALOG_FILTER_MAX = 80;
/** Raw characters examined before cleaning, so a huge URL value never costs more than a short scan. */
const RAW_LIMIT = 2048;

export const CATALOG_SORT_IDS = ["relevance", "price-asc", "price-desc", "availability", "popular", "newest"] as const;
export const CATALOG_AVAILABILITY_IDS = ["available", "all", "coming_soon", "unavailable"] as const;
export const CATALOG_PRICE_IDS = ["all", "under-1000", "1000-3000", "over-3000"] as const;
/** Category slugs linked from site navigation, kept even when the category is not in the loaded list. */
export const CATALOG_NAV_CATEGORY_SLUGS = ["game-top-ups", "gift-cards", "subscriptions", "software"] as const;

export type CatalogSearch = {
  q?: string | undefined;
  category?: string | undefined;
  sort?: string | undefined;
  availability?: string | undefined;
  price?: string | undefined;
  platform?: string | undefined;
  region?: string | undefined;
};

/**
 * Picks a scalar from a parsed search value. The router JSON-parses values, so ?q=123 arrives as a number
 * and ?q=true as a boolean; repeated keys (?q=a&q=b) arrive as arrays. Objects and null are dropped.
 */
function scalarText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : undefined;
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (Array.isArray(item)) continue;
      const text = scalarText(item);
      if (text !== undefined && text.trim()) return text;
    }
  }
  return undefined;
}

/** Cuts text to a character (code point) limit without splitting emoji or other surrogate pairs. */
function capCharacters(value: string, max: number): string {
  const characters = Array.from(value);
  return characters.length > max ? characters.slice(0, max).join("") : value;
}

/** Search text: scalar, cleaned of control and bidi-override characters, trimmed and capped at 120 characters. */
export function catalogQueryParam(value: unknown): string | undefined {
  const raw = scalarText(value);
  if (raw === undefined) return undefined;
  // Collapse repeated inner spaces and tabs like the header search does, so ?q=free+++fire reads "free fire".
  const cleaned = sanitizeCustomerText(raw.slice(0, RAW_LIMIT)).replace(/\s+/g, " ");
  const capped = capCharacters(cleaned, CATALOG_QUERY_MAX).trim();
  return capped || undefined;
}

/** Free-form filter label (platform, region): scalar, cleaned, trimmed and capped at 80 characters. */
export function catalogFilterParam(value: unknown): string | undefined {
  const raw = scalarText(value);
  if (raw === undefined) return undefined;
  const cleaned = capCharacters(sanitizeCustomerText(raw.slice(0, RAW_LIMIT)), CATALOG_FILTER_MAX).trim();
  return cleaned || undefined;
}

/** Category slug: cleaned, lower-cased and capped; anything that is not slug-shaped is dropped. */
export function catalogCategoryParam(value: unknown): string | undefined {
  const raw = scalarText(value);
  if (raw === undefined) return undefined;
  const cleaned = sanitizeCustomerText(raw.slice(0, RAW_LIMIT)).toLowerCase();
  if (!cleaned || cleaned.length > CATALOG_FILTER_MAX || !/^[a-z0-9][a-z0-9_-]*$/.test(cleaned)) return undefined;
  return cleaned;
}

function enumParam(value: unknown, allowed: readonly string[]): string | undefined {
  const raw = scalarText(value);
  if (raw === undefined) return undefined;
  const cleaned = sanitizeCustomerText(raw.slice(0, RAW_LIMIT)).toLowerCase();
  return allowed.includes(cleaned) ? cleaned : undefined;
}

/** Sort: one of the known sort ids, otherwise dropped (the page uses relevance). */
export function catalogSortParam(value: unknown): string | undefined {
  return enumParam(value, CATALOG_SORT_IDS);
}

/** Availability: one of the known availability ids, otherwise dropped (the page uses its default). */
export function catalogAvailabilityParam(value: unknown): string | undefined {
  return enumParam(value, CATALOG_AVAILABILITY_IDS);
}

/** Price band: one of the known price ids, otherwise dropped (the page shows all prices). */
export function catalogPriceParam(value: unknown): string | undefined {
  return enumParam(value, CATALOG_PRICE_IDS);
}

/** Validates every catalog search parameter. Unknown keys (such as ?page=-5) are ignored. */
export function validateCatalogSearch(search: Record<string, unknown>): CatalogSearch {
  return {
    q: catalogQueryParam(search["q"]),
    category: catalogCategoryParam(search["category"]),
    sort: catalogSortParam(search["sort"]),
    availability: catalogAvailabilityParam(search["availability"]),
    price: catalogPriceParam(search["price"]),
    platform: catalogFilterParam(search["platform"]),
    region: catalogFilterParam(search["region"]),
  };
}

/**
 * A category from the URL that matches no loaded category and no navigation category can never list a
 * product, so it is treated as "all" instead of showing an empty "no products match" page.
 */
export function resolveCatalogCategory(category: string | undefined, knownSlugs: readonly string[]): string {
  if (!category || category === "all") return "all";
  const key = category.trim().toLowerCase();
  if (knownSlugs.some((slug) => slug.trim().toLowerCase() === key)) return category;
  if ((CATALOG_NAV_CATEGORY_SLUGS as readonly string[]).includes(key)) return category;
  return "all";
}

/**
 * A platform or region from the URL that matches no loaded listing can never list a product, so it is
 * treated as "all" instead of showing an empty "no products match" page. A known value is returned in the
 * catalogue's own spelling so the matching filter chip shows as selected.
 */
export function resolveCatalogFacet(value: string | undefined, knownValues: readonly string[]): string {
  if (!value || value.trim().toLowerCase() === "all") return "all";
  const key = value.trim().toLowerCase();
  return knownValues.find((known) => known.trim().toLowerCase() === key) ?? "all";
}

/**
 * Header search submit: collapse inner whitespace, trim, and cap like the catalog URL does.
 * Blank or whitespace-only text returns undefined so the catalog opens without an empty ?q=.
 */
export function headerSearchQuery(value: string): string | undefined {
  return catalogQueryParam(value.replace(/\s+/g, " "));
}
