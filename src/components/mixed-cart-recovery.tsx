import { useId } from "react";

import { Button } from "@/components/ui/button";
import { useCart } from "@/lib/cart";
import { cartCurrency } from "@/lib/checkout-region";
import { formatMoney } from "@/lib/format";
import {
  cartCurrencyBreakdown,
  currencyRegionLabel,
  keepCurrencyLabel,
  MIXED_CART_EXPLANATION,
  MIXED_CART_HEADING,
} from "@/lib/mixed-cart";

/**
 * Shown on the cart drawer, /cart and /checkout when a cart mixes Nepal (NPR) and Australia (AUD) items.
 * Lists each currency's own subtotal (never one combined figure) and offers one-tap buttons to keep
 * only Nepal (NPR) items or only Australia (AUD) items. Renders nothing for a single-currency cart.
 */
export function MixedCartRecovery({ className = "" }: { className?: string }) {
  const { lines, keepCurrency } = useCart();
  const headingId = useId();
  if (cartCurrency(lines) !== "mixed") return null;
  const breakdown = cartCurrencyBreakdown(lines);

  return (
    <section
      aria-labelledby={headingId}
      data-mixed-cart-recovery
      className={`rounded-xl border border-primary/40 bg-primary/5 p-3.5 text-sm ${className}`}
    >
      <h2 id={headingId} className="font-display text-sm font-semibold">{MIXED_CART_HEADING}</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{MIXED_CART_EXPLANATION}</p>
      <dl className="mt-3 space-y-1">
        {breakdown.map((group) => (
          <div key={group.currency} className="flex items-baseline justify-between gap-3">
            <dt className="text-xs text-muted-foreground">
              {currencyRegionLabel(group.currency)} subtotal ({group.count} {group.count === 1 ? "item" : "items"})
            </dt>
            <dd className="font-mono text-sm font-bold text-price">{formatMoney(group.subtotalMinor, group.currency)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {breakdown.map((group) => (
          <Button
            key={group.currency}
            type="button"
            variant="outline"
            className="min-h-11 w-full whitespace-normal"
            onClick={() => keepCurrency(group.currency)}
          >
            {keepCurrencyLabel(group.currency)}
          </Button>
        ))}
      </div>
    </section>
  );
}
