/**
 * Keyboard focus management for wishlist removals.
 * When a wishlist row is removed its Remove button leaves the DOM, so focus must move somewhere sensible
 * instead of dropping to <body>.
 */

export type WishlistFocusTarget =
  | { kind: "remove"; productId: string }
  | { kind: "heading" };

/**
 * Picks the focus target after removing one item from an ordered list of product ids.
 * - If an item now sits at the removed item's index (the next item), focus its Remove button.
 * - Else if there is a previous item, focus its Remove button.
 * - Else (the list is now empty, or the item was not found and nothing remains), focus the page heading.
 */
export function wishlistFocusAfterRemove(
  productIds: readonly string[],
  removedProductId: string,
): WishlistFocusTarget {
  const index = productIds.indexOf(removedProductId);
  const remaining = productIds.filter((id) => id !== removedProductId);
  if (remaining.length === 0) return { kind: "heading" };
  if (index === -1) return { kind: "remove", productId: remaining[0]! };
  const next = remaining[index];
  if (next !== undefined) return { kind: "remove", productId: next };
  return { kind: "remove", productId: remaining[remaining.length - 1]! };
}

/** Polite announcement after a successful removal. */
export function wishlistRemovedMessage(productName: string | null | undefined): string {
  const name = (productName ?? "").trim();
  return name ? "Removed " + name + " from your wishlist." : "Removed a saved product from your wishlist.";
}
