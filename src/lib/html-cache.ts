// Short CDN cache for anonymous public HTML only.
//
// Page HTML here does not depend on the visitor: sign-in lives in browser storage and the cart is
// client-side, so SSR never reads cookies or sessions for these pages. Even so, only an explicit
// allowlist of public paths is cached, for 60 seconds at the edge, and only when the response is a
// plain 200 HTML page without Set-Cookie. Browsers still revalidate every visit.
// Cart, checkout, account, admin, sign-in and order pages are marked private and never CDN-cached.

const PUBLIC_EXACT = new Set([
  "/",
  "/catalog",
  "/products",
  "/categories",
  "/guides",
  "/faq",
  "/about",
  "/how-it-works",
  "/support",
  "/delivery",
  "/deals",
  "/privacy",
  "/terms",
  "/refund",
  "/policies",
]);

const PUBLIC_PREFIXES = ["/products/", "/categories/", "/guides/", "/policies/"];

const PRIVATE_PREFIXES = [
  "/checkout",
  "/cart",
  "/account",
  "/admin",
  "/auth",
  "/order",
  "/orders",
  "/track",
  "/track-order",
  "/wishlist",
];

export const PUBLIC_HTML_BROWSER_CACHE = "public, max-age=0, must-revalidate";
/** Vercel's CDN reads this header and strips it before the browser sees it. */
export const PUBLIC_HTML_CDN_CACHE = "max-age=60, stale-while-revalidate=60";
export const PRIVATE_HTML_CACHE = "private, no-cache";
/**
 * Private and transactional pages (cart, checkout, sign-in, account, orders, admin, order pages) must
 * never be stored by the browser or any shared cache. /track-order and /track keep the older private, no-cache.
 */
export const PRIVATE_NO_STORE_CACHE = "private, no-store";

const NO_STORE_PREFIXES = ["/checkout", "/cart", "/account", "/admin", "/auth", "/order", "/orders", "/wishlist"];

/**
 * Path used to classify a request. The router matches routes case-insensitively and ignores trailing
 * spaces, so /Cart, /ADMIN and /cart%20 serve the same private page as /cart. Percent-encoding is decoded
 * when valid, trailing whitespace removed and the path lowercased before the private/public checks, so
 * those variants get the same private, no-store and noindex headers.
 */
export function normalizeRoutePathForHeaders(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Malformed percent-encoding: classify the raw path.
  }
  return path.replace(/\s+$/u, "").toLowerCase();
}

export function isPrivateNoStorePath(pathname: string): boolean {
  return NO_STORE_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

export function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export function isPublicHtmlPath(pathname: string): boolean {
  if (isPrivatePath(pathname)) return false;
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix) && pathname.length > prefix.length);
}

export type HtmlCacheDecision =
  | { kind: "public"; cacheControl: string; cdnCacheControl: string }
  | { kind: "private"; cacheControl: string }
  | { kind: "unchanged" };

export function decideHtmlCache(request: Request, response: Response): HtmlCacheDecision {
  const pathname = normalizeRoutePathForHeaders(new URL(request.url).pathname);
  const isHtml = (response.headers.get("content-type") ?? "").includes("text/html");
  if (!isHtml) return { kind: "unchanged" };
  if (isPrivatePath(pathname)) {
    if (!isPrivateNoStorePath(pathname)) return { kind: "private", cacheControl: PRIVATE_HTML_CACHE };
    // Keep a response that is already no-store (for example an outage or error document).
    const existing = (response.headers.get("cache-control") ?? "").toLowerCase();
    if (existing.includes("no-store")) return { kind: "unchanged" };
    return { kind: "private", cacheControl: PRIVATE_NO_STORE_CACHE };
  }

  if (request.method !== "GET" && request.method !== "HEAD") return { kind: "unchanged" };
  if (request.headers.has("authorization")) return { kind: "unchanged" };
  if (response.status !== 200) return { kind: "unchanged" };
  if (response.headers.has("set-cookie")) return { kind: "unchanged" };
  const existing = (response.headers.get("cache-control") ?? "").toLowerCase();
  if (/private|no-store|no-cache/.test(existing)) return { kind: "unchanged" };
  if (!isPublicHtmlPath(pathname)) return { kind: "unchanged" };

  return { kind: "public", cacheControl: PUBLIC_HTML_BROWSER_CACHE, cdnCacheControl: PUBLIC_HTML_CDN_CACHE };
}

export function applyHtmlCache(request: Request, response: Response): Response {
  const decision = decideHtmlCache(request, response);
  if (decision.kind === "unchanged") return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", decision.cacheControl);
  if (decision.kind === "public") headers.set("vercel-cdn-cache-control", decision.cdnCacheControl);
  else headers.delete("vercel-cdn-cache-control");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
