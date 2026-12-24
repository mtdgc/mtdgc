/**
 * Classification and customer-safe copy for the root error boundary.
 *
 * After a new deploy, an open tab can try to load route or component chunks that no longer exist.
 * Browsers report that as a chunk load failure. Those visitors only need to reload, so the
 * boundary shows a specific message. Raw error messages and stacks are never shown to visitors.
 */

export const STALE_DEPLOY_TITLE = "The site was just updated";
export const STALE_DEPLOY_MESSAGE = "The site was just updated. Reload to load the latest version.";
export const GENERIC_ERROR_TITLE = "This page didn't load";
export const GENERIC_ERROR_MESSAGE = "Something went wrong on our end. You can reload the page or head back home.";

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Loading CSS chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /'text\/html' is not a valid JavaScript MIME type/i,
  /is not a valid JavaScript MIME type/i,
];

function matchesChunkError(text: unknown): boolean {
  return typeof text === "string" && CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

/** True when the error (or a cause up to a few levels deep) is a stale-deploy chunk load failure. */
export function isChunkLoadError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null && !seen.has(current); depth += 1) {
    seen.add(current);
    if (typeof current === "string") return matchesChunkError(current);
    if (typeof current !== "object") return false;
    const record = current as { name?: unknown; message?: unknown; cause?: unknown };
    if (record.name === "ChunkLoadError") return true;
    if (matchesChunkError(record.message) || matchesChunkError(record.name)) return true;
    current = record.cause;
  }
  return false;
}

export type RouteErrorCopy = { kind: "stale-deploy" | "generic"; title: string; message: string };

/** Customer-safe heading and message for an uncaught route or render error. Never includes error text. */
export function routeErrorCopy(error: unknown): RouteErrorCopy {
  if (isChunkLoadError(error)) {
    return { kind: "stale-deploy", title: STALE_DEPLOY_TITLE, message: STALE_DEPLOY_MESSAGE };
  }
  return { kind: "generic", title: GENERIC_ERROR_TITLE, message: GENERIC_ERROR_MESSAGE };
}
