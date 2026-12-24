import { useId } from "react";

import { SafeImage } from "@/components/safe-image";
import { brandArtFor, brandArtSvg, usesCodedArt } from "@/lib/brand-art";
import type { CatalogProduct } from "@/lib/catalog.functions";
import { productImageSources } from "@/lib/product-images";

type ArtProduct = Pick<CatalogProduct, "slug" | "name" | "brand" | "image_url"> & { category?: { name: string } | null };

/** Square product art: the product's own image, or the coded logo-on-brand-colour tile. */
export function ProductArt({
  product,
  priority = false,
  eager = false,
  sizes = "(max-width: 640px) 46vw, 220px",
  className = "",
}: {
  product: ArtProduct;
  priority?: boolean;
  /**
   * Above-the-fold art that should not be lazy-loaded but is not the LCP candidate (for example the second
   * and third tiles of the first hero slide). Loads eagerly at normal fetch priority.
   */
  eager?: boolean;
  sizes?: string;
  className?: string;
}) {
  // SVG paint servers are referenced by id, and ids are document-wide. The same product can appear twice on
  // one page (homepage hero slides and product rails), so each rendering gets its own suffix. Otherwise the
  // second copy paints with the first copy's gradient, and when that first copy is hidden (print hides the
  // hero art) the tile loses its dark background and its light brand label becomes unreadable on paper.
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const codedArt = () => {
    const art = brandArtFor(product.slug, product.name, product.brand, product.category?.name);
    return (
      <div
        role="img"
        aria-label={product.name}
        className={`aspect-square w-full overflow-hidden [&>svg]:block [&>svg]:h-full [&>svg]:w-full ${className}`}
        dangerouslySetInnerHTML={{ __html: brandArtSvg(art, { id: `${product.slug}-${instanceId}` }) }}
      />
    );
  };
  const sources = productImageSources(product.image_url);
  if (usesCodedArt(product.slug, product.image_url) || !sources.src) {
    return codedArt();
  }
  // A remote product image that fails to load falls back to the coded tile instead of a broken-image icon.
  return (
    <SafeImage
      {...sources}
      src={sources.src}
      sizes={sizes}
      alt={product.name}
      loading={priority || eager ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      width={320}
      height={320}
      className={`aspect-square w-full object-cover ${className}`}
      fallback={codedArt()}
    />
  );
}
