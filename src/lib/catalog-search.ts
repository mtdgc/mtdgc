import { isPurchasable } from "./product-availability";
import { availabilityTier } from "./storefront-lists";

type SearchProduct = {
  name: string;
  brand: string;
  summary: string;
  region: string;
  platform?: string | null;
  category: { name: string } | null;
  tags: readonly string[];
  currency: string;
  variants: readonly { name: string; sku: string; status: string; price_minor: number; currency: string }[];
  slug: string;
  status: string;
  featured_rank: number | null;
  created_at: string;
};

export type CatalogFacet = "platform" | "region";
export type CatalogFacetFilters = { platform?: string; region?: string };

function normalizeFacet(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** Derive facet choices from the published catalogue; never hardcode or mutate listing metadata. */
export function catalogFacetOptions<T extends SearchProduct>(products: readonly T[], facet: CatalogFacet): string[] {
  const options = new Map<string, string>();
  for (const product of products) {
    const raw = product[facet];
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (!options.has(key)) options.set(key, value);
  }
  return [...options.values()].sort((a, b) => {
    const left = a.toLowerCase();
    const right = b.toLowerCase();
    return left < right ? -1 : left > right ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

/** Platform and region are catalogue labels, matched without case or surrounding-space sensitivity. */
export function matchesCatalogFacets<T extends SearchProduct>(product: T, filters: CatalogFacetFilters): boolean {
  const matches = (actual: string | null | undefined, expected: string | undefined) =>
    !expected || expected === "all" || normalizeFacet(actual) === normalizeFacet(expected);
  return matches(product.platform, filters.platform) && matches(product.region, filters.region);
}

const aliases: Record<string, string> = {
  // Game names, abbreviations and denominations present in the current catalogue.
  ff: "free fire",
  freefire: "free fire",
  pubgm: "pubg mobile",
  pubgmobile: "pubg mobile",
  pubgmobileuc: "pubg mobile uc",
  uc: "pubg mobile uc",
  ml: "mobile legends",
  mlbb: "mobile legends",
  mobilelegends: "mobile legends",
  mobilelegendsdiamonds: "mobile legends diamonds",
  coc: "clash of clans",
  clashofclans: "clash of clans",
  goldpass: "gold pass",
  eventpass: "event pass",
  weeklypass: "weekly diamond pass",
  vp: "valorant points",
  valorantpoints: "valorant points",
  robux: "roblox",
  robloxgiftcard: "roblox gift card",
  steamwallet: "steam wallet",
  steamwalletcode: "steam wallet code",
  // Subscription and software names used in the current catalogue.
  nfx: "netflix",
  netflixsubscription: "netflix subscription",
  disneyplus: "disney hotstar",
  m365: "microsoft 365",
  microsoft365: "microsoft 365",
  ms365: "microsoft 365",
  office365: "microsoft 365",
  gpt: "chatgpt",
  chatgptplus: "chatgpt plus",
  ytpremium: "youtube premium",
  googleone: "google one",
  adobecc: "adobe creative cloud",
  capcutpro: "capcut pro",
  // Regional abbreviations and common spacing/spelling variants.
  au: "australia",
  aus: "australia",
  australian: "australia",
  np: "nepal",
  nepali: "nepal",
  nepalese: "nepal",
  giftcard: "gift card",
  giftcards: "gift card",
  topup: "top up",
  topups: "top up",
  license: "licence",
  licenses: "licence",
};

function normalize(value: string): string {
  // NFKC folds full-width letters and digits (for example Japanese IME input "ＦＲＥＥ") to plain ASCII,
  // so they match the same listings as "free". Saved listing text is only compared, never rewritten.
  return value.normalize("NFKC").toLowerCase().replace(/([0-9]),(?=[0-9]{3}\b)/g, "$1").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Token aliases apply to the query, never to saved listing names or offers. */
export function searchScore(product: SearchProduct, query: string): number {
  const tokens = normalize(query).split(/\s+/).filter(Boolean).flatMap((token) => (aliases[token] ?? token).split(" "));
  if (!tokens.length) {
    // A blank query matches everything. A non-blank query made only of punctuation or symbols (such as
    // "[", "(", "*", "+", "?" or a backslash) has no searchable word, so it matches nothing and the
    // catalog shows its "no products match" recovery instead of silently listing every product.
    return query.trim() ? 0 : 1;
  }
  const title = normalize(`${product.name} ${product.brand}`);
  const options = normalize(product.variants.filter((v) => v.status !== "archived").map((v) => `${v.name} ${v.sku}`).join(" "));
  const details = normalize([
    product.summary,
    product.region,
    product.platform,
    product.category?.name,
    product.currency,
    ...product.tags,
    ...product.variants.filter((v) => v.status !== "archived").map((v) => v.currency),
  ].filter(Boolean).join(" "));
  if (!tokens.every((token) => `${title} ${options} ${details}`.includes(token))) return 0;
  return tokens.reduce((score, token) => score + (title.includes(token) ? 10 : options.includes(token) ? 5 : 1), 0) + (title.includes(tokens.join(" ")) ? 20 : 0);
}

/** Null display prices sort last in both directions without exposing hidden values. */
export function compareCatalogProducts<T extends SearchProduct>(a: T, b: T, sort: string, query: string, displayPrice: (product: T) => number | null): number {
  const rank = (a.featured_rank ?? 999) - (b.featured_rank ?? 999);
  if (sort === "price-asc" || sort === "price-desc") {
    const ap = displayPrice(a);
    const bp = displayPrice(b);
    if (ap === null) return bp === null ? rank : 1;
    if (bp === null) return -1;
    return (sort === "price-asc" ? ap - bp : bp - ap) || rank;
  }
  // Orderable listings lead every non-price sort; coming soon follows, unavailable last.
  const tier = availabilityTier(a) - availabilityTier(b);
  if (sort === "availability") return Number(isPurchasable(b)) - Number(isPurchasable(a)) || tier || rank;
  if (sort === "newest") return tier || b.created_at.localeCompare(a.created_at) || rank;
  if (sort === "popular") return tier || rank;
  return tier || searchScore(b, query) - searchScore(a, query) || rank;
}
/**
 * NPR price bands on /catalog ("Under Rs 1,000", "Rs 1,000 to 3,000", "Over Rs 3,000"). Pass the
 * lowest purchasable price in NPR-equivalent paisa (lowestPurchasableNprEquivalent) so AUD listings
 * land in the band matching their NPR value, for example A$20.00 (about Rs 1,800) in Rs 1,000 to 3,000.
 */
export function matchesCatalogPriceBand(lowestNprEquivalent: number | null, price: string): boolean {
  if (price === "all") return true;
  if (lowestNprEquivalent === null) return false;
  if (price === "under-1000") return lowestNprEquivalent < 100000;
  if (price === "1000-3000") return lowestNprEquivalent >= 100000 && lowestNprEquivalent <= 300000;
  if (price === "over-3000") return lowestNprEquivalent > 300000;
  return true;
}
