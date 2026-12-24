import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createSubmissionGuard } from "@/lib/submission-guard";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { archiveVariant, saveVariant } from "@/lib/admin.functions";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { MAIN_STATUSES, OTHER_STATUSES, isProductStatus, listingCurrencySymbol, parseVariantDraft, statusLabel, suggestSku, type ListingCurrency, type ProductStatus } from "@/lib/product-admin-form";

type Row = {
  key: string; id?: string; sku: string; name: string; price: string; stock: string;
  status: ProductStatus; is_default: boolean; sort_order: string; dirty: boolean;
};

let nextKey = 0;
const blank = (sortOrder: number): Row => ({
  key: `new-${nextKey++}`, sku: "", name: "", price: "", stock: "", status: "available", is_default: false, sort_order: String(sortOrder), dirty: true,
});

const cell = "min-h-11 w-full rounded-md border border-input bg-card px-2 text-sm";
const mobileLabel = "font-display text-xs text-muted-foreground md:sr-only";

export function VariantsEditor({ productId, productSlug = "", isGiftCard = false, currency = "NPR", onVariantsChange }: {
  productId: string; productSlug?: string; isGiftCard?: boolean; currency?: ListingCurrency;
  onVariantsChange?: (variants: { status: string; price_minor: number }[]) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  // Synchronous lock shared by save and archive, so a double-tap or repeated Enter cannot save twice.
  const writeGuard = useRef(createSubmissionGuard());
  const save = useServerFn(saveVariant);
  const archive = useServerFn(archiveVariant);

  useEffect(() => {
    supabase
      .from("product_variants")
      .select("id, sku, name, price_minor, stock_quantity, status, is_default, sort_order")
      .eq("product_id", productId)
      .order("sort_order")
      .then(({ data, error }) => {
        if (error) { setMessage("Could not load the options. Refresh to try again."); return; }
        onVariantsChange?.(data ?? []);
        const saved: Row[] = (data ?? []).map((v) => ({
          key: v.id, id: v.id, sku: v.sku, name: v.name, price: String(v.price_minor / 100),
          stock: v.stock_quantity === null ? "" : String(v.stock_quantity),
          status: isProductStatus(v.status) ? v.status : "available",
          is_default: v.is_default, sort_order: String(v.sort_order), dirty: false,
        }));
        // Keep any unsaved new rows the owner is still typing.
        setRows((current) => [...saved, ...current.filter((row) => !row.id)]);
        if (!saved.length) setRows((current) => (current.length ? current : [blank(0)]));
        setLoaded(true);
      });
  }, [productId, reload, onVariantsChange]);

  const update = (key: string, patch: Partial<Row>) =>
    setRows((r) => r.map((row) => (row.key === key ? { ...row, ...patch, dirty: true } : row)));

  const addRow = () =>
    setRows((r) => [...r, blank(r.reduce((max, row) => Math.max(max, Number(row.sort_order) || 0), -1) + 1)]);

  const removeUnsaved = (key: string) => setRows((r) => r.filter((row) => row.key !== key));

  const persist = async (row: Row): Promise<boolean> => {
    const parsed = parseVariantDraft(row, productSlug, currency);
    if (!parsed.ok) { setMessage(parsed.error); return false; }
    await save({
      data: {
        ...(row.id ? { id: row.id } : {}), product_id: productId, ...parsed.value, status: row.status, is_default: row.is_default, currency,
      },
    });
    // Drop the local unsaved copy; the reload brings back the saved one.
    if (!row.id) setRows((r) => r.filter((item) => item.key !== row.key));
    return true;
  };

  const saveRows = async (targets: Row[]) => {
    if (busy || !targets.length || !writeGuard.current.begin()) return;
    setBusy(true);
    setMessage(null);
    let done = 0;
    try {
      for (const row of targets) {
        if (!(await persist(row))) break;
        done += 1;
      }
      if (done === targets.length) setMessage(done === 1 ? "Option saved." : `${done} options saved.`);
    } catch (err) {
      setMessage(adminSafeErrorMessage(err, "Could not save the option. Please try again."));
    } finally {
      writeGuard.current.end();
      setBusy(false);
      if (done) setReload((k) => k + 1);
    }
  };

  const archiveRow = async (row: Row) => {
    if (!row.id || busy || writeGuard.current.pending()) return;
    if (!window.confirm(`Hide "${row.name}" from customers? You can bring it back later by changing its status.`)) return;
    if (!writeGuard.current.begin()) return;
    setBusy(true);
    try { await archive({ data: { id: row.id } }); setMessage("Option archived."); setReload((k) => k + 1); }
    catch { setMessage("Could not archive the option."); }
    finally { writeGuard.current.end(); setBusy(false); }
  };

  // Enter inside an option saves that option instead of submitting the whole product form.
  const onEnter = (row: Row) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter") { e.preventDefault(); void saveRows([row]); }
  };

  const archivedCount = rows.filter((row) => row.id && row.status === "archived" && !row.dirty).length;
  const visible = rows.filter((row) => showArchived || !(row.id && row.status === "archived" && !row.dirty));
  const changed = rows.filter((row) => row.dirty);
  const grid = "md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1.2fr)_4rem_auto] md:items-center md:gap-2";

  return (
    <div className="min-w-0 md:col-span-2">
      {isGiftCard && <p className="mb-2 max-w-3xl text-xs text-muted-foreground">Enter the issuer denomination and currency in Name (for example, USD 10 Card). Price ({currency}) is MTDGC’s selling price, not the card’s face value. Checkout adds no separate MTDGC fee; bank or payment-provider charges may still apply.</p>}

      <div className={`hidden px-1 pb-1 text-xs text-muted-foreground ${grid}`} aria-hidden="true">
        <span>{isGiftCard ? "Face value / denomination" : "Option name"}</span><span>{isGiftCard ? "MTDGC price" : "Price"} ({currency})</span><span>Stock</span><span>Status</span><span>Default</span><span className="text-right">Actions</span>
      </div>

      <ul className="grid gap-3 md:gap-1">
        {visible.map((row, index) => (
          <li key={row.key} className={`rounded-lg border p-3 md:rounded-md md:p-1 ${row.dirty ? "border-primary/60" : "border-border"}`}>
            <div className={`grid grid-cols-2 gap-2 ${grid}`}>
              <label className="col-span-2 block md:col-span-1">
                <span className={mobileLabel}>{isGiftCard ? "Face value / denomination" : "Option name"}</span>
                <input aria-label={isGiftCard ? "Face value / denomination" : "Option name"} placeholder={isGiftCard ? "USD 10 Card" : "60 UC"} className={cell} value={row.name} onKeyDown={onEnter(row)} onChange={(e) => update(row.key, { name: e.target.value })} />
              </label>
              <label className="block">
                <span className={mobileLabel}>{isGiftCard ? "MTDGC price" : "Price"} ({currency})</span>
                <span className="relative block">
                  <span className="pointer-events-none absolute left-2 top-1/2 z-10 -translate-y-1/2 text-xs text-muted-foreground">{listingCurrencySymbol(currency)}</span>
                  <input aria-label={isGiftCard ? "MTDGC selling price in " + currency : "Price in " + currency} inputMode="decimal" placeholder="0" className={`${cell} pl-7`} value={row.price} onKeyDown={onEnter(row)} onChange={(e) => update(row.key, { price: e.target.value })} />
                </span>
              </label>
              <label className="block">
                <span className={mobileLabel}>Stock (empty = not tracked)</span>
                <input aria-label="Stock, empty for untracked" inputMode="numeric" placeholder="None" className={cell} value={row.stock} onKeyDown={onEnter(row)} onChange={(e) => update(row.key, { stock: e.target.value })} />
              </label>
              <label className="block">
                <span className={mobileLabel}>Status</span>
                <select aria-label="Status" className={cell} value={row.status} onChange={(e) => update(row.key, { status: e.target.value as ProductStatus })}>
                  <optgroup label="Main">{MAIN_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</optgroup>
                  <optgroup label="Other">{OTHER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</optgroup>
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm md:justify-center">
                <input aria-label="Default option" type="checkbox" className="size-5" checked={row.is_default} onChange={(e) => update(row.key, { is_default: e.target.checked })} />
                <span className="md:sr-only">Default choice</span>
              </label>
              <div className="col-span-2 flex flex-wrap justify-end gap-1 md:col-span-1 md:flex-nowrap">
                {row.dirty && (
                  <Button type="button" size="sm" disabled={busy} onClick={() => saveRows([row])}>{row.id ? "Save" : "Add"}</Button>
                )}
                {!row.id && rows.length > 1 && (
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => removeUnsaved(row.key)} aria-label={`Remove unsaved option ${index + 1}`}>Remove</Button>
                )}
                {row.id && row.status !== "archived" && (
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => archiveRow(row)}>Archive</Button>
                )}
              </div>
            </div>
            <details className="mt-2 text-xs md:mt-1 md:px-1">
              <summary className="cursor-pointer text-muted-foreground">More: code (SKU) and position</summary>
              <div className="mt-2 grid grid-cols-2 gap-2 md:max-w-md">
                <label className="block">
                  <span className="font-display text-xs text-muted-foreground">Code (SKU)</span>
                  <input aria-label="SKU" placeholder={row.name ? suggestSku(productSlug, row.name) : "Made automatically"} className={cell} value={row.sku} onKeyDown={onEnter(row)} onChange={(e) => update(row.key, { sku: e.target.value })} />
                </label>
                <label className="block">
                  <span className="font-display text-xs text-muted-foreground">Position (0 = first)</span>
                  <input aria-label="Sort order" inputMode="numeric" className={cell} value={row.sort_order} onKeyDown={onEnter(row)} onChange={(e) => update(row.key, { sort_order: e.target.value })} />
                </label>
              </div>
            </details>
          </li>
        ))}
      </ul>

      {!loaded && <p className="mt-2 text-sm text-muted-foreground">Loading options…</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={addRow}>+ Add option</Button>
        {changed.length > 1 && (
          <Button type="button" size="sm" disabled={busy} onClick={() => saveRows(changed)}>Save all changes ({changed.length})</Button>
        )}
        {archivedCount > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
          </Button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Options are saved one by one with their own Save button, separately from the product. Press Enter in a row to save it.</p>
      {message && <p role="status" className="mt-1 text-sm">{message}</p>}
    </div>
  );
}
