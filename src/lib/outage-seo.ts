/**
 * Outage SEO protection for storefront pages whose catalog data could not be loaded (database outage or
 * missing database configuration).
 *
 * A route that renders the friendly unavailable page returns these response headers from its headers()
 * function. The marker header tells src/server.ts to answer with HTTP 503 and Retry-After instead of 200,
 * and it is removed before the response leaves the server. Cache-Control no-store keeps browsers and the
 * CDN from storing the outage page.
 */

export const OUTAGE_MARKER_HEADER = "x-mtdgc-outage";
export const OUTAGE_RETRY_AFTER_SECONDS = 60;
export const OUTAGE_ROBOTS_CONTENT = "noindex, nofollow";

/** Response headers for a route whose loader data is the unavailable state, or undefined when healthy. */
export function outageHeaders(unavailable: boolean): Record<string, string> | undefined {
  if (!unavailable) return undefined;
  return {
    [OUTAGE_MARKER_HEADER]: "1",
    "cache-control": "no-store",
    "retry-after": String(OUTAGE_RETRY_AFTER_SECONDS),
  };
}

/** Robots meta for an unavailable page, spread into the route head() meta list. */
export function outageRobotsMeta(unavailable: boolean): { name: "robots"; content: typeof OUTAGE_ROBOTS_CONTENT }[] {
  return unavailable ? [{ name: "robots", content: OUTAGE_ROBOTS_CONTENT }] : [];
}

/**
 * Turns a marked outage response into HTTP 503 Service Unavailable with Retry-After and no-store.
 * Responses without the marker are returned unchanged. The marker header never reaches the client.
 */
export function applyOutageStatus(response: Response): Response {
  if (!response.headers.has(OUTAGE_MARKER_HEADER)) return response;
  const headers = new Headers(response.headers);
  headers.delete(OUTAGE_MARKER_HEADER);
  headers.set("cache-control", "no-store");
  headers.delete("vercel-cdn-cache-control");
  if (!headers.has("retry-after")) headers.set("retry-after", String(OUTAGE_RETRY_AFTER_SECONDS));
  const body = response.status === 204 || response.status === 304 ? null : response.body;
  return new Response(body, { status: 503, statusText: "Service Unavailable", headers });
}
