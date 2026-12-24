import { Link } from "@tanstack/react-router";
import { PackageOpen } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { ProductCard } from "@/components/product-card";
import { Button } from "@/components/ui/button";
import type { CatalogProduct } from "@/lib/catalog.functions";
import { orderableFirst, orderableOnly } from "@/lib/storefront-lists";

/**
 * Orderable products first, in the main grid. Listings that are not open for orders sit in a
 * closed, clearly labelled group underneath, so they are never presented as the shop.
 */
export function OrderableListing({ products, heading, scope }: { products: CatalogProduct[]; heading: string; scope: string }) {
  const orderable = orderableOnly(products);
  const others = orderableFirst(products).slice(orderable.length);
  return (
    <>
      {orderable.length ? (
        <>
          <h2 className="sr-only">{heading}</h2>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {orderable.map((product, index) => (
              <ProductCard key={product.id} product={product} priority={index < 4} />
            ))}
          </div>
        </>
      ) : (
        <EmptyState
          icon={PackageOpen}
          title={`Nothing in ${scope} is open for orders yet`}
          text={others.length ? `${others.length} ${others.length === 1 ? "listing is" : "listings are"} planned here but cannot be ordered yet. Tell us what you are looking for.` : "Tell us what you are looking for."}
          action={<div className="flex flex-wrap justify-center gap-2"><Button asChild><Link to="/catalog">See what you can order now</Link></Button><Button asChild variant="outline"><Link to="/support">Contact support</Link></Button></div>}
        />
      )}
      {others.length > 0 && (
        <details className="mt-8 rounded-lg border border-border bg-card/40 px-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-display text-sm font-medium">
            Not open for orders yet ({others.length})
          </summary>
          <p className="text-xs text-muted-foreground">
            These listings are labelled coming soon or unavailable on their pages and cannot be ordered.
          </p>
          <div className="mb-4 mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {others.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}
