import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { AdminLoadError } from "@/components/admin/admin-load-error";
import { useAdminRetry, useFocusHeadingAfterRetry } from "@/components/admin/admin-retry";
import { Button } from "@/components/ui/button";
import {
  ADMIN_AUDIT_ENTITY_TYPES,
  type AdminAuditEntityType,
  type AdminAuditLogRow,
} from "@/lib/admin-audit";
import {
  AUDIT_LOG_QUERY_MAX,
  canLoadMoreAuditLogs,
  clampAuditLogOffset,
  isPunctuationOnlyAuditSearch,
  mergeAuditLogPages,
  prepareAuditLogQuery,
} from "@/lib/admin-list-filters";
import { listAdminAuditLogs } from "@/lib/admin.functions";

const PAGE_SIZE = 25;

const ENTITY_LABELS: Record<AdminAuditEntityType, string> = {
  order: "Order",
  review: "Review",
  product: "Product",
  variant: "Variant",
  category: "Category",
  payment_settings: "Payment settings",
  payment: "Payment",
  catalog: "Catalog",
  supplier: "Supplier",
  unit_economics: "Unit economics",
  dispute: "Dispute",
};

function formatAuditTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function actionBadgeClass(action: string): string {
  if (action.endsWith(".archive") || action.endsWith(".reject")) {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }
  if (action.endsWith(".create") || action.endsWith(".approve") || action.endsWith(".verify")) {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  return "border-border bg-muted/50 text-foreground";
}

function hasMetadataKeys(metadata: AdminAuditLogRow["metadata"]): boolean {
  return Boolean(
    metadata &&
      typeof metadata === "object" &&
      !Array.isArray(metadata) &&
      Object.keys(metadata).length > 0,
  );
}

export function AuditLogPanel() {
  const listLogsFn = useServerFn(listAdminAuditLogs);
  const [entries, setEntries] = useState<AdminAuditLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [tableReady, setTableReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [entityType, setEntityType] = useState<"" | AdminAuditEntityType>("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = useAdminRetry();
  useFocusHeadingAfterRetry(retry.outcome, headingRef);
  // Ignore responses from requests that a newer filter, search, or refresh has replaced.
  const requestSeq = useRef(0);

  const fetchLogs = useCallback(
    async (offset: number, append: boolean): Promise<boolean> => {
      const seq = ++requestSeq.current;
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setLoadingMore(false);
      }
      try {
        const res = await listLogsFn({
          data: {
            limit: PAGE_SIZE,
            offset: clampAuditLogOffset(offset),
            entityType: entityType || undefined,
            query: appliedQuery || undefined,
          },
        });
        if (seq !== requestSeq.current) return false;
        setTableReady(res.tableReady);
        setTotal(res.total);
        setEntries((prev) => (append ? mergeAuditLogPages(prev, res.entries) : res.entries));
        setError("");
        return true;
      } catch {
        if (seq !== requestSeq.current) return false;
        setError("Could not load admin audit logs. Please try again.");
        return false;
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [listLogsFn, entityType, appliedQuery],
  );

  useEffect(() => {
    void fetchLogs(0, false);
  }, [fetchLogs]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedQuery(prepareAuditLogQuery(searchInput));
  };

  const handleResetFilters = () => {
    setEntityType("");
    setSearchInput("");
    setAppliedQuery("");
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasFilters = Boolean(entityType || appliedQuery);
  const punctuationOnlySearch = isPunctuationOnlyAuditSearch(appliedQuery);
  const canLoadMore = tableReady && canLoadMoreAuditLogs(entries.length, total);

  return (
    <section aria-labelledby="audit-log-heading" className="min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} id="audit-log-heading" className="font-display text-lg font-medium focus:outline-none">
            Audit log
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Append-only record of admin catalog, review, payment, and order actions.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 shrink-0 self-start sm:self-auto"
          disabled={loading || loadingMore}
          onClick={() => void fetchLogs(0, false)}
        >
          Refresh
        </Button>
      </div>

      <form
        onSubmit={handleSearchSubmit}
        className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]"
      >
        <div className="min-w-0">
          <label htmlFor="audit-entity-filter" className="sr-only">
            Filter by entity type
          </label>
          <select
            id="audit-entity-filter"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value as "" | AdminAuditEntityType)}
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">All entities</option>
            {ADMIN_AUDIT_ENTITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {ENTITY_LABELS[type]}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor="audit-search-input" className="sr-only">
            Search audit log
          </label>
          <input
            id="audit-search-input"
            type="search"
            maxLength={AUDIT_LOG_QUERY_MAX}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search summary, actor email, action, or entity ID"
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="flex gap-2">
          <Button type="submit" size="sm" className="min-h-11 flex-1 sm:flex-initial">
            Filter
          </Button>
          {hasFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 flex-1 sm:flex-initial"
              onClick={handleResetFilters}
            >
              Clear
            </Button>
          )}
        </div>
      </form>

      {punctuationOnlySearch && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          This search only contains punctuation that audit search ignores, so it matches no entries.
          Try a word, email, action, or ID.
        </p>
      )}

      {error && (
        <AdminLoadError message={error} retrying={retry.retrying} retryStatus={retry.status} onRetry={() => void retry.run(() => fetchLogs(0, false))} statusId="admin-audit-retry-status" />
      )}

      {!loading && !tableReady && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground"
        >
          Audit log table is not yet enabled on this database. Apply the latest migration to start
          recording events.
        </div>
      )}

      {loading && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">Loading audit log entries.</p>
      )}

      {!loading && tableReady && !error && entries.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {hasFilters
            ? "No audit log entries match the current filters."
            : "No admin actions have been recorded yet."}
        </p>
      )}

      {!loading && tableReady && entries.length > 0 && (
        <>
          <p className="mt-4 text-xs text-muted-foreground">
            Showing {entries.length} of {total} {total === 1 ? "event" : "events"}
          </p>

          <ul className="mt-3 space-y-3">
            {entries.map((entry) => {
              const expanded = Boolean(expandedIds[entry.id]);
              const showDetailsButton = hasMetadataKeys(entry.metadata);
              const entityLabel =
                ENTITY_LABELS[entry.entity_type as AdminAuditEntityType] ?? entry.entity_type;

              return (
                <li
                  key={entry.id}
                  className="min-w-0 rounded-lg border border-glass-border bg-glass-bg p-3 sm:p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs ${actionBadgeClass(entry.action)}`}
                    >
                      {entry.action}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-xs text-muted-foreground">
                      {entityLabel}
                    </span>
                    <time
                      dateTime={entry.created_at}
                      className="text-xs text-muted-foreground sm:ml-auto"
                    >
                      {formatAuditTimestamp(entry.created_at)}
                    </time>
                  </div>

                  <p className="mt-2 break-words text-sm font-medium text-foreground">
                    {entry.summary}
                  </p>

                  <div className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
                    <span className="break-all">
                      Actor: {entry.actor_email ?? entry.actor_user_id ?? "Admin"}
                    </span>
                    {entry.entity_id && (
                      <span className="break-all font-mono">ID: {entry.entity_id}</span>
                    )}
                  </div>

                  {showDetailsButton && (
                    <div className="mt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 text-xs"
                        aria-expanded={expanded}
                        onClick={() => toggleExpanded(entry.id)}
                      >
                        {expanded ? "Hide details" : "Show details"}
                      </Button>
                      {expanded && (
                        <pre className="mt-2 max-h-60 overflow-x-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-xs text-foreground">
                          {JSON.stringify(entry.metadata, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {canLoadMore && (
            <div className="mt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 w-full sm:w-auto"
                disabled={loadingMore}
                onClick={() => void fetchLogs(entries.length, true)}
              >
                {loadingMore ? "Loading more..." : "Load more"}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
