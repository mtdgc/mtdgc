import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import { Button } from "@/components/ui/button";

/**
 * Inline safe notice for a page whose static sections still render while its catalog section could not load
 * (for example the home page during a database outage). Fixed copy only, never the underlying error.
 */
export function CatalogUnavailableSection({ onRecovered, className }: { onRecovered?: () => Promise<unknown> | unknown; className?: string }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [status, setStatus] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const retry = async () => {
    setRetrying(true);
    setStatus("Retrying...");
    try {
      await router.invalidate();
      await onRecovered?.();
    } catch {
      // The notice stays in place and reports the failure below.
    }
    if (!mounted.current) return;
    setRetrying(false);
    setStatus("Still unavailable. Please try again in a few minutes.");
    window.setTimeout(() => {
      if (mounted.current) headingRef.current?.focus();
    }, 0);
  };

  return (
    <section aria-labelledby="catalog-unavailable-heading" className={className ?? "mx-auto max-w-6xl px-4 pt-5 md:pt-8"}>
      <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm" data-storefront-unavailable>
        <h2 id="catalog-unavailable-heading" ref={headingRef} tabIndex={-1} className="font-display font-medium focus:outline-none">
          Products could not load right now
        </h2>
        <p className="mt-1 text-muted-foreground">Please try again in a few minutes, or contact support if the problem continues.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <FocusSafeRetryButton retrying={retrying} onRetry={() => { void retry(); }} statusId="home-catalog-retry-status" />
          <Button asChild variant="outline" className="min-h-11"><Link to="/catalog">Open the catalog</Link></Button>
          <Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button>
        </div>
        <RetryStatus id="home-catalog-retry-status" message={status} />
      </div>
    </section>
  );
}
