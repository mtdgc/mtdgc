/**
 * Keyboard focus after a cart line is removed. The removed button unmounts, which drops focus to <body>
 * (and outside the cart drawer, breaking its focus trap). Pick the next sensible control instead:
 * the remove button of the following line, otherwise of the previous line, otherwise a fallback
 * (the empty-cart action on /cart, or the close button in the drawer).
 */
export function cartRemoveFocusTarget(
  skusBefore: readonly string[],
  removedSku: string,
): { kind: "line"; sku: string } | { kind: "fallback" } {
  const index = skusBefore.indexOf(removedSku);
  if (index === -1) return { kind: "fallback" };
  const next = skusBefore[index + 1];
  if (next !== undefined) return { kind: "line", sku: next };
  const previous = index > 0 ? skusBefore[index - 1] : undefined;
  if (previous !== undefined) return { kind: "line", sku: previous };
  return { kind: "fallback" };
}

/** Attribute placed on each remove button so focus can find it after the cart re-renders. */
export const CART_REMOVE_ATTR = "data-cart-remove";

/** Move focus after removal, once React has rendered the updated cart. */
export function focusAfterCartRemove(
  target: { kind: "line"; sku: string } | { kind: "fallback" },
  scope: ParentNode | null,
  fallback: () => HTMLElement | null,
): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    let element: HTMLElement | null = null;
    if (target.kind === "line" && scope) {
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(target.sku) : target.sku.replace(/"/g, '\\"');
      element = scope.querySelector<HTMLElement>(`[${CART_REMOVE_ATTR}="${escaped}"]`);
    }
    (element ?? fallback())?.focus();
  });
}
