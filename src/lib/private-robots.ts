import { normalizeRoutePathForHeaders } from "./html-cache";

// Private and transactional routes that must stay out of search results.
//
// /account, /orders, /wishlist and /admin sit under the client-only _authenticated layout (ssr: false),
// so the server response is the root shell: it carries the brand title and description and no robots
// meta. A crawler that does not run JavaScript would never see the route's "noindex, nofollow" meta.
// /cart, /checkout, /auth and /order/* are server-rendered with a robots meta, and get the same header
// so every private or transactional response carries the rule at the HTTP level too.
// /track-order is a public, indexable page and is deliberately not listed.

const CLIENT_ONLY_PRIVATE_PREFIXES = ["/account", "/orders", "/wishlist", "/admin"];

const PRIVATE_NOINDEX_PREFIXES = [...CLIENT_ONLY_PRIVATE_PREFIXES, "/cart", "/checkout", "/auth", "/order"];

export const PRIVATE_ROBOTS_HEADER = "noindex, nofollow";

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function isClientOnlyPrivatePath(pathname: string): boolean {
  return CLIENT_ONLY_PRIVATE_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export function isPrivateNoindexPath(pathname: string): boolean {
  return PRIVATE_NOINDEX_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

/**
 * 404 pages and the fallback server error page carry noindex at the HTTP level too. 404 HTML already has the
 * robots meta, but the static error page (500) has none, and a header covers non-HTML crawlers consistently.
 */
export function isNoindexErrorStatus(status: number): boolean {
  return status === 404 || status >= 500;
}

export function applyPrivateRobotsHeader(request: Request, response: Response): Response {
  // Case variants and trailing spaces (/Cart, /ADMIN, /cart%20) render the same private route.
  const pathname = normalizeRoutePathForHeaders(new URL(request.url).pathname);
  if (!isPrivateNoindexPath(pathname) && !isNoindexErrorStatus(response.status)) return response;
  const isHtml = (response.headers.get("content-type") ?? "").includes("text/html");
  if (!isHtml || response.headers.has("x-robots-tag")) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", PRIVATE_ROBOTS_HEADER);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
