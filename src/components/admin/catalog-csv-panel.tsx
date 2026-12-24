import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { applyCatalogImport, getCatalogExport, type ImportRowResult } from "@/lib/admin.functions";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { createSubmissionGuard } from "@/lib/submission-guard";
import {
  CLEAR_WORD, CSV_FILE_EMPTY_MESSAGE, CSV_FILE_READ_FAILED_MESSAGE, batchRowsByProduct, csvFileValidationError, buildImportPlan, catalogToRows, parseCatalogCsv, rowProductKey, rowsToCsv,
  type ImportPlan, type ParsedCsv, type ProductPlan,
} from "@/lib/catalog-csv";

const ACTION_LABEL = { create: "New", update: "Changes", unchanged: "No change" } as const;

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ProductPreview({ plan }: { plan: ProductPlan }) {
  const optionChanges = plan.options.filter((o) => o.action !== "unchanged");
  const tone = plan.errors.length ? "border-destructive/60" : plan.action === "create" ? "border-primary/60" : "border-border";
  return (
    <li className={`rounded-md border p-3 text-sm ${tone}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{plan.name}</span>
        <span className="rounded bg-secondary px-2 py-0.5 text-xs">{plan.errors.length ? "Has errors, will be skipped" : ACTION_LABEL[plan.action]}</span>
        <span className="text-xs text-muted-foreground">/{plan.key} · row{plan.rowNumbers.length > 1 ? "s" : ""} {plan.rowNumbers.join(", ")}</span>
      </div>
      {plan.errors.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-destructive">
          {plan.errors.map((e, i) => <li key={i}>Row {e.rowNumber}: {e.message}</li>)}
        </ul>
      )}
      {plan.warnings.map((w, i) => <p key={i} className="mt-2 text-xs text-muted-foreground">⚠ {w}</p>)}
      {!plan.errors.length && plan.action === "create" && (
        <p className="mt-1 text-xs text-muted-foreground">New product with {plan.options.length} option{plan.options.length === 1 ? "" : "s"}, saved as {plan.payload.is_published ? "published" : "not published"}.</p>
      )}
      {!plan.errors.length && (plan.changes.length > 0 || optionChanges.length > 0) && (
        <details className="mt-2" open={plan.changes.length + optionChanges.length <= 4}>
          <summary className="cursor-pointer text-xs text-muted-foreground">Show changes</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {plan.changes.map((c) => (
              <li key={c.field} className="break-words"><span className="text-muted-foreground">{c.label}:</span> <s className="opacity-60">{c.from}</s> → <b>{c.to}</b></li>
            ))}
            {optionChanges.map((o) => (
              <li key={`${o.rowNumber}-${o.payload.sku}`} className="break-words">
                <span className="text-muted-foreground">Row {o.rowNumber}, option {o.payload.name} ({o.payload.sku}):</span>{" "}
                {o.action === "create"
                  ? <b>new, Rs {o.payload.price_minor / 100}</b>
                  : o.changes.map((c, i) => <span key={c.field}>{i ? "; " : ""}{c.label} <s className="opacity-60">{c.from}</s> → <b>{c.to}</b></span>)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function CatalogCsvPanel({ onImported }: { onImported: () => void }) {
  const loadCatalog = useServerFn(getCatalogExport);
  const applyImport = useServerFn(applyCatalogImport);
  const fileRef = useRef<HTMLInputElement>(null);
  // Synchronous lock: a double-tap on Apply can fire twice before the busy label renders.
  const applyGuard = useRef(createSubmissionGuard());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [results, setResults] = useState<ImportRowResult[] | null>(null);

  const reset = () => { setParsed(null); setPlan(null); setFileName(""); setShowUnchanged(false); if (fileRef.current) fileRef.current.value = ""; };

  const exportCsv = async () => {
    setBusy("Preparing the file…"); setError(null);
    try {
      const catalog = await loadCatalog();
      downloadText(`mtdgc-products-${new Date().toISOString().slice(0, 10)}.csv`, rowsToCsv(catalogToRows(catalog)));
    } catch (err) {
      setError(adminSafeErrorMessage(err, "Could not export the products. Please try again."));
    } finally { setBusy(null); }
  };

  const onFile = async (file: File | undefined) => {
    setError(null); setResults(null); setPlan(null); setParsed(null);
    if (!file) return;
    // The panel's own file checks keep their clean messages; only unexpected failures go through the safe mapper.
    const fileProblem = csvFileValidationError(file);
    if (fileProblem) { setError(fileProblem); return; }
    setFileName(file.name);
    setBusy("Checking the file…");
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError(CSV_FILE_READ_FAILED_MESSAGE);
      setBusy(null);
      return;
    }
    if (!text.trim()) { setError(CSV_FILE_EMPTY_MESSAGE); setBusy(null); return; }
    try {
      const p = parseCatalogCsv(text);
      setParsed(p);
      if (p.errors.length && !p.rows.length) return;
      const catalog = await loadCatalog();
      setPlan(buildImportPlan(p, catalog));
    } catch (err) {
      setError(adminSafeErrorMessage(err, CSV_FILE_READ_FAILED_MESSAGE));
    } finally { setBusy(null); }
  };

  const ready = plan?.products.filter((p) => !p.errors.length && p.action !== "unchanged") ?? [];
  // Any problem with the file itself (bad quoting, missing column names, too many rows) stops the import.
  const blocking = Boolean(parsed?.errors.length || parsed?.duplicateHeaders.length);
  const productsWithWarnings = plan?.products.filter((p) => !p.errors.length && p.warnings.length && p.action !== "unchanged").length ?? 0;

  const apply = async () => {
    if (!parsed || !plan || !ready.length || blocking || applyGuard.current.pending()) return;
    const c = plan.counts;
    const summary = [
      c.productsCreate && `${c.productsCreate} new product${c.productsCreate === 1 ? "" : "s"}`,
      c.productsUpdate && `${c.productsUpdate} product${c.productsUpdate === 1 ? "" : "s"} changed`,
      c.optionsCreate && `${c.optionsCreate} new option${c.optionsCreate === 1 ? "" : "s"}`,
      c.optionsUpdate && `${c.optionsUpdate} option${c.optionsUpdate === 1 ? "" : "s"} changed`,
    ].filter(Boolean).join(", ");
    if (!window.confirm(`Apply these changes to the live shop?\n\n${summary}${c.withErrors ? `\n${c.withErrors} product(s) with errors will be skipped.` : ""}${productsWithWarnings ? `\n${productsWithWarnings} product(s) have a warning in the preview. Check them first.` : ""}\n\nNothing is deleted.`)) return;
    if (!applyGuard.current.begin()) return;
    // Send changed products, plus products with errors and rows without a product, so the result lists every skipped row.
    const sendKeys = new Set(plan.products.filter((p) => p.errors.length || p.action !== "unchanged").map((p) => p.key));
    const skippedNumbers = new Set(plan.skippedRows.map((r) => r.rowNumber));
    const batches = batchRowsByProduct(parsed.rows.filter((r) => sendKeys.has(rowProductKey(r)) || skippedNumbers.has(r.rowNumber)));
    const all: ImportRowResult[] = [];
    // Rows the server never saw (their batch failed) are still reported as skipped.
    const expectedSkips: ImportRowResult[] = plan.products
      .filter((p) => p.errors.length)
      .flatMap((p) => p.rowNumbers.map((rowNumber) => ({ rowNumber, product: p.key, outcome: "skipped" as const, message: p.errors.find((e) => e.rowNumber === rowNumber)?.message ?? `Skipped: ${p.errors[0]!.message}` })));
    expectedSkips.push(...plan.skippedRows.map((r) => ({ rowNumber: r.rowNumber, product: "", outcome: "skipped" as const, message: r.message })));
    setError(null);
    try {
      for (let i = 0; i < batches.length; i++) {
        setBusy(`Saving batch ${i + 1} of ${batches.length}…`);
        try {
          all.push(...(await applyImport({ data: { headers: parsed.headers, rows: batches[i]!.map((r) => ({ rowNumber: r.rowNumber, values: r.values as Record<string, string> })) } })));
        } catch (err) {
          const message = adminSafeErrorMessage(err, "Could not save this batch. Please try again.");
          all.push(...batches[i]!.map((r) => ({ rowNumber: r.rowNumber, product: rowProductKey(r), outcome: "failed" as const, message })));
        }
      }
    } finally {
      for (const skip of expectedSkips) {
        const seen = all.find((r) => r.rowNumber === skip.rowNumber);
        if (!seen) all.push(skip);
      }
      setResults(all.sort((a, b) => a.rowNumber - b.rowNumber));
      setBusy(null);
      try {
        reset();
        onImported();
      } finally {
        applyGuard.current.end();
      }
    }
  };

  const counts = plan?.counts;
  const visible = plan?.products.filter((p) => showUnchanged || p.errors.length || p.action !== "unchanged") ?? [];
  const resultCount = (o: ImportRowResult["outcome"]) => results?.filter((r) => r.outcome === o).length ?? 0;
  const problems = results?.filter((r) => r.outcome === "failed" || r.outcome === "skipped") ?? [];

  return (
    <div className="mt-3 rounded-lg border border-border bg-card/40 p-3 sm:p-4">
      <h3 className="font-display text-sm font-medium">Edit many products in a spreadsheet</h3>
      <details className="mt-1 text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1">How it works</summary>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>Tap <b>Download CSV</b>. You get one row per option, with the product details repeated on each row.</li>
          <li>Open it in Google Sheets (File → Import) or Excel. Change prices, names, statuses or anything else. To add a product or option, add a row; leave the option code empty and one is made for you.</li>
          <li>Save or download it as <b>CSV</b> (in Excel choose “CSV UTF-8”). Keep the first row of column names.</li>
          <li>Tap <b>Upload CSV</b>. Check the preview, then tap <b>Apply</b>. Nothing changes until you do.</li>
        </ol>
        <p className="mt-2">Products match by web address (product_slug) and options by code (option_sku). An empty cell keeps what is saved; type {CLEAR_WORD} to empty an optional field. Status can be Available, Coming soon or Temporarily unavailable (also Low stock, Out of stock, Archived). Published and Default option are yes or no. Import never deletes anything; use Archive for that.</p>
      </details>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={exportCsv}>Download CSV</Button>
        <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>Upload CSV</Button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Upload a products CSV file" onChange={(e) => onFile(e.target.files?.[0])} />
      </div>
      {busy && <p role="status" className="mt-2 text-sm">{busy}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}

      {parsed && parsed.errors.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-destructive">{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
      )}
      {parsed && parsed.duplicateHeaders.length > 0 && (
        <p role="alert" className="mt-2 text-xs text-destructive">These columns appear more than once: {parsed.duplicateHeaders.join(", ")}. Only the first copy of each is read. Remove the extra copies and upload again.</p>
      )}
      {parsed && parsed.unknownHeaders.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">These columns are not used and will be ignored: {parsed.unknownHeaders.join(", ")}.</p>
      )}

      {plan && counts && (
        <div className="mt-3">
          <p className="text-sm font-medium">Preview of {fileName}</p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 md:grid-cols-6">
            {[
              ["New products", counts.productsCreate], ["Products changed", counts.productsUpdate], ["New options", counts.optionsCreate],
              ["Options changed", counts.optionsUpdate], ["No change", counts.unchanged], ["With errors", counts.withErrors],
            ].map(([label, n]) => (
              <div key={label} className={`rounded-md border p-2 ${label === "With errors" && Number(n) > 0 ? "border-destructive/60" : "border-border"}`}>
                <p className="text-lg font-medium">{n}</p><p className="text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
          {plan.fileErrors.length > 0 && <ul className="mt-2 space-y-1 text-xs text-destructive">{plan.fileErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          <ul className="mt-3 grid gap-2">{visible.map((p) => <ProductPreview key={p.key} plan={p} />)}</ul>
          {counts.unchanged > 0 && (
            <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={() => setShowUnchanged((v) => !v)}>
              {showUnchanged ? "Hide products with no change" : `Show products with no change (${counts.unchanged})`}
            </Button>
          )}
          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-1 mt-3 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur md:bottom-0">
            <Button type="button" size="sm" disabled={!ready.length || blocking || Boolean(busy)} onClick={apply}>
              {ready.length ? `Apply changes to ${ready.length} product${ready.length === 1 ? "" : "s"}` : "Nothing to apply"}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={reset}>Cancel</Button>
            {counts.withErrors > 0 && <span className="text-xs text-muted-foreground">Products with errors are skipped. Fix them in the file and upload again.</span>}
          </div>
        </div>
      )}

      {results && (
        <div role="status" className="mt-3 rounded-md border border-border p-3 text-sm">
          <p className="font-medium">Import finished</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {resultCount("created")} rows created · {resultCount("updated")} updated · {resultCount("unchanged")} unchanged · {resultCount("skipped")} skipped · {resultCount("failed")} failed
          </p>
          {problems.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-destructive">
              {problems.map((r, i) => <li key={i}>Row {r.rowNumber} ({r.product || "no product"}): {r.message ?? r.outcome}</li>)}
            </ul>
          )}
          <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={() => setResults(null)}>Close</Button>
        </div>
      )}
    </div>
  );
}
