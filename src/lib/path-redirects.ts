// Permanent (301) redirects for URL variants that would otherwise cost an extra hop or a temporary redirect.
//
// 1. Legacy aliases (/terms, /privacy, /refund, /refund-policy, /delivery, /track) redirect straight to their
//    canonical page, in any letter case and with or without trailing slashes, keeping the query string.
//    Before this, /terms/ took two hops (/terms/ -> /terms -> /policies/terms) and the alias redirect
//    dropped ?utm_* parameters.
// 2. Other trailing-slash URLs, e.g. /policies/refunds/, redirect to the same path without the slash.
//    The router would otherwise answer with a temporary 307. The query string is kept; the Location is a
//    same-origin path; leading slashes are collapsed so //host/ cannot become an open redirect.
// 3. Bare /order has no page of its own (only /order/$orderNumber exists), so /order, /order/ and /ORDER/
//    redirect straight to /track-order, keeping the query string. /order/<orderNumber> is left untouched.

export const LEGACY_ALIAS_REDIRECTS: Readonly<Record<string, string>> = {
  "/privacy": "/policies/privacy",
  "/terms": "/policies/terms",
  "/refund": "/policies/refunds",
  "/refund-policy": "/policies/refunds",
  "/delivery": "/policies/delivery",
  "/track": "/track-order",
};

/** Paths that exist only as a parent prefix of a dynamic route, mapped to the page that serves that purpose. */
export const BARE_PREFIX_REDIRECTS: Readonly<Record<string, string>> = {
  "/order": "/track-order",
};

const PERMANENT_REDIRECT_CACHE = "public, max-age=3600";

function permanentRedirect(location: string): Response {
  return new Response(null, {
    status: 301,
    headers: { location, "cache-control": PERMANENT_REDIRECT_CACHE },
  });
}

export function pathRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const pathname = url.pathname;
  const stripped = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const key = stripped.toLowerCase();
  const alias = LEGACY_ALIAS_REDIRECTS[key] ?? BARE_PREFIX_REDIRECTS[key];
  if (alias) return permanentRedirect(alias + url.search);
  if (pathname.length <= 1 || !pathname.endsWith("/")) return null;
  const path = stripped.replace(/^\/+/, "/") || "/";
  return permanentRedirect(path + url.search);
}
