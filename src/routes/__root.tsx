import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import displayFont from "@fontsource/space-grotesk/files/space-grotesk-latin-400-normal.woff2?url";
import { CartProvider } from "../components/cart-provider";
import { useCart } from "../lib/cart";

const LazyCartDrawer = lazy(() => import("../components/cart-drawer").then((m) => ({ default: m.CartDrawer })));

function DeferredCartDrawer() {
  const { drawerOpen } = useCart();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (drawerOpen) setMounted(true);
  }, [drawerOpen]);

  if (!drawerOpen && !mounted) return null;
  return (
    <Suspense fallback={null}>
      <LazyCartDrawer />
    </Suspense>
  );
}
import { BottomNav } from "../components/bottom-nav";
import { ScrollReveals } from "../components/scroll-reveals";
import { WhatsAppFab } from "../components/whatsapp-fab";
import { Wordmark } from "../components/brand/wordmark";
import { BRAND_DESCRIPTION, BRAND_FULL_NAME, BRAND_NAME } from "../lib/brand";
import { SITE_URL } from "../lib/format";
import { reportAppError } from "../lib/error-reporting";
import { routeErrorCopy } from "../lib/route-error";
import { hreflangLinks, organizationLd, websiteLd } from "../lib/seo";

function NotFoundComponent() {

  return (
    <main id="main-content" tabIndex={-1} className="focus:outline-none flex min-h-screen items-center justify-center bg-background px-4 font-body text-foreground">
      <div className="w-full max-w-md break-words text-center">
        <div className="mb-7 flex justify-center"><Wordmark size="lg" /></div>
        <h1 className="mt-3 font-display text-3xl font-medium">This page is not here</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The link may be out of date or mistyped. The catalog shows what you can order now.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            to="/catalog"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-primary px-4 py-2 font-display text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Browse catalog
          </Link>
          <Link
            to="/track-order"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-background px-4 py-2 font-display text-sm font-medium transition-colors hover:bg-accent"
          >
            Track an order
          </Link>
          <Link
            to="/support"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-background px-4 py-2 font-display text-sm font-medium transition-colors hover:bg-accent"
          >
            Contact support
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-background px-4 py-2 font-display text-sm font-medium transition-colors hover:bg-accent"
          >
            Go to home page
          </Link>
        </div>
      </div>
    </main>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  // Customer-safe copy only: stale-deploy chunk failures get a reload hint, everything else a generic message.
  const copy = routeErrorCopy(error);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    reportAppError(error instanceof Error ? error : new Error(String(error)), { boundary: "tanstack_root_error_component" });
  }, [error]);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <main id="main-content" tabIndex={-1} className="focus:outline-none flex min-h-screen items-center justify-center bg-background px-4">
      <div role="alert" className="w-full max-w-md break-words text-center">
        <div className="mb-7 flex justify-center"><Wordmark size="lg" /></div>
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-medium tracking-tight text-foreground focus:outline-none">
          {copy.title}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {copy.message}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {copy.kind === "stale-deploy" ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-primary px-4 py-2 font-display text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Reload page
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                router.invalidate();
                reset();
              }}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-primary px-4 py-2 font-display text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Try again
            </button>
          )}
          {copy.kind !== "stale-deploy" && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-display text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              Reload page
            </button>
          )}
          <a
            href="/"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-display text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
          <a
            href="/catalog"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-display text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Browse catalog
          </a>
          <a
            href="/track-order"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-display text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Track an order
          </a>
          <a
            href="/support"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-display text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Contact support
          </a>
        </div>
      </div>
    </main>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: ({ matches }) => {
    const pageMeta = matches.flatMap((match) => match.meta ?? []);
    const titleMeta = [...pageMeta].reverse().find((meta) => meta && "title" in meta);
    const descriptionMeta = [...pageMeta].reverse().find((meta) => meta && "name" in meta && meta.name === "description");
    // Root-level 404s keep status "success" and flag the root match with _notFound instead.
    const isNotFound = matches.some((m) => m.status === "notFound" || (m as { _notFound?: boolean })._notFound === true);
    const notFoundDescription = "This MTDGC page could not be found. Browse the catalog or contact support.";
    const title = isNotFound
      ? "Page not found | MTDGC"
      : titleMeta && "title" in titleMeta ? String(titleMeta.title) : `${BRAND_NAME} | ${BRAND_FULL_NAME}`;
    const description = isNotFound
      ? notFoundDescription
      : descriptionMeta && "content" in descriptionMeta ? String(descriptionMeta.content) : BRAND_DESCRIPTION;
    const canonical = [...matches].reverse().flatMap((match) => match.links ?? []).find((link) => link?.rel === "canonical");
    const canonicalHref = canonical && "href" in canonical && canonical.href ? String(canonical.href) : "";
    const leafOgTitle = [...pageMeta].reverse().find((meta) => meta && "property" in meta && meta.property === "og:title");
    const leafOgDescription = [...pageMeta].reverse().find((meta) => meta && "property" in meta && meta.property === "og:description");
    const shareTitle = !isNotFound && leafOgTitle && "content" in leafOgTitle ? String(leafOgTitle.content) : title;
    const shareDescription = !isNotFound && leafOgDescription && "content" in leafOgDescription ? String(leafOgDescription.content) : description;
    // Root head runs before leaf heads, so leaf meta is not visible here. Read the product loader instead:
    // a product with its own image replaces og:image, and the brand card's PNG type and 1200x630 size must not stay.
    const leafHasOwnShareImage = matches.some((match) => {
      if (String(match.routeId) !== "/products/$slug") return false;
      const data = match.loaderData as { product?: { image_url?: string | null } | null } | undefined;
      return Boolean(data?.product?.image_url);
    });
    const hasOgImage =
      leafHasOwnShareImage || pageMeta.some((meta) => meta && "property" in meta && meta.property === "og:image");
    const hasTwitterImage = pageMeta.some((meta) => meta && "name" in meta && meta.name === "twitter:image");
    return {
    meta: [
      { charSet: "utf-8" },
      ...(isNotFound
        ? [
            { title: "Page not found | MTDGC" },
            { name: "robots", content: "noindex, nofollow" },
            { name: "description", content: notFoundDescription },
          ]
        : []),
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#070b09" },
      { name: "apple-mobile-web-app-title", content: BRAND_NAME },
      { name: "author", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
      { name: "application-name", content: BRAND_NAME },
      { property: "og:site_name", content: BRAND_NAME },
      { property: "og:type", content: "website" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      ...(!hasOgImage ? [
        { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
        { property: "og:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
      ] : []),
      ...(canonical?.href ? [{ property: "og:url", content: canonical.href }] : []),
      { name: "twitter:title", content: shareTitle },
      { name: "twitter:description", content: shareDescription },
      { name: "twitter:card", content: "summary_large_image" },
      ...(!hasTwitterImage ? [
        { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
        { name: "twitter:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
      ] : []),
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preload", href: "/fonts/jetbrains-mono-latin-400-normal.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "preload", href: displayFont, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      // Keep the approved 5x5 emerald M consistent across search, browsers and app icons.
      { rel: "icon", href: "/icon-512.png", type: "image/png", sizes: "512x512" },
      { rel: "icon", href: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { rel: "icon", href: "/favicon-48x48.png", type: "image/png", sizes: "48x48" },
      { rel: "icon", href: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon", sizes: "64x64" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/site.webmanifest" },
      ...(canonicalHref ? hreflangLinks(canonicalHref) : []),
    ],
    scripts: [organizationLd(), websiteLd()],
  }; },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {/* burn-test */}
        <a href="#main-content" className="sr-only print:hidden focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">Skip to main content</a>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <CartProvider>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <DeferredCartDrawer />
        <BottomNav />
        <WhatsAppFab />
        <ScrollReveals />
      </CartProvider>
    </QueryClientProvider>
  );
}
