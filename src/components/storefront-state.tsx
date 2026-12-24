import { Link, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { AlertCircle } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { reportAppError } from "@/lib/error-reporting";
import { isChunkLoadError, STALE_DEPLOY_MESSAGE, STALE_DEPLOY_TITLE } from "@/lib/route-error";

export function StorefrontLoading() {
  return (
    <div className="min-h-dvh bg-background font-body text-foreground">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-24 pt-6">
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">Loading products...</p>
        <div aria-hidden="true" className="mt-4 space-y-5">
          <Skeleton className="h-8 w-48 motion-reduce:animate-none" />
          <Skeleton className="h-11 w-full max-w-md motion-reduce:animate-none" />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="space-y-3">
                <Skeleton className="aspect-square w-full motion-reduce:animate-none" />
                <Skeleton className="h-4 w-3/4 motion-reduce:animate-none" />
                <Skeleton className="h-4 w-1/2 motion-reduce:animate-none" />
              </div>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

export function StorefrontError({ error, reset }: { error?: unknown; reset: () => void }) {
  const router = useRouter();
  const staleDeploy = isChunkLoadError(error);
  // Route-level boundaries catch the error before the root boundary, so report it here as well.
  useEffect(() => {
    if (error === undefined) return;
    reportAppError(error instanceof Error ? error : new Error(String(error)), { boundary: "tanstack_storefront_error_component" });
  }, [error]);
  return (
    <div className="min-h-dvh bg-background font-body text-foreground">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl px-4 pb-24 pt-6">
        <h1 className="font-display text-2xl font-medium">{staleDeploy ? STALE_DEPLOY_TITLE : "Products could not load"}</h1>
        <div role="alert">
          <EmptyState icon={AlertCircle} title={staleDeploy ? "Reload to continue" : "Please try again"} text={staleDeploy ? STALE_DEPLOY_MESSAGE : "The product information could not be loaded. Retry or contact support if the problem continues."} action={
            <div className="flex flex-wrap justify-center gap-2">
              {staleDeploy ? (
                <Button type="button" className="min-h-11" onClick={() => window.location.reload()}>Reload page</Button>
              ) : (
                <Button type="button" className="min-h-11" onClick={() => { void router.invalidate(); reset(); }}>Try again</Button>
              )}
              <Button asChild variant="outline" className="min-h-11"><a href="/">Go home</a></Button>
              <Button asChild variant="outline" className="min-h-11"><Link to="/catalog">Browse catalog</Link></Button>
              <Button asChild variant="outline" className="min-h-11"><Link to="/track-order">Track an order</Link></Button>
              <Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button>
            </div>
          } />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
