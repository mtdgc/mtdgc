/**
 * Detects the JSON body h3 returns when it swallows an unhandled SSR error:
 * {"unhandled":true,"message":"HTTPError"}.
 *
 * The body is untrusted response text, so malformed JSON, JSON "null", arrays and primitives
 * all return false instead of throwing (reading a property of null would crash the 500 handler).
 */
export function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload: unknown = JSON.parse(body);
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
    const record = payload as { unhandled?: unknown; message?: unknown };
    return record.unhandled === true && record.message === "HTTPError";
  } catch {
    return false;
  }
}
