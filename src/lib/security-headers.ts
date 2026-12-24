// Baseline isolation headers for every response the SSR entry returns (pages, redirects, error pages).
//
// Vercel adds the same two headers to every path, static files included, through the global /(.*) rule in
// vercel.json. The local Node server does not read vercel.json, so setting them here keeps SSR responses
// consistent between the built Node server and production.
//
// Cross-Origin-Opener-Policy: same-origin-allow-popups isolates this site from cross-origin windows that
// open it, while still letting a sign-in popup (for example an OAuth provider window) keep its opener and
// report back. Plain "same-origin" would sever that link and can break popup sign-in.
// X-Permitted-Cross-Domain-Policies: none stops legacy cross-domain policy files from granting access.

export const CROSS_ORIGIN_OPENER_POLICY = "same-origin-allow-popups";
export const PERMITTED_CROSS_DOMAIN_POLICIES = "none";

export function applySecurityHeaders(response: Response): Response {
  if (
    response.headers.get("cross-origin-opener-policy") === CROSS_ORIGIN_OPENER_POLICY &&
    response.headers.get("x-permitted-cross-domain-policies") === PERMITTED_CROSS_DOMAIN_POLICIES
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("cross-origin-opener-policy", CROSS_ORIGIN_OPENER_POLICY);
  headers.set("x-permitted-cross-domain-policies", PERMITTED_CROSS_DOMAIN_POLICIES);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
