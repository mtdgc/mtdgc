import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef } from "react";
import { canonicalLinks } from "@/lib/seo";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SafeImage } from "@/components/safe-image";
import { Button } from "@/components/ui/button";
import { MAX_QTY, useCart } from "@/lib/cart";
import { requirementHelp } from "@/lib/product-help";
import { orderDetailInputAttrs } from "@/lib/order-detail-input";
import { formatMoney, SITE_URL } from "@/lib/format";
import { cartCurrency, lineCurrency } from "@/lib/checkout-region";
import { MixedCartRecovery } from "@/components/mixed-cart-recovery";
import { isPayIdEnabled } from "@/lib/payments";
import { GIFT_CARD_PRICE_DISCLOSURE, isGiftCardCategory } from "@/lib/gift-card-pricing";
import { cartRemoveFocusTarget, focusAfterCartRemove } from "@/lib/cart-remove-focus";

export const Route = createFileRoute("/cart")({
  head: () => ({
    meta: [
      { title: "Your cart | MTDGC" },
      { name: "description", content: "Review the products in your MTDGC cart before sending your order for confirmation." },
      { property: "og:title", content: "Your cart | MTDGC" },
      { property: "og:description", content: "Review the products in your MTDGC cart before sending your order for confirmation." },
      { name: "twitter:title", content: "Your cart | MTDGC"  },
      { name: "twitter:description", content: "Review the products in your MTDGC cart before sending your order for confirmation."  },
      { property: "og:url", content: `${SITE_URL}/cart` },
      { property: "og:type", content: "website" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: canonicalLinks(`${SITE_URL}/cart`),
  }),
  component: CartPage,
});

function CartPage() {
  const { lines, count, subtotalMinor, setQuantity, remove, updateFields, clear, hydrated } = useCart();
  const hasGiftCard = lines.some((line) => isGiftCardCategory(line.categorySlug));
  const listRef = useRef<HTMLUListElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  // Removing a line unmounts its button; keep keyboard focus on the next line or the empty-cart panel.
  const removeLine = (sku: string) => {
    const target = cartRemoveFocusTarget(lines.map((line) => line.sku), sku);
    remove(sku);
    focusAfterCartRemove(target, listRef.current, () => emptyRef.current);
  };

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto min-h-screen max-w-4xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Cart" }]} />
        <h1 className="font-display text-[26px] font-medium md:text-4xl">Your cart</h1>

        {!hydrated ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading your cart.</p>
        ) : lines.length === 0 ? (
          <div ref={emptyRef} tabIndex={-1} className="mt-8 rounded-lg border border-border px-4 py-14 text-center focus:outline-none">
            <p className="font-display font-medium">Your MTDGC cart is empty</p>
            <p className="mt-1 text-sm text-muted-foreground">Browse the catalog to start an order, or check an existing order below.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button asChild><Link to="/catalog">Browse catalog</Link></Button>
              <Button asChild variant="outline"><Link to="/track-order">Track an order</Link></Button>
              <Button asChild variant="outline"><Link to="/support">Contact support</Link></Button>
            </div>
          </div>
        ) : (
          <>
            <ul ref={listRef} className="mt-6 divide-y divide-border">
              {lines.map((line) => (
                <li key={line.sku} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 py-4 sm:grid-cols-[auto_1fr_auto] sm:items-start">
                  {line.image ? (
                    <Link to="/products/$slug" params={{ slug: line.productSlug }}>
                      <SafeImage src={line.image} alt={line.productName} width={64} height={64} loading="lazy" decoding="async" className="size-16 rounded-md object-cover" fallback={<span aria-hidden="true" className="block size-16 rounded-md bg-secondary" />} />
                    </Link>
                  ) : (
                    <span aria-hidden="true" className="size-16 rounded-md bg-secondary" />
                  )}
                  <div className="min-w-0 flex-1">
                    <Link to="/products/$slug" params={{ slug: line.productSlug }} className="inline-flex min-h-11 items-center font-display text-sm font-medium hover:text-primary">
                      {line.productName}
                    </Link>
                    <p className="text-xs text-muted-foreground">{isGiftCardCategory(line.categorySlug) ? "Face value: " + line.variantName : line.variantName} · Region: {line.region ?? "See product"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{isGiftCardCategory(line.categorySlug) ? "MTDGC selling price: " + formatMoney(line.priceMinor, lineCurrency(line)) + " each" : "Unit price: " + formatMoney(line.priceMinor, lineCurrency(line))}</p>
                    <p className="mt-1 font-display text-sm">Line total: {formatMoney(line.priceMinor * line.quantity, lineCurrency(line))}</p>
                    {line.fields && Object.keys(line.fields).length > 0 && (
                      <details className="mt-3">
                        <summary className="inline-flex min-h-11 cursor-pointer items-center font-display text-xs font-medium">Edit order details</summary>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {Object.entries(line.fields).map(([key, value]) => {
                            const id = `cart-${line.sku}-${key.replace(/\W+/g, "-")}`;
                            return <label key={key} htmlFor={id} className="block font-display text-xs text-muted-foreground">
                              {key}
                              <input id={id} value={value} maxLength={120} {...orderDetailInputAttrs(key)} aria-describedby={`${id}-help`} onChange={(event) => updateFields(line.sku, { ...line.fields, [key]: event.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground focus:border-primary focus:outline-none" />
                              <span id={`${id}-help`} className="mt-1 block font-body text-xs">{requirementHelp(key)}</span>
                            </label>;
                          })}
                        </div>
                      </details>
                    )}
                  </div>
                  <div className="col-span-2 flex items-center gap-1 sm:col-span-1">
                    <Button type="button" variant="outline" size="icon" disabled={line.quantity <= 1} aria-label={`Reduce quantity of ${line.productName}`} onClick={() => setQuantity(line.sku, Math.max(1, line.quantity - 1))}>−</Button>
                    <span className="w-6 text-center font-display text-sm" aria-live="polite" aria-label={`Quantity of ${line.productName}: ${line.quantity}`}>{line.quantity}</span>
                    <Button type="button" variant="outline" size="icon" disabled={line.quantity >= MAX_QTY} aria-label={`Increase quantity of ${line.productName}`} onClick={() => setQuantity(line.sku, Math.min(MAX_QTY, line.quantity + 1))}>+</Button>
                    <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${line.productName} from cart`} data-cart-remove={line.sku} onClick={() => removeLine(line.sku)}>Remove</Button>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mt-6 rounded-2xl border border-border bg-card p-4">
              <div className="mb-2 flex items-center justify-between text-sm"><span>Items</span><span>{count}</span></div>
              <div className="flex items-center justify-between font-display">
                <span>Estimated total</span>
                <strong className="font-mono text-lg text-price">{cartCurrency(lines) === "mixed" ? "Mixed NPR and AUD" : formatMoney(subtotalMinor, cartCurrency(lines))}</strong>
              </div>
              {hasGiftCard && <p className="mt-2 text-xs text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
              {cartCurrency(lines) === "mixed" && <MixedCartRecovery className="mt-4" />}
              <p className="mt-2 text-xs text-muted-foreground">
                {cartCurrency(lines) === "AUD" && isPayIdEnabled()
                  ? "No card is charged on this site. After you place the order you pay the AUD total by PayID from your Australian bank app, then upload your payment receipt."
                  : cartCurrency(lines) === "mixed" && isPayIdEnabled()
                    ? "No card is charged on this site. After you place an order you pay NPR orders by QR code or bank transfer, or AUD orders by PayID, then upload your payment confirmation."
                    : "No card is charged on this site. After you place the order you pay by QR code or bank transfer, then upload your payment screenshot."}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button asChild size="lg"><Link to="/checkout">Continue to checkout</Link></Button>
                <Button asChild variant="outline"><Link to="/catalog">Continue shopping</Link></Button>
                <Button type="button" variant="outline" onClick={clear}>Clear cart</Button>
              </div>
            </div>
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
