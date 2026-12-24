import type { PublicReview } from "@/lib/catalog.functions";

/**
 * Whether approved reviews exist. Empty input publishes nothing.
 *
 * This returns no JSON-LD. Stored reviews have no reviewer name, and Google requires author on every
 * Review. The average rating is not shown on the page, and Google requires a marked-up AggregateRating
 * to be visible. So Product JSON-LD carries neither Review nor AggregateRating, and no author is invented.
 */
export function reviewStructuredData(reviews: PublicReview[] | null | undefined) {
  const published = publishedReviews(reviews);
  return published.length ? { published: true as const } : null;
}

/** Approved reviews that can be shown: a non-blank body and a rating from 1 to 5. */
export function publishedReviews<T extends Pick<PublicReview, "body" | "rating">>(
  reviews: readonly T[] | null | undefined,
): T[] {
  return (reviews ?? []).filter((review) => review.body.trim() && review.rating >= 1 && review.rating <= 5);
}
