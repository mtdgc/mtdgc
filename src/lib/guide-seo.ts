import type { AvailabilityProduct } from "./product-availability";
import { guidesWithOrderable } from "./storefront-lists";

export type GuideSeoInput = { productSlugs: readonly string[] };

/**
 * Single rule for whether a guide is listed in /sitemap.xml.
 * Without live availability (null) every guide stays listed, which is the sitemap's previous fallback.
 * With live availability, general guides and guides whose product can be ordered now are listed.
 * A guide for a listing that is not open for orders (for example Steam while it is coming soon) stays out.
 */
export function guideListedInSitemap(
  guide: GuideSeoInput,
  products: readonly AvailabilityProduct[] | null | undefined,
): boolean {
  if (!products) return true;
  return guidesWithOrderable([guide], products).length > 0;
}

/** Guides listed in the sitemap, in their original order. */
export function guidesListedInSitemap<T extends GuideSeoInput>(
  guides: readonly T[],
  products: readonly AvailabilityProduct[] | null | undefined,
): T[] {
  return guides.filter((guide) => guideListedInSitemap(guide, products));
}

/**
 * Robots directive for a guide page. A guide kept out of the sitemap is "noindex, follow" so search engines
 * can still follow its links but do not index the page; a listed guide gets no robots tag and stays indexable.
 * The page becomes indexable automatically as soon as the shared sitemap rule lists it again.
 */
export function guideRobotsMeta(listed: boolean): { name: "robots"; content: "noindex, follow" }[] {
  return listed ? [] : [{ name: "robots", content: "noindex, follow" }];
}
