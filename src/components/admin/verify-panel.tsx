import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { AdminLoadError } from "@/components/admin/admin-load-error";
import { useAdminRetry, useFocusHeadingAfterRetry } from "@/components/admin/admin-retry";
import { Button } from "@/components/ui/button";
import { getPaymentProofUrl, listPaymentsToVerify, reviewPayment } from "@/lib/admin.functions";
import { formatMoney } from "@/lib/format";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { DUPLICATE_REFERENCE_ERROR } from "@/lib/payment-verification";
import { SafeImage } from "@/components/safe-image";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { paymentRejectConfirmMessage } from "@/lib/admin-action-confirm";
import { formatDateTimeOrFallback } from "@/lib/datetime";

type Row = {
  id: string;
  order_number: string;
  currency?: string | null;
  total_minor: number;
  updated_at: string;
  proof: { id: string; transaction_ref: string; created_at: string; duplicateReference: boolean } | null;
};

export function VerifyPanel() {
  const listFn = useServerFn(listPaymentsToVerify);
  const urlFn = useServerFn(getPaymentProofUrl);
  const reviewFn = useServerFn(reviewPayment);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [askNew, setAskNew] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled buttons.
  const decideGuard = useRef(createSubmissionGuard());
  const retry = useAdminRetry();
  useFocusHeadingAfterRetry(retry.outcome, headingRef);

  // Returns true when the list loaded. A previous load error stays visible until a load succeeds, so the
  // error banner and its Retry button stay mounted while retrying.
  const load = useCallback(async (): Promise<boolean> => {
    try {
      setRows((await listFn()) as Row[]);
      setError("");
      setLoadFailed(false);
      return true;
    } catch {
      setError("Could not load payments to verify. Please try again.");
      setLoadFailed(true);
      return false;
    }
  }, [listFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (proofId: string) => {
    try {
      const { url } = await urlFn({ data: { proofId } });
      setUrls((u) => ({ ...u, [proofId]: url }));
    } catch {
      setError("Could not open the screenshot.");
    }
  };

  const decide = async (proofId: string, decision: "verify" | "reject", orderNumber: string) => {
    if (decideGuard.current.pending()) return;
    const note = notes[proofId]?.trim();
    if (decision === "reject" && !note) {
      setError("Add a note before rejecting a payment.");
      return;
    }
    // Rejecting changes the customer's order, so a stray tap on a phone must not reject it.
    if (decision === "reject" && !window.confirm(paymentRejectConfirmMessage(orderNumber, !!askNew[proofId]))) return;
    if (!decideGuard.current.begin()) return;
    setBusy(proofId);
    setError("");
    setLoadFailed(false);
    try {
      await reviewFn({ data: { proofId, decision, note: note || undefined, askNewProof: !!askNew[proofId] } });
      await load();
    } catch (e) {
      setError(adminSafeErrorMessage(e, "Could not save the decision. Please try again."));
    } finally {
      decideGuard.current.end();
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="verify-title">
      <h2 ref={headingRef} tabIndex={-1} id="verify-title" className="font-display text-lg font-medium focus:outline-none">Payments to verify</h2>
      {error && (loadFailed ? (
        <AdminLoadError message={error} retrying={retry.retrying} retryStatus={retry.status} onRetry={() => void retry.run(load)} statusId="admin-verify-retry-status" className="mt-2" />
      ) : <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>)}
      {rows === null ? (
        !loadFailed && <p role="status" className="mt-3 text-sm text-muted-foreground">Loading payments.</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No payments are waiting for verification.</p>
      ) : (
        <ul className="mt-3 grid gap-3">
          {rows.map((row) => (
            <li key={row.id} className="min-w-0 rounded-lg border border-glass-border bg-glass-bg p-3">
              <div className="flex flex-wrap justify-between gap-2 font-display text-sm">
                <strong>{row.order_number}</strong>
                <span>{formatMoney(row.total_minor, row.currency)}</span>
              </div>
              {row.proof ? (
                <>
                  {row.proof.duplicateReference && <p role="alert" className="mt-2 break-words text-sm text-destructive">{DUPLICATE_REFERENCE_ERROR}</p>}
                  <p className="mt-1 break-words text-xs text-muted-foreground">
                    Reference {row.proof.transaction_ref} · Submitted {formatDateTimeOrFallback(row.proof.created_at)}
                  </p>
                  {urls[row.proof.id] ? (
                    <a href={urls[row.proof.id]} target="_blank" rel="noopener noreferrer" className="mt-2 block">
                      <SafeImage src={urls[row.proof.id] ?? ""} alt={`Payment screenshot for ${row.order_number}`} width={480} height={480} loading="lazy" decoding="async" className="max-h-72 w-full rounded-md object-contain" fallback={<span role="status" className="block rounded-md border border-border p-3 text-sm text-muted-foreground">The screenshot could not be displayed here. Open the link to view it.</span>} />
                    </a>
                  ) : (
                    <Button variant="outline" size="sm" className="mt-2 min-h-11" onClick={() => { if (row.proof) void open(row.proof.id); }}>View screenshot</Button>
                  )}
                  <label className="mt-3 block text-xs text-muted-foreground" htmlFor={`note-${row.proof.id}`}>Note (required to reject)</label>
                  <textarea id={`note-${row.proof.id}`} rows={2} maxLength={500} value={notes[row.proof.id] ?? ""} onChange={(e) => { const proof = row.proof; if (proof) setNotes((n) => ({ ...n, [proof.id]: e.target.value })); }} className="mt-1 min-h-11 w-full rounded-md border border-input bg-card p-2 text-base" />
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" checked={!!askNew[row.proof.id]} onChange={(e) => { const proof = row.proof; if (proof) setAskNew((a) => ({ ...a, [proof.id]: e.target.checked })); }} />
                    Ask for a new proof
                  </label>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <Button className="min-h-11" disabled={busy === row.proof.id || row.proof.duplicateReference} onClick={() => { if (row.proof) void decide(row.proof.id, "verify", row.order_number); }}>Verify payment</Button>
                    <Button className="min-h-11" variant="outline" disabled={busy === row.proof.id} onClick={() => { if (row.proof) void decide(row.proof.id, "reject", row.order_number); }}>Reject</Button>
                  </div>
                </>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">No proof file found for this order.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
