// Removes personal details from Sentry events and breadcrumbs before they leave the browser.
// The error type, stack frames and the non-personal parts of a message are kept so real bugs stay readable.

export const REDACTED = "[redacted]";

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const ORDER_REF = /\b(?:MT[0-9A-F]{32}|MT\d{6}|(?:MTD|MTDGC)-[A-Z0-9-]{4,})\b/gi;
// Long opaque tokens such as order access keys (hex or base64url, 24+ chars).
const LONG_TOKEN = /\b[A-Za-z0-9_-]{24,}\b/g;
// Phone numbers, player IDs and other long digit runs (6+ digits, allowing spaces, dashes and a leading +).
const LONG_DIGITS = /\+?\d(?:[\s-]?\d){5,}/g;
// Uploaded screenshot or document names, which often contain the customer's name.
const UPLOAD_FILE = /[^\s"'<>/\\]+\.(?:jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|pdf)\b/gi;
// "ref ABC123", "transaction: 9XK2", "txn #A1B2" and similar payment references.
const PAYMENT_REF =
  /\b(ref(?:erence)?|transaction(?:\s+(?:id|ref|reference|code))?|txn|utr)(\s*(?:no\.?|number|id|code)?\s*[:#=]?\s*)([A-Za-z0-9-]*\d[A-Za-z0-9-]{3,})/gi;

/** Replace emails, tokens, order references and long digit runs inside free text. */
/**
 * Percent-encoded text ("bob%40example.com", "https%3A%2F%2Fhost%2Forder%2FMT...%3Ftoken%3D...") hides
 * emails, order references and query strings from the patterns below. Decode up to twice before scrubbing;
 * malformed escapes are left as they are.
 */
export function decodePercentEscapes(value: string): string {
  let current = value;
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(current); i += 1) {
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      // Malformed escape: decode only the safe, meaningful escapes.
      current = current
        .replace(/%40/gi, "@")
        .replace(/%3f/gi, "?")
        .replace(/%23/gi, "#")
        .replace(/%3d/gi, "=")
        .replace(/%26/gi, "&");
      break;
    }
  }
  return current;
}

export function scrubText(value: string): string {
  return decodePercentEscapes(value)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(UPLOAD_FILE, "[file]")
    .replace(PAYMENT_REF, (_match, word: string, gap: string) => `${word}${gap}[ref]`)
    .replace(JWT, REDACTED)
    .replace(EMAIL, "[email]")
    .replace(ORDER_REF, "[order]")
    .replace(LONG_TOKEN, (match) => (/\d/.test(match) && /[A-Za-z]/.test(match) ? REDACTED : match))
    .replace(LONG_DIGITS, "[number]");
}

/** Keep the path shape only: no query string or hash, and no order reference in /order/... paths. */
export function scrubUrl(value: string): string {
  let url: URL | null = null;
  const decoded = decodePercentEscapes(value);
  try {
    url = new URL(decoded, "https://mtdgc.invalid");
  } catch {
    return scrubText(decoded.split(/[?#]/)[0] ?? "");
  }
  value = decoded;
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(value);
  let path = url.pathname.replace(/^\/order\/[^/]+/i, "/order/[id]");
  path = scrubText(path);
  const tail = url.search || url.hash ? "?[filtered]" : "";
  return absolute ? `${url.origin}${path}${tail}` : `${path}${tail}`;
}

const SENSITIVE_KEY =
  /name|email|e-mail|phone|mobile|contact|player|nickname|user_?id|zone|server|token|bearer|authori[sz]ation|cookie|password|otp|pin|secret|transaction|\bref\b|reference|file|fields|note|order_?number|ordernumber|access|body|data|payload|form|cart|lines|address|ip/i;
const URL_KEY = /^(url|from|to|route|pathname|path|href|referer|referrer|http\.url|http\.target)$/i;
/**
 * Query-string and fragment fields (Sentry span attributes "url.query", "url.fragment", breadcrumb or
 * request "query_string"). They hold auth codes, access tokens and contact details, and the SDK attaches
 * URL fragments even when query collection is off (OAuth callbacks carry tokens in the hash).
 */
const QUERY_OR_FRAGMENT_KEY =
  /^(?:(?:url|http|http\.request|http\.response)\.)?(?:query|query_string|fragment|hash)$|^(?:search|request\.query_string)$/i;
const SAFE_KEYS = new Set([
  "source",
  "type",
  "status",
  "status_code",
  "method",
  "level",
  "category",
  "message",
  "logger",
  "mechanism",
  "handled",
  "filename",
  "function",
  "lineno",
  "colno",
  "in_app",
  "module",
  "abs_path",
  "browser",
  "os",
  "device",
  "runtime",
  "trace",
  "span_id",
  "trace_id",
  "op",
  "description",
]);

const TECH_CONTEXTS = new Set(["browser", "os", "device", "runtime", "culture", "react"]);
const TECH_FIELDS = new Set([
  "name",
  "version",
  "family",
  "model",
  "brand",
  "arch",
  "kernel_version",
  "build",
  "timezone",
  "locale",
]);

function scrubValue(value: unknown, key: string, depth: number, parent = ""): unknown {
  if (value == null) return value;
  if (TECH_CONTEXTS.has(parent) && TECH_FIELDS.has(key) && typeof value === "string")
    return scrubText(value);
  if (SAFE_KEYS.has(key)) {
    if (typeof value === "string") {
      if (key === "trace_id" || key === "span_id") return value;
      if (key === "filename" || key === "abs_path") return scrubUrl(value);
      return scrubUrlsInText(value);
    }
    return depth < 6 && typeof value === "object" ? scrubObject(value, depth + 1, key) : value;
  }
  if (URL_KEY.test(key) && typeof value === "string") return scrubUrl(value);
  if (QUERY_OR_FRAGMENT_KEY.test(key)) return REDACTED;
  if (key && SENSITIVE_KEY.test(key)) return REDACTED;
  if (typeof value === "string") return scrubUrlsInText(value);
  if (typeof value === "object") return depth < 6 ? scrubObject(value, depth + 1) : REDACTED;
  return value;
}

function scrubObject<T>(value: T, depth = 0, parent = ""): T {
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, "", depth)) as T;
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>))
    out[key] = scrubValue(inner, key, depth, parent);
  return out as T;
}

/** Scrub URLs that appear inside text (for example "GET https://host/order/MT...?contact=..."), then the text itself. */
function scrubUrlsInText(value: string): string {
  // Decode first so percent-encoded URLs and query strings are recognised and stripped too.
  const withUrls = decodePercentEscapes(value).replace(
    /(?:https?:\/\/[^\s"'<>]+|\/order\/[^\s"'<>]+|\/[^\s"'<>?#]*\?[^\s"'<>]+)/gi,
    (match) => scrubUrl(match),
  );
  return scrubText(withUrls);
}

type Frame = { filename?: string; abs_path?: string; vars?: unknown; [key: string]: unknown };
type ExceptionValue = {
  type?: string;
  value?: string;
  stacktrace?: { frames?: Frame[] };
  [key: string]: unknown;
};
type Crumb = {
  message?: string;
  data?: Record<string, unknown> | undefined;
  [key: string]: unknown;
};
type ScrubbableEvent = {
  message?: string;
  transaction?: string;
  request?: {
    url?: string;
    query_string?: unknown;
    cookies?: unknown;
    data?: unknown;
    headers?: Record<string, string>;
    [key: string]: unknown;
  };
  exception?: { values?: ExceptionValue[] };
  breadcrumbs?: Crumb[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  user?: unknown;
  spans?: Array<{ description?: string; data?: Record<string, unknown>; [key: string]: unknown }>;
  logentry?: { message?: string; params?: unknown[]; [key: string]: unknown };
  fingerprint?: unknown[];
  threads?: { values?: Array<{ stacktrace?: { frames?: Frame[] }; [key: string]: unknown }>; [key: string]: unknown };
  [key: string]: unknown;
};

function scrubFrames(frames: Frame[]): Frame[] {
  return frames.map(({ vars: _vars, ...frame }) => ({
    ...frame,
    ...(typeof frame.filename === "string" ? { filename: scrubUrl(frame.filename) } : {}),
    ...(typeof frame.abs_path === "string" ? { abs_path: scrubUrl(frame.abs_path) } : {}),
  }));
}

export function scrubBreadcrumb<T extends object>(input: T): T {
  const out: Crumb = { ...(input as Crumb) };
  if (typeof out.message === "string") out.message = scrubUrlsInText(out.message);
  if (out.data) out.data = scrubObject(out.data);
  return out as T;
}

/** Scrub an error or transaction event in place-safe fashion (returns a new object). */
export function scrubEvent<T extends object>(event: T): T {
  const out: ScrubbableEvent = { ...(event as ScrubbableEvent) };
  if (typeof out.message === "string") out.message = scrubUrlsInText(out.message);
  if (typeof out.transaction === "string") out.transaction = scrubUrl(out.transaction);
  if (out.request) {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(out.request.headers ?? {})) {
      const lower = name.toLowerCase();
      if (lower === "user-agent") headers[name] = value;
      else if (lower === "referer" || lower === "referrer") headers[name] = scrubUrl(value);
    }
    out.request = { ...(out.request.url ? { url: scrubUrl(out.request.url) } : {}), headers };
  }
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => ({
        ...value,
        ...(typeof value.value === "string" ? { value: scrubUrlsInText(value.value) } : {}),
        ...(value.stacktrace?.frames
          ? {
              stacktrace: {
                ...value.stacktrace,
                frames: scrubFrames(value.stacktrace.frames),
              },
            }
          : {}),
      })),
    };
  }
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map((crumb) => scrubBreadcrumb(crumb));
  if (out.extra) out.extra = scrubObject(out.extra);
  if (out.contexts) out.contexts = scrubObject(out.contexts);
  if (out.tags) out.tags = scrubObject(out.tags);
  if (out.spans)
    out.spans = out.spans.map((span) => ({
      ...span,
      ...(typeof span.description === "string"
        ? { description: scrubUrlsInText(span.description) }
        : {}),
      ...(span.data ? { data: scrubObject(span.data) } : {}),
    }));
  if (out.logentry && typeof out.logentry === "object") {
    const entry = { ...out.logentry };
    if (typeof entry.message === "string") entry.message = scrubUrlsInText(entry.message);
    if (Array.isArray(entry.params))
      entry.params = entry.params.map((param) => (typeof param === "string" ? scrubUrlsInText(param) : param));
    out.logentry = entry;
  }
  if (Array.isArray(out.fingerprint))
    out.fingerprint = out.fingerprint.map((part) => (typeof part === "string" ? scrubUrlsInText(part) : part));
  if (out.threads?.values) {
    out.threads = {
      ...out.threads,
      values: out.threads.values.map((thread) => ({
        ...thread,
        ...(thread.stacktrace?.frames
          ? { stacktrace: { ...thread.stacktrace, frames: scrubFrames(thread.stacktrace.frames) } }
          : {}),
      })),
    };
  }
  delete out.user;
  return out as T;
}

type StreamedSpan = {
  name?: string;
  attributes?: Record<string, unknown>;
  links?: Array<{ attributes?: Record<string, unknown>; [key: string]: unknown }>;
  [key: string]: unknown;
};

/**
 * Scrub one streamed span (Sentry v11 default traceLifecycle "stream"). The SDK ignores
 * beforeSendTransaction in that mode, so performance spans are scrubbed here through beforeSendSpan:
 * the span name and its attributes lose query strings, order references and personal details.
 */
export function scrubStreamedSpan<T extends object>(span: T): T {
  const out: StreamedSpan = { ...(span as StreamedSpan) };
  if (typeof out.name === "string") out.name = scrubUrlsInText(out.name);
  if (out.attributes) out.attributes = scrubObject(out.attributes);
  if (Array.isArray(out.links))
    out.links = out.links.map((link) => ({
      ...link,
      ...(link.attributes ? { attributes: scrubObject(link.attributes) } : {}),
    }));
  return out as T;
}
