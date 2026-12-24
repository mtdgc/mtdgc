import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";

/**
 * Safe page shown when catalog, category or product data could not be loaded (database outage or missing
 * configuration). Shows fixed copy only, never the underlying error, and offers a focus-preserving Retry.
 */
export function StorefrontUnavailable({ title = "Products could not load" }: { title?: string }) {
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
    } catch {
      // The unavailable page stays in place and reports the failure below.
    }
    if (!mounted.current) return;
    setRetrying(false);
    setStatus("Still unavailable. Please try again in a few minutes.");
    // On success this page unmounts, so focus only needs restoring when it is still shown.
    window.setTimeout(() => {
      if (mounted.current) headingRef.current?.focus();
    }, 0);
  };

  return (
    <div className="min-h-dvh bg-background font-body text-foreground">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-24 pt-6">
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-medium focus:outline-none md:text-3xl">{title}</h1>
        <div role="alert" className="mt-4 rounded-xl border border-border bg-card p-4 text-sm" data-storefront-unavailable>
          <p className="font-display font-medium">This information is unavailable right now.</p>
          <p className="mt-1 text-muted-foreground">Please try again in a few minutes, or contact support if the problem continues.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <FocusSafeRetryButton retrying={retrying} onRetry={() => { void retry(); }} statusId="storefront-retry-status" />
            <Button asChild variant="outline" className="min-h-11"><Link to="/">Go to home</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button>
          </div>
          <RetryStatus id="storefront-retry-status" message={status} />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
