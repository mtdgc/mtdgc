import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useCallback, useEffect, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SITE_URL } from "@/lib/format";
import { availabilityLabel, isPurchasable } from "@/lib/product-availability";
import { EmptyState } from "@/components/empty-state";
import { SafeImage } from "@/components/safe-image";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";
import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import {
  RETRYING_STATUS,
  WISHLIST_RETRY_FAILED_STATUS,
  customerSafeErrorMessage,
} from "@/lib/customer-safe-errors";
import { withDbTimeout } from "@/lib/db-timeout";
import { withUiTimeout } from "@/lib/ui-timeout";
import { wishlistFocusAfterRemove, wishlistRemovedMessage, type WishlistFocusTarget } from "@/lib/wishlist-focus";
import { isWishlistProductId } from "@/lib/wishlist-toggle";
import { Heart } from "lucide-react";

type Row = { product_id: string; products: { slug: string; name: string; summary: string; image_url: string | null; status: string; tags: string[]; currency: string; product_variants: { sku: string; name: string; status: string; price_minor: number; currency: string }[] } | null };

export const Route = createFileRoute("/_authenticated/wishlist")({
  head: () => ({
    meta: [
      { title: "Your wishlist | MTDGC" },
      { name: "description", content: "Products you have saved on MTDGC." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Your wishlist | MTDGC" },
      { property: "og:description", content: "Products you have saved on MTDGC." },
      { name: "twitter:title", content: "Your wishlist | MTDGC"  },
      { name: "twitter:description", content: "Products you have saved on MTDGC."  },
      { property: "og:url", content: `${SITE_URL}/wishlist` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: canonicalLinks(`${SITE_URL}/wishlist`),
  }),
  component: WishlistPage,
});

function WishlistPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeadingAfterRetry = useRef(false);
  const [removeStatus, setRemoveStatus] = useState("");
  const pendingRemoveFocus = useRef<WishlistFocusTarget | null>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const removeGuard = useRef(createSubmissionGuard());
  // Load sequence: a retry or leaving the page bumps it, so a slow earlier load can never overwrite
  // the newer result (or set state after the page is gone).
  const wishlistRequest = useRef(0);

  const fetchRows = async () => {
    // Bounded so a hung database shows the Retry notice instead of loading forever.
    const { data, error: loadError } = await withDbTimeout((signal) => supabase
      .from("wishlist_items")
      .select("product_id, products(slug, name, summary, image_url, status, tags, currency, product_variants(sku, name, status, price_minor, currency))")
      .order("created_at", { ascending: false })
      .abortSignal(signal));
    if (loadError) throw loadError;
    return (data ?? []) as unknown as Row[];
  };

  const load = useCallback(async () => {
    const request = ++wishlistRequest.current;
    const current = () => request === wishlistRequest.current;
    setError(null);
    setLoadFailed(false);
    setRows(null);
    try {
      const next = await fetchRows();
      if (current()) setRows(next);
    } catch (failure) {
      if (!current()) return;
      setError(customerSafeErrorMessage(failure, "wishlist-load"));
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      wishlistRequest.current += 1;
    };
  }, [load]);

  // Retry keeps the alert and its button mounted, so keyboard focus stays on the button while retrying.
  const retry = async () => {
    if (retrying) return;
    const request = ++wishlistRequest.current;
    const current = () => request === wishlistRequest.current;
    setRetrying(true);
    setRetryStatus(RETRYING_STATUS);
    try {
      const next = await fetchRows();
      if (!current()) return;
      setRows(next);
      setError(null);
      setLoadFailed(false);
      setRetryStatus("");
      focusHeadingAfterRetry.current = true;
    } catch (failure) {
      if (!current()) return;
      setError(customerSafeErrorMessage(failure, "wishlist-load"));
      setLoadFailed(true);
      setRetryStatus(WISHLIST_RETRY_FAILED_STATUS);
    } finally {
      if (current()) setRetrying(false);
    }
  };

  // After a successful retry the alert is gone, so move focus to the page heading instead of <body>.
  useEffect(() => {
    if (!focusHeadingAfterRetry.current || rows === null) return;
    focusHeadingAfterRetry.current = false;
    headingRef.current?.focus();
  }, [rows]);

  // After a successful removal the clicked Remove button is gone, so move focus to the next item's
  // Remove button, the previous one, or the page heading when the list is now empty.
  useEffect(() => {
    const target = pendingRemoveFocus.current;
    if (!target || rows === null) return;
    pendingRemoveFocus.current = null;
    const frame = requestAnimationFrame(() => {
      const button = target.kind === "remove"
        ? document.querySelector<HTMLElement>('[data-wishlist-remove="' + CSS.escape(target.productId) + '"]')
        : null;
      (button ?? headingRef.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [rows]);

  async function remove(productId: string) {
    if (removing || !removeGuard.current.begin()) return;
    setRemoving(productId);
    setError(null);
    const before = rows ?? [];
    const removedName = before.find((row) => row.product_id === productId)?.products?.name ?? null;
    try {
      if (!isWishlistProductId(productId)) throw new Error("invalid-product-id");
      // The wait is bounded so a hung request cannot leave every Remove button disabled.
      // The removal itself is not aborted (writes are never aborted by a timeout); a late result is ignored.
      const { error: removeError } = await withUiTimeout(supabase.from("wishlist_items").delete().eq("product_id", productId));
      if (removeError) throw removeError;
      pendingRemoveFocus.current = wishlistFocusAfterRemove(before.map((row) => row.product_id), productId);
      setRemoveStatus(wishlistRemovedMessage(removedName));
      setRows((current) => current?.filter((row) => row.product_id !== productId) ?? null);
    } catch (failure) {
      setError(customerFailureMessage(failure, customerSafeErrorMessage(failure, "wishlist-remove")));
    } finally {
      removeGuard.current.end();
      setRemoving(null);
    }
  }

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-4xl px-4 pb-28 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Account", to: "/account" }, { label: "Wishlist" }]} />
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-[26px] font-medium focus:outline-none md:text-4xl">Your wishlist</h1>
        <p role="status" aria-live="polite" className={removeStatus ? "mt-3 text-sm text-muted-foreground" : "sr-only"} data-wishlist-remove-status>{removeStatus}</p>
        {error && (
          <div role="alert" className="mt-6 text-sm text-destructive" data-wishlist-error>
            <p>{error}</p>
            {rows === null && loadFailed && (
              <>
                <FocusSafeRetryButton retrying={retrying} onRetry={() => void retry()} statusId="wishlist-retry-status" label="Try again" className="mt-3" />
                <RetryStatus id="wishlist-retry-status" message={retryStatus} />
              </>
            )}
          </div>
        )}
        {rows === null ? (
          !error && <p role="status" className="mt-6 text-sm text-muted-foreground">Loading your saved products.</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={Heart} title="Nothing saved yet" text="Your saved products will appear here." action={<Button asChild className="min-h-11"><Link to="/catalog">Browse the catalog</Link></Button>} />
        ) : (
          <ul className="mt-6 space-y-3">
            {rows.map((row) =>
              row.products ? (
                <li key={row.product_id} className="flex flex-col items-start gap-3 rounded-lg border border-glass-border bg-glass-bg p-3 sm:flex-row sm:items-center">
                  {row.products.image_url ? (
                    <SafeImage src={row.products.image_url} alt="" width={56} height={56} loading="lazy" decoding="async" className="size-14 shrink-0 rounded-md object-cover" fallback={<span aria-hidden="true" className="size-14 shrink-0 rounded-md bg-secondary" />} />
                  ) : (
                    <span aria-hidden="true" className="size-14 rounded-md bg-secondary" />
                  )}
                  <div className="min-w-0 w-full flex-1">
                    <Link to="/products/$slug" params={{ slug: row.products.slug }} className="inline-flex min-h-11 items-center font-display font-medium hover:text-primary">
                      {row.products.name}
                    </Link>
                    <p className="text-sm text-muted-foreground">{row.products.summary}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{availabilityLabel({ ...row.products, variants: row.products.product_variants ?? [] })}</p>
                    <Button asChild variant="outline" className="mt-2 min-h-11"><Link to="/products/$slug" params={{ slug: row.products.slug }}>{isPurchasable({ ...row.products, variants: row.products.product_variants ?? [] }) ? "Choose option and order details" : "View product details"}</Link></Button>
                  </div>
                  <Button variant="ghost" size="sm" data-wishlist-remove={row.product_id} aria-label={row.products ? "Remove " + row.products.name + " from your wishlist" : undefined} aria-disabled={removing !== null || undefined} aria-busy={removing === row.product_id || undefined} className={removing !== null ? "min-h-11 shrink-0 cursor-not-allowed opacity-60" : "min-h-11 shrink-0"} onClick={() => { if (removing !== null) return; void remove(row.product_id); }}>{removing === row.product_id ? "Removing" : "Remove"}</Button>
                </li>
              ) : <li key={row.product_id} className="border-b border-border py-3 text-sm"><p className="text-muted-foreground">This saved product is no longer available.</p><Button variant="ghost" data-wishlist-remove={row.product_id} aria-disabled={removing !== null || undefined} aria-busy={removing === row.product_id || undefined} className={removing !== null ? "mt-2 min-h-11 cursor-not-allowed opacity-60" : "mt-2 min-h-11"} onClick={() => { if (removing !== null) return; void remove(row.product_id); }}>{removing === row.product_id ? "Removing" : "Remove"}</Button></li>,
            )}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
