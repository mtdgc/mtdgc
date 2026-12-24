/**
 * Wishlist toggle helpers shared by the product-page wishlist button.
 * Pure functions so labels, duplicate handling and failure copy are unit-tested without a browser.
 */

/** Accessible name for the toggle: names the product and the action the next tap performs. */
export function wishlistToggleLabel(productName: string | null | undefined, saved: boolean): string {
  const name = productName?.trim();
  if (!name) return saved ? "Remove from wishlist" : "Add to wishlist";
  return saved ? `Remove ${name} from wishlist` : `Add ${name} to wishlist`;
}

/** Visible text on the toggle. */
export function wishlistToggleText(saved: boolean): string {
  return saved ? "Saved to wishlist" : "Save to wishlist";
}

/** Polite announcement after a successful toggle. */
export function wishlistToggleStatus(productName: string | null | undefined, saved: boolean): string {
  const name = productName?.trim() || "This product";
  return saved ? `${name} saved to your wishlist.` : `${name} removed from your wishlist.`;
}

export const WISHLIST_TOGGLE_FAILED_MESSAGE = "Your wishlist could not be updated. Please try again.";

/**
 * A unique-violation (Postgres 23505) on insert means the product is already saved, for example after a
 * double tap in another tab. The toggle treats that as saved instead of reporting a failure.
 */
export function isDuplicateWishlistError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "23505");
}
