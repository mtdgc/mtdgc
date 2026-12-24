import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { applyHtmlCache } from "./lib/html-cache";
import { applyOutageStatus } from "./lib/outage-seo";
import { pathRedirect } from "./lib/path-redirects";
import { applyPrivateRobotsHeader } from "./lib/private-robots";

/**
 * Error responses (404 pages, 5xx error pages, missing /assets/* files that fall through to the SSR 404)
 * must never be stored by browsers or shared caches. On Vercel a missing /assets/* path otherwise inherits
 * the immutable one-year header Nitro sets for /assets/(.*), so a transient miss could be cached for a year.
 */
function applyErrorNoStore(response: Response): Response {
  if (response.status !== 404 && response.status < 500) return response;
  const existing = (response.headers.get("cache-control") ?? "").toLowerCase();
  if (existing.includes("no-store") && !response.headers.has("vercel-cdn-cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.delete("vercel-cdn-cache-control");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"}: try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const redirect = pathRedirect(request);
    if (redirect) return redirect;
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return applyErrorNoStore(
        applyPrivateRobotsHeader(
          request,
          applyHtmlCache(request, applyOutageStatus(await normalizeCatastrophicSsrResponse(response))),
        ),
      );
    } catch (error) {
      console.error(error);
      return applyErrorNoStore(
        applyPrivateRobotsHeader(
          request,
          new Response(renderErrorPage(), {
            status: 500,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        ),
      );
    }
  },
};
