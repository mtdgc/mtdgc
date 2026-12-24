import { sanitizeAuditSearchTerm } from "@/lib/admin-audit";

/** Shared helpers for admin order search, dispute status filters and audit-log pagination. */

/** Largest audit-log offset the server accepts (listAdminAuditLogs schema). */
export const AUDIT_LOG_MAX_OFFSET = 10000;
/** Longest audit-log search the server accepts (listAdminAuditLogs schema). */
export const AUDIT_LOG_QUERY_MAX = 120;

const INVISIBLE_OR_SPACE = /[\s\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f\u3000\ufeff]+/g;

/**
 * Normalize an admin order-reference search: NFKC folds full-width letters and digits,
 * invisible characters and all whitespace are dropped (references never contain spaces),
 * a leading "#" is ignored, and the result is lower-cased. Whitespace-only input becomes "".
 */
export function normalizeOrderSearchQuery(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFKC").replace(INVISIBLE_OR_SPACE, "").replace(/^#+/, "").toLowerCase();
}

/** Literal, case-insensitive substring match on the order reference. Special characters are never treated as patterns. */
export function matchesOrderReferenceSearch(orderNumber: string, rawQuery: string | null | undefined): boolean {
  const query = normalizeOrderSearchQuery(rawQuery);
  if (!query) return true;
  return normalizeOrderSearchQuery(orderNumber).includes(query);
}

/** Unknown or malformed dispute status filters fall back to "all" instead of hiding every row. */
export function normalizeDisputeStatusFilter<T extends string>(value: unknown, statuses: readonly T[]): T | "all" {
  return typeof value === "string" && (statuses as readonly string[]).includes(value) ? (value as T) : "all";
}

export function filterDisputesByStatus<T extends string, R extends { status: string }>(
  rows: readonly R[],
  filter: unknown,
  statuses: readonly T[],
): R[] {
  const normalized = normalizeDisputeStatusFilter(filter, statuses);
  return normalized === "all" ? [...rows] : rows.filter((row) => row.status === normalized);
}

/** Prepare an audit-log search for the server: trim, collapse whitespace, and cap at the server limit. */
export function prepareAuditLogQuery(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, AUDIT_LOG_QUERY_MAX).trim();
}

/** Keep a "load more" offset a whole number within the range the server accepts. */
export function clampAuditLogOffset(offset: number): number {
  if (!Number.isFinite(offset) || offset <= 0) return 0;
  return Math.min(AUDIT_LOG_MAX_OFFSET, Math.floor(offset));
}

/** True when another audit-log page can be requested without exceeding the server offset limit. */
export function canLoadMoreAuditLogs(loaded: number, total: number): boolean {
  return loaded > 0 && loaded < total && loaded <= AUDIT_LOG_MAX_OFFSET;
}

/** Append a page while skipping rows already shown (new events shift later pages down). */
export function mergeAuditLogPages<T extends { id: string }>(previous: readonly T[], next: readonly T[]): T[] {
  const seen = new Set(previous.map((row) => row.id));
  const merged = [...previous];
  for (const row of next) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    merged.push(row);
  }
  return merged;
}

/**
 * True when a non-empty audit-log search has no searchable characters left after the server
 * strips filter punctuation (, ( ) % * _ \). Such a search must match nothing instead of
 * silently dropping the filter and listing every audit row.
 */
export function isPunctuationOnlyAuditSearch(raw: string | null | undefined): boolean {
  const prepared = prepareAuditLogQuery(raw);
  return prepared.length > 0 && sanitizeAuditSearchTerm(prepared).length === 0;
}
