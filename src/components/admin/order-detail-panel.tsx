import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { supabase } from "@/integrations/supabase/client";
import { addOrderNote, getPaymentProofUrl, updateOrderStatus } from "@/lib/admin.functions";
import { formatMoney } from "@/lib/format";
import { getPreFulfilmentChecklist } from "@/lib/pre-fulfilment";
import { OrderStatusSelect } from "@/components/admin/order-status-select";
import { adminOrderStatusLabel, getAllowedNextOrderStatuses } from "@/lib/order-transitions";
import { getMarketJourneyMeta, inferOrderMarketJourney, isMissingJourneyColumnError } from "@/lib/market-journeys";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { orderStatusChangeConfirmMessage } from "@/lib/admin-action-confirm";
import { SafeImage } from "@/components/safe-image";
import { compareTimestamps, formatDateTimeOrFallback } from "@/lib/datetime";

export const ADMIN_ORDER_STATUSES = ["paid", "verified", "rejected", "processing", "delivered", "cancelled", "refunded"] as const;
type OrderStatus = typeof ADMIN_ORDER_STATUSES[number];
type Detail = {
  id: string; order_number: string; status: string; currency?: string | null; total_minor: number;
  market_journey?: string | null; recipient_name?: string | null; recipient_contact?: string | null; gift_note?: string | null;
  guest_email: string | null; guest_phone: string | null; customer_details: unknown;
  order_items: { id: string; product_name: string; variant_name: string; quantity: number; line_total_minor: number; fields: unknown }[];
  order_status_events: { id: string; status: string; note: string | null; created_at: string }[];
};
const entries = (value: unknown): [string, string][] => value && typeof value === "object" && !Array.isArray(value)
  ? Object.entries(value).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k, String(v)]) : [];

export function OrderDetailPanel({ orderId, onClose, onUpdated }: { orderId: string | null; onClose: () => void; onUpdated: (id: string, status: string) => void }) {
  const [order, setOrder] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  // Load failures replace the panel body with the Retry banner. Save failures (status or note) are kept apart
  // so they show inline next to the controls without hiding the order details.
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState<{ target: "status" | "note"; message: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const titleWrapRef = useRef<HTMLDivElement>(null);
  const retryingRef = useRef(false);
  // One synchronous lock for status and note saves: rapid taps or Enter presses can repeat before React re-renders.
  const saveGuard = useRef(createSubmissionGuard());
  const [proofUrl, setProofUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const saveStatus = useServerFn(updateOrderStatus);
  const saveNote = useServerFn(addOrderNote);
  const getProof = useServerFn(getPaymentProofUrl);
  // Returns true when the order loaded. During a retry the load error stays mounted so keyboard focus
  // stays on Retry if the retry fails again.
  const load = useCallback(async (options?: { retry?: boolean }): Promise<boolean> => {
    if (!orderId) return false;
    const retry = Boolean(options?.retry);
    if (retry) setRetrying(true);
    else { setLoading(true); setLoadError(""); setLoadFailed(false); }
    if (!retry) setSaveError(null);
    setProofUrl(""); setOrder(null);
    try {
      const baseSelect = "id, order_number, status, currency, total_minor, guest_email, guest_phone, customer_details, order_items(id, product_name, variant_name, quantity, line_total_minor, fields), order_status_events(id, status, note, created_at)";
      let result = await supabase.from("orders").select(`market_journey, recipient_name, recipient_contact, gift_note, ${baseSelect}`).eq("id", orderId).maybeSingle();
      if (result.error && isMissingJourneyColumnError(result.error)) {
        result = await supabase.from("orders").select(baseSelect).eq("id", orderId).maybeSingle() as typeof result;
      }
      if (result.error) throw result.error;
      setOrder(result.data as Detail | null);
      const proof = await supabase.from("payment_proofs").select("id").eq("order_id", orderId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (proof.error) throw proof.error;
      if (proof.data) setProofUrl((await getProof({ data: { proofId: proof.data.id } })).url);
      setLoadError(""); setLoadFailed(false);
      return true;
    } catch {
      setLoadError("Could not load this order. Please try again."); setLoadFailed(true);
      return false;
    }
    finally { setLoading(false); setRetrying(false); }
  }, [orderId, getProof]);
  const retryLoad = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetryStatus("Retrying.");
    const ok = await load({ retry: true });
    retryingRef.current = false;
    setRetryStatus(ok ? "" : "This order still could not be loaded. Please try again.");
    if (ok) requestAnimationFrame(() => titleWrapRef.current?.querySelector<HTMLElement>("h2")?.focus());
  };
  useEffect(() => { setNote(""); setSaveError(null); void load(); }, [load]);

  return <Sheet open={Boolean(orderId)} onOpenChange={(open) => { if (!open) onClose(); }}>
    <SheetContent className="w-full overflow-y-auto pb-28 font-body sm:w-full sm:max-w-xl [&>button]:min-h-11 [&>button]:min-w-11">
      <div ref={titleWrapRef}><SheetTitle tabIndex={-1} className="pr-12 font-display focus:outline-none">{order?.order_number ?? "Order details"}</SheetTitle></div>
      <SheetDescription>Contact, delivery details and payment history.</SheetDescription>
      {loading ? <div role="status" aria-label="Loading order" className="mt-6 space-y-4"><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" /><Skeleton className="h-32 w-full" /></div> : loadError ? <div className="mt-6"><p role="alert" className="text-destructive">{loadError}</p>{loadFailed && <><FocusSafeRetryButton retrying={retrying} onRetry={() => void retryLoad()} statusId="admin-order-detail-retry-status" className="mt-3" /><RetryStatus id="admin-order-detail-retry-status" message={retryStatus} /></>}</div> : !order ? <p className="mt-6">This order is not available.</p> : <div className="mt-6 space-y-6 text-sm">
        <section>
          <h2 className="font-display font-medium">Market journey</h2>
          <p className="mt-2"><span className="inline-block rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em]">{getMarketJourneyMeta(inferOrderMarketJourney(order)).shortBadge}</span></p>
          {(inferOrderMarketJourney(order) === "au_to_np_gift" || order.recipient_name || order.recipient_contact || order.gift_note) && (
            <dl className="mt-3 space-y-2 rounded-md border border-border bg-background/50 p-3">
              <div><dt className="text-muted-foreground">Recipient name</dt><dd className="break-words">{order.recipient_name || "Not recorded"}</dd></div>
              <div><dt className="text-muted-foreground">Recipient contact</dt><dd className="break-words">{order.recipient_contact || "Not recorded"}</dd></div>
              {order.gift_note && <div><dt className="text-muted-foreground">Gift note</dt><dd className="break-words">{order.gift_note}</dd></div>}
            </dl>
          )}
        </section>
        <section><h2 className="font-display font-medium">Contact</h2><dl className="mt-2 space-y-2">{entries(order.customer_details).filter(([k]) => ["name", "email", "phone"].includes(k)).map(([k, v]) => <div key={k}><dt className="capitalize text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl></section>
        <section><h2 className="font-display font-medium">Order items</h2>{order.order_items.length ? (
          <ul className="divide-y divide-border">
            {order.order_items.map((line) => {
              const checklist = getPreFulfilmentChecklist(line.fields, line.variant_name);
              const requiredLabels = new Set(checklist.requiredFields.map((field) => field.label));
              const additionalFields = checklist.capturedFields.filter(([label]) => !requiredLabels.has(label));
              const missingCount = checklist.missingRequiredCount ?? 0;
              return (
                <li key={line.id} className="py-3">
                  <p className="font-medium">{line.product_name}</p>
                  <p>{line.quantity} × {line.variant_name}</p>
                  <p className="tabular-nums">{formatMoney(line.line_total_minor, order.currency)}</p>
                  <div className="mt-3 rounded-md border border-border p-3">
                    <h3 className="font-display font-medium">Pre-fulfilment checklist</h3>
                    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div>
                        <dt className="text-muted-foreground">Selected option / denomination</dt>
                        <dd className="break-words">{checklist.selectedOption ?? "Not recorded"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Product region at order time</dt>
                        <dd className="break-words">
                          {checklist.snapshotStatus === "captured"
                            ? checklist.region ?? "Not specified at order time"
                            : checklist.snapshotStatus === "not_captured"
                              ? "Not captured for this order"
                              : "Snapshot could not be read"}
                        </dd>
                      </div>
                    </dl>
                    {checklist.snapshotStatus === "captured" ? (
                      <>
                        {checklist.requiredFields.length ? (
                          <>
                            <p className="mt-3 text-xs text-muted-foreground">
                              {missingCount === 0
                                ? "All configured customer details were recorded at checkout."
                                : `${missingCount} required detail(s) missing: confirm with the customer before fulfilment.`}
                            </p>
                            <ul className="mt-2 space-y-2">
                              {checklist.requiredFields.map((field) => (
                                <li key={field.label} className="flex items-start justify-between gap-3 border-t border-border pt-2">
                                  <div className="min-w-0">
                                    <p className="font-medium">{field.label}</p>
                                    <p className="break-words text-muted-foreground">
                                      {field.missing ? "Missing: confirm with the customer before fulfilment" : field.value}
                                    </p>
                                  </div>
                                  <span className={field.missing ? "shrink-0 text-destructive" : "shrink-0 text-success"}>
                                    {field.missing ? "Missing" : "Recorded"}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        ) : (
                          <p className="mt-3 text-xs text-muted-foreground">
                            No product-specific customer fields were configured at order time.
                          </p>
                        )}
                        {additionalFields.length > 0 && (
                          <details className="mt-2">
                            <summary className="min-h-11 cursor-pointer font-display text-xs">Other saved customer details</summary>
                            <dl className="space-y-1">
                              {additionalFields.map(([label, value]) => (
                                <div key={label}>
                                  <dt className="text-muted-foreground">{label}</dt>
                                  <dd className="break-words">{value.trim() ? value : "No value recorded"}</dd>
                                </div>
                              ))}
                            </dl>
                          </details>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="mt-3 text-xs text-muted-foreground">
                          {checklist.snapshotStatus === "not_captured"
                            ? "No order-time checklist snapshot is stored. Product region and required fields were not captured for this item, so missing requirements cannot be determined."
                            : "The saved checklist snapshot is not recognised. Verify the saved details manually; do not infer the order-time region or required fields."}
                        </p>
                        {checklist.capturedFields.length ? (
                          <dl className="mt-2 space-y-1">
                            {checklist.capturedFields.map(([label, value]) => (
                              <div key={label}>
                                <dt className="text-muted-foreground">{label}</dt>
                                <dd className="break-words">{value.trim() ? value : "No value recorded"}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <p className="mt-2 text-xs text-muted-foreground">No customer-provided item details are recorded.</p>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-muted-foreground">No item details are recorded.</p>
        )}<p className="mt-2 font-medium tabular-nums">Total: {formatMoney(order.total_minor, order.currency)}</p></section>
        <section><h2 className="font-display font-medium">Payment screenshot</h2>{proofUrl ? <a href={proofUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block"><SafeImage src={proofUrl} alt="Customer payment screenshot" width={480} height={480} loading="lazy" decoding="async" className="max-h-96 w-full object-contain" fallback={<span role="status" className="block rounded-md border border-border p-3 text-sm text-muted-foreground">The screenshot could not be displayed here. Use Open screenshot to view it.</span>} /><span className="inline-flex min-h-11 items-center text-primary">Open screenshot</span></a> : <p className="mt-2 text-muted-foreground">No payment screenshot has been submitted.</p>}</section>
        <section><label htmlFor="admin-order-status" className="font-display font-medium">Order status</label><div className="mt-2"><OrderStatusSelect id="admin-order-status" status={order.status} disabled={busy} className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-base" onChange={async (value) => {
          const status = ADMIN_ORDER_STATUSES.find((s) => s === value);
          if (!status || saveGuard.current.pending()) return;
          const confirmMessage = orderStatusChangeConfirmMessage(order.order_number, order.status, status);
          if (confirmMessage && !window.confirm(confirmMessage)) return;
          if (!saveGuard.current.begin()) return;
          setBusy(true); setSaveError(null);
          try { await saveStatus({ data: { id: order.id, status } }); onUpdated(order.id, status); await load(); }
          catch (error) { setSaveError({ target: "status", message: adminSafeErrorMessage(error, "Could not save the status. Please try again.") }); } finally { saveGuard.current.end(); setBusy(false); }
        }} />{saveError?.target === "status" && <p role="alert" className="mt-2 text-sm text-destructive">{saveError.message}</p>}</div>{getAllowedNextOrderStatuses(order.status).length > 0 && <p className="mt-2 text-xs text-muted-foreground">Only statuses this order can move to next are listed. Payment verification is done in Payments.</p>}</section>
        <section><h2 className="font-display font-medium">History and notes</h2>{order.order_status_events.length ? <ol className="mt-2 space-y-3">{[...order.order_status_events].sort((a, b) => compareTimestamps(a.created_at, b.created_at)).map((event) => <li key={event.id}><p>{adminOrderStatusLabel(event.status)}</p><time className="text-muted-foreground" dateTime={event.created_at}>{formatDateTimeOrFallback(event.created_at)}</time>{event.note && <p className="mt-1 break-words">{event.note}</p>}</li>)}</ol> : <p className="mt-2 text-muted-foreground">No history is recorded.</p>}
          <form className="mt-4" onSubmit={async (event) => { event.preventDefault(); if (!note.trim() || busy || !saveGuard.current.begin()) return; setBusy(true); setSaveError(null); try { await saveNote({ data: { id: order.id, status: order.status, note: note.trim() } }); setNote(""); await load(); } catch (error) { setSaveError({ target: "note", message: adminSafeErrorMessage(error, "Could not save the note. Please try again.") }); } finally { saveGuard.current.end(); setBusy(false); } }}><label htmlFor="admin-order-note">Add a note</label><textarea id="admin-order-note" maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); if (saveError?.target === "note") setSaveError(null); }} aria-invalid={saveError?.target === "note" ? true : undefined} aria-describedby={saveError?.target === "note" ? "admin-order-note-error" : undefined} className="mt-2 min-h-24 w-full rounded-md border border-input bg-card p-3 text-base" />{saveError?.target === "note" && <p id="admin-order-note-error" role="alert" className="mt-2 text-sm text-destructive">{saveError.message}</p>}<Button type="submit" disabled={busy || !note.trim()} className="mt-2 min-h-11">{busy ? "Saving" : "Save note"}</Button></form>
        </section>
      </div>}
    </SheetContent>
  </Sheet>;
}