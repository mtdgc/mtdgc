import { Link } from "@tanstack/react-router";

import { ProductArt } from "@/components/product-art";
import type { CatalogProduct } from "@/lib/catalog.functions";
import { formatAudGuide, formatMoney } from "@/lib/format";
import { availabilityLabel, isPurchasable, lowestPurchasableVariant } from "@/lib/product-availability";
import { lowestPrice, productMeta } from "@/lib/product-card";
import { bestDeal } from "@/lib/pricing";
import { PRICE_COMING_SOON, pricesHidden } from "@/lib/price-visibility";
import { isGiftCardCategory } from "@/lib/gift-card-pricing";

const HIDDEN_BADGES = new Set(["sample", "coming soon"]);

/**
 * Product tile: square art, name, one meta line and the starting price.
 * The whole tile is the link. Items that cannot be ordered show their status instead of a price.
 */
export function ProductTile({ product, priority = false, className = "" }: { product: CatalogProduct; priority?: boolean; className?: string }) {
  const price = lowestPrice(product);
  const orderable = isPurchasable(product);
  const lowestVariant = orderable ? lowestPurchasableVariant(product) : null;
  const candidateDeal = orderable ? bestDeal(product) : null;
  const deal = candidateDeal?.variant.sku === lowestVariant?.sku ? candidateDeal : null;
  // Price in the item's own currency: an AUD-priced item shows A$, never Rs or a converted A$ amount.
  const currency = (deal ? deal.variant.currency : lowestVariant?.currency) ?? product.currency;
  const displayMinor = deal ? deal.variant.price_minor : price;
  const audGuide = currency === "AUD" || displayMinor === null ? null : formatAudGuide(displayMinor);
  const badge = orderable ? product.badges.find((b) => !HIDDEN_BADGES.has(b.toLowerCase())) : undefined;

  return (
    <article data-scroll-reveal className={`product-tile group relative ${className}`}>
      <Link
        to="/products/$slug"
        params={{ slug: product.slug }}
        className="flex h-full flex-col rounded-2xl border border-border bg-card p-1.5 transition-colors hover:border-primary/50 focus-visible:border-primary"
      >
        <div className="relative aspect-square min-h-24 overflow-hidden rounded-xl bg-secondary">
          <ProductArt product={product} priority={priority} />
          <span aria-hidden="true" className="tile-scan pointer-events-none absolute inset-x-0 top-0 h-px bg-primary/80" />
          {!orderable && (
            <span className="absolute left-2 top-2 rounded-full bg-background/85 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-warn backdrop-blur">
              {availabilityLabel(product)}
            </span>
          )}
          {deal && (
            <span className="absolute left-2 top-2 rounded-md bg-deal px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
              -{deal.percent}%
            </span>
          )}
          {badge && !deal && (
            <span className="absolute left-2 top-2 rounded-full bg-background/85 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-primary backdrop-blur">
              {badge}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col px-1.5 pb-1.5 pt-2.5">
          <h3 className="line-clamp-2 min-h-[2.75em] font-display text-[14px] font-medium leading-snug md:text-[15px]">{product.name}</h3>
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{productMeta(product)}</p>
          {orderable && <p className="mt-0.5 text-xs text-primary">Available now</p>}
          <p className="mt-auto pt-2 font-mono text-[13px] md:text-sm">
            {orderable && price !== null ? (
              <>
                <span className="text-muted-foreground">{isGiftCardCategory(product.category?.slug) ? "MTDGC price from " : "From "}</span>
                <span className="font-bold text-price">{formatMoney(deal ? deal.variant.price_minor : price, currency)}</span>
                {deal && <span className="ml-1.5 text-xs text-muted-foreground line-through">{formatMoney(deal.was, currency)}</span>}
              </>
            ) : (
              <span className="text-muted-foreground">{pricesHidden(product) ? PRICE_COMING_SOON : availabilityLabel(product)}</span>
            )}
          </p>
          <p className="min-h-4 font-mono text-xs leading-4 text-muted-foreground">
            {orderable && price !== null && audGuide ? audGuide : "\u00a0"}
          </p>
        </div>
      </Link>
    </article>
  );
}

/** Kept for existing imports. */
export const ProductCard = ProductTile;

/** Compact row for lists: 48px art, name, meta and price. */
export function ProductRow({ product }: { product: CatalogProduct }) {
  const price = lowestPrice(product);
  const orderable = isPurchasable(product);
  const currency = (orderable ? lowestPurchasableVariant(product)?.currency : null) ?? product.currency;
  return (
    <Link
      to="/products/$slug"
      params={{ slug: product.slug }}
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-2 pr-3 transition-colors hover:border-primary/50"
    >
      <div className="size-12 shrink-0 overflow-hidden rounded-lg">
        <ProductArt product={product} sizes="48px" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-display text-[13px] font-medium">{product.name}</p>
        <p className="truncate text-[11px] text-muted-foreground">{productMeta(product)}</p>
        <p className="text-[11px] text-muted-foreground">{availabilityLabel(product)}</p>
      </div>
      <span className="shrink-0 font-mono text-xs">
        {orderable && price !== null ? <span className="font-bold text-price">{formatMoney(price, currency)}</span> : <span className="text-warn">{pricesHidden(product) ? PRICE_COMING_SOON : availabilityLabel(product)}</span>}
      </span>
    </Link>
  );
}

/** Responsive grid for tiles: 2 columns on phones, up to 5 on desktop. */
export const TILE_GRID = "grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5";
