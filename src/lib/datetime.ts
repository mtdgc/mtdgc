/**
 * Shared, defensive date/time helpers.
 *
 * - Never render "Invalid Date" or "NaN": null, empty and malformed values return null.
 * - Never treat null/undefined/booleans as the Unix epoch (`new Date(null)` is 1970-01-01).
 * - Reject impossible calendar dates that JavaScript silently rolls over ("2026-02-30" -> 2 March).
 * - Compare timestamps chronologically, not lexicographically (mixed "Z" / "+05:45" offsets).
 */

const ISO_LIKE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Milliseconds since epoch for a valid timestamp, otherwise null. */
export function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number")
    return Number.isFinite(value) ? (Number.isNaN(new Date(value).getTime()) ? null : value) : null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = ISO_LIKE.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    if (match[4] !== undefined) {
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = match[6] === undefined ? 0 : Number(match[6]);
      if (hour > 23 || minute > 59 || second > 59) return null;
    }
  } else if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    // Looks like an ISO date but has an unrecognised suffix.
    return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const DATE_OPTIONS: Intl.DateTimeFormatOptions = { dateStyle: "medium" };

/**
 * Day-month-year date and time in the viewer's own timezone (e.g. "25 Dec 2026, 11:00").
 * Returns null for missing or malformed values so callers can hide or replace the text.
 */
export function formatDateTime(value: unknown): string | null {
  const ms = parseTimestampMs(value);
  if (ms === null) return null;
  try {
    return new Date(ms).toLocaleString("en-GB", DATE_TIME_OPTIONS);
  } catch {
    return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
}

/** Day-month-year date in the viewer's own timezone (e.g. "25 Dec 2026"), or null. */
export function formatDate(value: unknown): string | null {
  const ms = parseTimestampMs(value);
  if (ms === null) return null;
  try {
    return new Date(ms).toLocaleDateString("en-GB", DATE_OPTIONS);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** Shown instead of a timestamp that is missing or malformed. */
export const DATE_UNAVAILABLE = "Date unavailable";

/** formatDateTime with a neutral fallback instead of null. */
export function formatDateTimeOrFallback(value: unknown, fallback = DATE_UNAVAILABLE): string {
  return formatDateTime(value) ?? fallback;
}

/** formatDate with a neutral fallback instead of null. */
export function formatDateOrFallback(value: unknown, fallback = DATE_UNAVAILABLE): string {
  return formatDate(value) ?? fallback;
}

/** Chronological ascending comparator; unparseable values sort last. */
export function compareTimestamps(a: unknown, b: unknown): number {
  const ta = parseTimestampMs(a);
  const tb = parseTimestampMs(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return ta - tb;
}

/** The chronologically latest valid timestamp from the list, or null. */
export function latestTimestamp(values: readonly unknown[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const value of values) {
    if (typeof value !== "string") continue;
    const ms = parseTimestampMs(value);
    if (ms !== null && ms > bestMs) {
      best = value;
      bestMs = ms;
    }
  }
  return best;
}

/** The chronologically earliest valid timestamp from the list, or null. */
export function earliestTimestamp(values: readonly unknown[]): string | null {
  let best: string | null = null;
  let bestMs = Infinity;
  for (const value of values) {
    if (typeof value !== "string") continue;
    const ms = parseTimestampMs(value);
    if (ms !== null && ms < bestMs) {
      best = value;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * Copyright year for server-rendered pages. Uses UTC so the server (UTC on Vercel) and browsers in
 * Nepal (UTC+5:45) or Brisbane (UTC+10) render the same year around New Year and never mismatch on hydration.
 */
export function copyrightYear(now: Date = new Date()): number {
  const year = now.getUTCFullYear();
  return Number.isNaN(year) ? new Date().getUTCFullYear() : year;
}
