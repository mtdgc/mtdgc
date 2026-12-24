import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { bulkSetProductStatus, duplicateProducts } from "@/lib/admin.functions";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { formatMoney } from "@/lib/format";
import { MAIN_STATUSES, OTHER_STATUSES, STATUS_HELP, statusLabel, type ProductStatus } from "@/lib/product-admin-form";
import type { ProductRow } from "./panel-types";

/** Matches the server limit for one bulk status request; bigger selections are sent in chunks of this size. */
const BULK_STATUS_BATCH = 200;

type Props = { products: ProductRow[]; onEdit: (id: string) => void; onArchive: (id: string) => void; onReload: () => void };

export function ProductBulkList({ products, onEdit, onArchive, onReload }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<ProductStatus | "">("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "error"; lines: string[] } | null>(null);
  const setStatusFn = useServerFn(bulkSetProductStatus);
  const duplicateFn = useServerFn(duplicateProducts);
  const selectAllRef = useRef<HTMLInputElement>(null);
  // Synchronous lock shared by Apply and Duplicate, so a double-tap cannot start either twice.
  const bulkGuard = useRef(createSubmissionGuard());

  // Drop selections that are no longer in the visible list (filters, archive, reload).
  const visibleIds = useMemo(() => new Set(products.map((p) => p.id)), [products]);
  useEffect(() => {
    setSelected((current) => {
      const next = new Set([...current].filter((id) => visibleIds.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visibleIds]);

  const allSelected = products.length > 0 && products.every((p) => selected.has(p.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(products.map((p) => p.id)));
  const someSelected = products.some((p) => selected.has(p.id));
  useEffect(() => { if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected && !allSelected; }, [someSelected, allSelected]);
  const chosen = products.filter((p) => selected.has(p.id));
  const names = (list: ProductRow[]) => list.slice(0, 5).map((p) => `• ${p.name}`).join("\n") + (list.length > 5 ? `\n…and ${list.length - 5} more` : "");

  const applyStatus = async () => {
    if (!status || !chosen.length || busy || bulkGuard.current.pending()) return;
    const targets = chosen;
    const label = statusLabel(status);
    const draftNote = status !== "archived" && targets.some((p) => !p.is_published)
      ? "\n\nDrafts stay unpublished (hidden from the shop) until you publish them in Edit."
      : "";
    if (!window.confirm(`Set ${targets.length} product${targets.length === 1 ? "" : "s"} to "${label}"?\n${STATUS_HELP[status]}${draftNote}\n\n${names(targets)}`)) return;
    if (!bulkGuard.current.begin()) return;
    setBusy(true); setResult(null);
    try {
    let updated = 0;
    const failed: ProductRow[] = [];
    let failure = "";
    // Send big selections in chunks so "select all" works for any number of products.
    for (let i = 0; i < targets.length; i += BULK_STATUS_BATCH) {
      const chunk = targets.slice(i, i + BULK_STATUS_BATCH);
      try {
        const r = await setStatusFn({ data: { ids: chunk.map((p) => p.id), status } });
        updated += r.updated;
        if (r.updated !== chunk.length) failed.push(...chunk);
      } catch (err) {
        failure = adminSafeErrorMessage(err, "Could not change the status. Please try again.");
        failed.push(...targets.slice(i));
        break;
      }
    }
    const lines = [`${updated} of ${targets.length} product${targets.length === 1 ? "" : "s"} set to ${label}.`];
    if (failed.length) {
      lines.push(`${failed.length} not changed${failure ? `: ${failure}` : ""}. They stay selected so you can try again.`);
      lines.push(names(failed));
    }
    setResult({ tone: failed.length ? "error" : "ok", lines });
    setSelected(new Set(failed.map((p) => p.id)));
    if (!failed.length) setStatus("");
    } finally {
      bulkGuard.current.end();
      setBusy(false);
    }
    onReload();
  };

  const applyDuplicate = async () => {
    if (!chosen.length || busy || bulkGuard.current.pending()) return;
    const targets = chosen;
    if (!window.confirm(`Make a copy of ${targets.length} product${targets.length === 1 ? "" : "s"}?\nEach copy is saved as an unpublished draft with its own web address and option codes.\n\n${names(targets)}`)) return;
    if (!bulkGuard.current.begin()) return;
    setBusy(true); setResult(null);
    try {
    const all: { id: string; name: string; ok: boolean; slug?: string; options?: number; message?: string }[] = [];
    // The server copies up to 50 products per request; bigger selections go in chunks.
    for (let i = 0; i < targets.length; i += 50) {
      const chunk = targets.slice(i, i + 50);
      try {
        all.push(...(await duplicateFn({ data: { ids: chunk.map((p) => p.id) } })));
      } catch (err) {
        const message = adminSafeErrorMessage(err, "Could not duplicate. Please try again.");
        all.push(...chunk.map((p) => ({ id: p.id, name: p.name, ok: false, message })));
      }
    }
    const ok = all.filter((x) => x.ok);
    const failedIds = new Set(all.filter((x) => !x.ok).map((x) => x.id));
    setResult({
      tone: ok.length === all.length ? "ok" : "error",
      lines: [
        `${ok.length} of ${all.length} copied as drafts.${failedIds.size ? " Failed products stay selected so you can try again." : ""}`,
        ...all.map((x) => (x.ok ? `${x.name} → ${x.slug} (${x.options} option${x.options === 1 ? "" : "s"})` : `${x.name}: ${adminSafeErrorMessage(x.message ? new Error(x.message) : null, "Could not duplicate. Please try again.")}`)),
      ],
    });
    setSelected(failedIds);
    } finally {
      bulkGuard.current.end();
      setBusy(false);
    }
    onReload();
  };

  return (
    <div className="mt-2">
      <div className="sticky top-32 z-20 -mx-1 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-1 py-2 backdrop-blur">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input ref={selectAllRef} type="checkbox" className="size-5" checked={allSelected} onChange={toggleAll} aria-label="Select all products" />
          {selected.size ? `${selected.size} of ${products.length} selected` : `Select all (${products.length})`}
        </label>
        {selected.size > 0 && (
          <>
            <select aria-label="New status for selected products" value={status} onChange={(e) => setStatus(e.target.value as ProductStatus | "")} className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-sm sm:flex-none">
              <option value="">Set status…</option>
              <optgroup label="Main">{MAIN_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</optgroup>
              <optgroup label="Other">{OTHER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</optgroup>
            </select>
            <Button type="button" size="sm" disabled={!status || busy} onClick={applyStatus}>Apply</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={applyDuplicate}>Duplicate</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setSelected(new Set())}>Clear</Button>
          </>
        )}
      </div>
      {result && (
        <div role="status" className={`mt-2 rounded-md border p-3 text-sm ${result.tone === "ok" ? "border-primary/50" : "border-destructive/60"}`}>
          {result.lines.map((line, i) => <p key={i} className={`whitespace-pre-line ${i ? "mt-1 text-xs text-muted-foreground" : ""}`}>{line}</p>)}
        </div>
      )}
      <ul className="mt-2 divide-y divide-border">
        {products.map((product) => {
          const priced = (product.product_variants ?? []).filter((v) => v.status !== "archived");
          const lowest = [...priced].sort((a, b) => a.price_minor - b.price_minor)[0];
          const prices = priced.map((v) => v.price_minor);
          return (
            <li key={product.id} className={`flex items-start gap-3 py-3 ${selected.has(product.id) ? "bg-secondary/40" : ""}`}>
              <input type="checkbox" className="mt-1 size-5 shrink-0" checked={selected.has(product.id)} onChange={() => toggle(product.id)} aria-label={`Select ${product.name}`} />
              <div className="min-w-0 flex-1 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] md:items-center md:gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{product.name}</p>
                  <p className="truncate text-xs text-muted-foreground">/{product.slug}</p>
                </div>
                <div className="mt-1 flex flex-wrap gap-1 text-xs md:mt-0">
                  <span className="rounded-md bg-secondary px-2 py-1">{statusLabel(product.status)}</span>
                  {!product.is_published && <span className="rounded-md bg-secondary px-2 py-1 text-muted-foreground">Draft</span>}
                </div>
                <p className="mt-1 text-xs text-muted-foreground md:mt-0 md:text-sm">
                  {prices.length} option{prices.length === 1 ? "" : "s"} · {lowest ? `from ${formatMoney(lowest.price_minor, lowest.currency ?? product.currency)}` : "no price"}
                </p>
                <div className="mt-2 flex gap-2 md:mt-0">
                  <Button size="sm" variant="outline" onClick={() => onEdit(product.id)}>Edit</Button>
                  {product.status !== "archived" && <Button size="sm" variant="ghost" onClick={() => onArchive(product.id)}>Archive</Button>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
