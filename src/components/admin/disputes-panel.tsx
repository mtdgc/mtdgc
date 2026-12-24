import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AdminLoadError } from "@/components/admin/admin-load-error";
import { useAdminRetry, useFocusHeadingAfterRetry } from "@/components/admin/admin-retry";
import { Button } from "@/components/ui/button";
import { createSubmissionGuard } from "@/lib/submission-guard";
import {
  createOrderDispute as createOrderDisputeServer,
  listOrderDisputes as listOrderDisputesServer,
  updateOrderDispute as updateOrderDisputeServer,
  type DisputeOrderOption,
  type OrderDisputeRow,
} from "@/lib/admin.functions";
import { filterDisputesByStatus } from "@/lib/admin-list-filters";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { MAX_DISPUTE_REFUND_AMOUNT } from "@/lib/server-input-validation";
import { formatMoney } from "@/lib/format";
import { adminOrderStatusLabel } from "@/lib/order-transitions";
import {
  DISPUTE_CURRENCIES,
  DISPUTE_STATUS_LABELS,
  DISPUTE_STATUSES,
  DISPUTE_TYPE_LABELS,
  DISPUTE_TYPES,
  getAllowedDisputeTransitions,
  validateDisputeInput,
  type DisputeCurrency,
  type DisputeStatus,
  type DisputeType,
} from "@/lib/order-tracking";

type StatusFilter = "all" | DisputeStatus;

interface NewDisputeFormState {
  orderId: string;
  disputeType: DisputeType;
  reason: string;
  refundAmount: string;
  refundCurrency: "" | DisputeCurrency;
  refundReference: string;
}

interface EditDisputeFormState {
  id: string;
  status: DisputeStatus;
  resolutionNote: string;
  refundAmount: string;
  refundCurrency: "" | DisputeCurrency;
  refundReference: string;
}

const EMPTY_NEW_FORM: NewDisputeFormState = {
  orderId: "",
  disputeType: "refund_request",
  reason: "",
  refundAmount: "",
  refundCurrency: "",
  refundReference: "",
};

function statusBadgeClass(status: DisputeStatus): string {
  if (status === "open") return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  if (status === "investigating") return "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300";
  if (status === "resolved_refunded" || status === "resolved_fulfilled") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "rejected") return "border-destructive/30 bg-destructive/10 text-destructive";
  return "border-border bg-muted text-muted-foreground";
}

function parseOptionalAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export interface DisputesPanelInitialData {
  tableReady: boolean;
  disputes: OrderDisputeRow[];
  orders: DisputeOrderOption[];
}

export function DisputesPanel({ initialData }: { initialData?: DisputesPanelInitialData } = {}) {
  const listDisputesFn = useServerFn(listOrderDisputesServer);
  const createDisputeFn = useServerFn(createOrderDisputeServer);
  const updateDisputeFn = useServerFn(updateOrderDisputeServer);

  const [tableReady, setTableReady] = useState(initialData ? initialData.tableReady : true);
  const [disputes, setDisputes] = useState<OrderDisputeRow[]>(initialData?.disputes ?? []);
  const [orders, setOrders] = useState<DisputeOrderOption[]>(initialData?.orders ?? []);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = useAdminRetry();
  useFocusHeadingAfterRetry(retry.outcome, headingRef);

  const [newForm, setNewForm] = useState<NewDisputeFormState>(EMPTY_NEW_FORM);
  const [newFormError, setNewFormError] = useState("");
  const [creating, setCreating] = useState(false);
  // Synchronous locks: a rapid double-tap or Enter can submit twice before React disables the button.
  const createGuard = useRef(createSubmissionGuard());
  const editGuard = useRef(createSubmissionGuard());

  const [editing, setEditing] = useState<EditDisputeFormState | null>(null);
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Returns true when the disputes loaded. A previous load error stays visible until a load succeeds,
  // so the error banner and its Retry button stay mounted while retrying.
  // Ignore responses from a load that a newer refresh has replaced.
  const loadSeq = useRef(0);
  const loadDisputes = useCallback(async (): Promise<boolean> => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const res = await listDisputesFn({ data: {} });
      if (seq !== loadSeq.current) return true;
      setTableReady(res.tableReady);
      setDisputes(res.disputes);
      setOrders(res.orders);
      setError("");
      return true;
    } catch (err) {
      if (seq !== loadSeq.current) return true;
      setError(adminSafeErrorMessage(err, "Could not load disputes. Please try again."));
      return false;
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [listDisputesFn]);

  useEffect(() => {
    if (initialData) return;
    void loadDisputes();
  }, [initialData, loadDisputes]);

  const filteredDisputes = useMemo(() => {
    return filterDisputesByStatus(disputes, statusFilter, DISPUTE_STATUSES);
  }, [disputes, statusFilter]);

  const openCount = useMemo(
    () => disputes.filter((row) => row.status === "open" || row.status === "investigating").length,
    [disputes],
  );

  async function handleCreateDispute(event: React.FormEvent) {
    event.preventDefault();
    if (createGuard.current.pending()) return;
    setNewFormError("");
    if (!newForm.orderId) {
      setNewFormError("Select an order to link this dispute to.");
      return;
    }
    const refundAmount = parseOptionalAmount(newForm.refundAmount);
    const validation = validateDisputeInput({
      disputeType: newForm.disputeType,
      reason: newForm.reason,
      status: "open",
      refundAmount,
      refundCurrency: newForm.refundCurrency || null,
      refundReference: newForm.refundReference || null,
    });
    if (!validation.ok) {
      setNewFormError(validation.error);
      return;
    }
    if (!createGuard.current.begin()) return;
    setCreating(true);
    try {
      const created = await createDisputeFn({
        data: {
          order_id: newForm.orderId,
          dispute_type: validation.value.disputeType,
          reason: validation.value.reason,
          refund_amount: validation.value.refundAmount,
          refund_currency: validation.value.refundCurrency,
          refund_reference: validation.value.refundReference,
        },
      });
      setDisputes((prev) => [created, ...prev]);
      setNewForm(EMPTY_NEW_FORM);
      toast.success("Dispute recorded.");
    } catch (err) {
      const msg = adminSafeErrorMessage(err, "Could not record dispute. Please try again.");
      setNewFormError(msg);
      toast.error(msg);
    } finally {
      createGuard.current.end();
      setCreating(false);
    }
  }

  function startEdit(row: OrderDisputeRow) {
    setEditError("");
    setEditing({
      id: row.id,
      status: row.status,
      resolutionNote: row.resolution_note ?? "",
      refundAmount: row.refund_amount !== null ? String(row.refund_amount) : "",
      refundCurrency: row.refund_currency ?? "",
      refundReference: row.refund_reference ?? "",
    });
  }

  async function handleSaveEdit(event: React.FormEvent, row: OrderDisputeRow) {
    event.preventDefault();
    if (!editing || editGuard.current.pending()) return;
    setEditError("");
    const refundAmount = parseOptionalAmount(editing.refundAmount);
    const validation = validateDisputeInput({
      disputeType: row.dispute_type,
      reason: row.reason,
      status: editing.status,
      resolutionNote: editing.resolutionNote || null,
      refundAmount,
      refundCurrency: editing.refundCurrency || null,
      refundReference: editing.refundReference || null,
    });
    if (!validation.ok) {
      setEditError(validation.error);
      return;
    }
    if (!editGuard.current.begin()) return;
    setSavingEdit(true);
    try {
      const updated = await updateDisputeFn({
        data: {
          id: row.id,
          status: validation.value.status,
          resolution_note: validation.value.resolutionNote,
          refund_amount: validation.value.refundAmount,
          refund_currency: validation.value.refundCurrency,
          refund_reference: validation.value.refundReference,
        },
      });
      setDisputes((prev) =>
        prev.map((item) =>
          item.id === row.id
            ? {
                ...item,
                ...updated,
                order_number: item.order_number,
                order_status: item.order_status,
                order_currency: item.order_currency,
                order_total_minor: item.order_total_minor,
              }
            : item,
        ),
      );
      setEditing(null);
      toast.success("Dispute updated.");
    } catch (err) {
      const msg = adminSafeErrorMessage(err, "Could not update dispute. Please try again.");
      setEditError(msg);
      toast.error(msg);
    } finally {
      editGuard.current.end();
      setSavingEdit(false);
    }
  }

  return (
    <section aria-labelledby="disputes-heading" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 ref={headingRef} tabIndex={-1} id="disputes-heading" className="font-display text-xl font-medium focus:outline-none">
            Disputes &amp; refunds
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Track refund requests, payment issues, and delivery disputes linked to recorded orders. All changes are audited.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 w-full sm:w-auto"
          disabled={loading}
          onClick={() => void loadDisputes()}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      </div>

      {!tableReady && (
        <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
          <p className="font-display font-medium">Disputes table is not yet migrated on this database.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Apply migration 20261224103000_create_order_disputes_and_receipt_hardening.sql to enable dispute and refund tracking.
          </p>
        </div>
      )}

      {error && (
        <AdminLoadError message={error} retrying={retry.retrying} retryStatus={retry.status} onRetry={() => void retry.run(loadDisputes)} statusId="admin-disputes-retry-status" className="" />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Total disputes</p>
          <p className="mt-1 font-display text-2xl font-semibold">{disputes.length}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Active cases</p>
          <p className="mt-1 font-display text-2xl font-semibold">{openCount}</p>
        </div>
        <div className="col-span-2 rounded-xl border border-border bg-card p-3.5 sm:col-span-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Orders available</p>
          <p className="mt-1 font-display text-2xl font-semibold">{orders.length}</p>
        </div>
      </div>

      <form onSubmit={(e) => void handleCreateDispute(e)} className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div>
          <h3 className="font-display text-base font-medium">Open new dispute or refund case</h3>
          <p className="text-xs text-muted-foreground">
            Never record customer passwords, PINs, or OTPs in dispute notes.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="dispute-order-id" className="block font-display text-xs font-medium">
              Order
            </label>
            <select
              id="dispute-order-id"
              value={newForm.orderId}
              onChange={(e) => setNewForm((prev) => ({ ...prev, orderId: e.target.value }))}
              disabled={!tableReady || creating}
              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Select an order</option>
              {orders.map((order) => (
                <option key={order.id} value={order.id}>
                  {order.order_number} ({adminOrderStatusLabel(order.status)}, {formatMoney(order.total_minor, order.currency)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dispute-type" className="block font-display text-xs font-medium">
              Dispute type
            </label>
            <select
              id="dispute-type"
              value={newForm.disputeType}
              onChange={(e) => setNewForm((prev) => ({ ...prev, disputeType: e.target.value as DisputeType }))}
              disabled={!tableReady || creating}
              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {DISPUTE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {DISPUTE_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="dispute-reason" className="block font-display text-xs font-medium">
            Reason
          </label>
          <textarea
            id="dispute-reason"
            rows={3}
            maxLength={1000}
            value={newForm.reason}
            onChange={(e) => setNewForm((prev) => ({ ...prev, reason: e.target.value }))}
            disabled={!tableReady || creating}
            placeholder="Describe the refund request, payment mismatch, or delivery issue (minimum 5 characters)."
            className="mt-1 w-full rounded-md border border-input bg-background p-3 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="dispute-refund-amount" className="block font-display text-xs font-medium">
              Refund amount (optional)
            </label>
            <input
              id="dispute-refund-amount"
              type="number"
              step="0.01"
              min="0"
              max={MAX_DISPUTE_REFUND_AMOUNT}
              value={newForm.refundAmount}
              onChange={(e) => setNewForm((prev) => ({ ...prev, refundAmount: e.target.value }))}
              disabled={!tableReady || creating}
              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="dispute-refund-currency" className="block font-display text-xs font-medium">
              Refund currency
            </label>
            <select
              id="dispute-refund-currency"
              value={newForm.refundCurrency}
              onChange={(e) => setNewForm((prev) => ({ ...prev, refundCurrency: e.target.value as "" | DisputeCurrency }))}
              disabled={!tableReady || creating}
              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">None</option>
              {DISPUTE_CURRENCIES.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dispute-refund-ref" className="block font-display text-xs font-medium">
              Refund reference (optional)
            </label>
            <input
              id="dispute-refund-ref"
              type="text"
              maxLength={120}
              value={newForm.refundReference}
              onChange={(e) => setNewForm((prev) => ({ ...prev, refundReference: e.target.value }))}
              disabled={!tableReady || creating}
              placeholder="Bank or transfer reference"
              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>
        </div>

        {newFormError && (
          <p role="alert" className="text-xs text-destructive">
            {newFormError}
          </p>
        )}

        <Button type="submit" disabled={!tableReady || creating} className="min-h-11 w-full sm:w-auto">
          {creating ? "Recording..." : "Open dispute case"}
        </Button>
      </form>

      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter disputes by status">
          {(["all", ...DISPUTE_STATUSES] as const).map((status) => (
            <Button
              key={status}
              type="button"
              size="sm"
              variant={statusFilter === status ? "primary" : "outline"}
              className="min-h-11 text-xs"
              onClick={() => setStatusFilter(status)}
            >
              {status === "all" ? "All" : DISPUTE_STATUS_LABELS[status]}
            </Button>
          ))}
        </div>

        {loading ? (
          <p role="status" className="text-sm text-muted-foreground">Loading disputes...</p>
        ) : filteredDisputes.length === 0 ? (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            {disputes.length === 0 && statusFilter === "all"
              ? "No disputes are recorded yet."
              : "No disputes match the selected filter."}
          </p>
        ) : (
          <ul className="space-y-3">
            {filteredDisputes.map((row) => {
              const isEditing = editing?.id === row.id;
              const allowedNext = getAllowedDisputeTransitions(row.status);
              return (
                <li key={row.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium text-foreground">
                          {row.order_number ?? row.order_id}
                        </span>
                        <span className={"rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] " + statusBadgeClass(row.status)}>
                          {DISPUTE_STATUS_LABELS[row.status]}
                        </span>
                        <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                          {DISPUTE_TYPE_LABELS[row.dispute_type]}
                        </span>
                      </div>
                      <p className="mt-2 break-words text-sm text-foreground">{row.reason}</p>
                      {row.resolution_note && (
                        <p className="mt-1 break-words text-xs text-muted-foreground">
                          Resolution: {row.resolution_note}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        {row.refund_amount !== null && (
                          <span>
                            Refund: {row.refund_amount.toFixed(2)} {row.refund_currency ?? ""}
                          </span>
                        )}
                        {row.refund_reference && <span className="font-mono">Ref: {row.refund_reference}</span>}
                        <span>Opened: {new Date(row.created_at).toLocaleString("en-NP")}</span>
                      </div>
                    </div>

                    {!isEditing && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 shrink-0"
                        onClick={() => startEdit(row)}
                      >
                        Update case
                      </Button>
                    )}
                  </div>

                  {isEditing && editing && (
                    <form
                      onSubmit={(e) => void handleSaveEdit(e, row)}
                      className="mt-4 space-y-3 border-t border-border pt-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor={"edit-status-" + row.id} className="block font-display text-xs font-medium">
                            Status
                          </label>
                          <select
                            id={"edit-status-" + row.id}
                            value={editing.status}
                            onChange={(e) => setEditing({ ...editing, status: e.target.value as DisputeStatus })}
                            className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                          >
                            {allowedNext.map((statusOption) => (
                              <option key={statusOption} value={statusOption}>
                                {DISPUTE_STATUS_LABELS[statusOption]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label htmlFor={"edit-ref-" + row.id} className="block font-display text-xs font-medium">
                            Refund reference
                          </label>
                          <input
                            id={"edit-ref-" + row.id}
                            type="text"
                            maxLength={120}
                            value={editing.refundReference}
                            onChange={(e) => setEditing({ ...editing, refundReference: e.target.value })}
                            className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor={"edit-amount-" + row.id} className="block font-display text-xs font-medium">
                            Refund amount
                          </label>
                          <input
                            id={"edit-amount-" + row.id}
                            type="number"
                            step="0.01"
                            min="0"
                            max={MAX_DISPUTE_REFUND_AMOUNT}
                            value={editing.refundAmount}
                            onChange={(e) => setEditing({ ...editing, refundAmount: e.target.value })}
                            className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                          />
                        </div>

                        <div>
                          <label htmlFor={"edit-currency-" + row.id} className="block font-display text-xs font-medium">
                            Refund currency
                          </label>
                          <select
                            id={"edit-currency-" + row.id}
                            value={editing.refundCurrency}
                            onChange={(e) => setEditing({ ...editing, refundCurrency: e.target.value as "" | DisputeCurrency })}
                            className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                          >
                            <option value="">None</option>
                            {DISPUTE_CURRENCIES.map((currency) => (
                              <option key={currency} value={currency}>
                                {currency}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label htmlFor={"edit-note-" + row.id} className="block font-display text-xs font-medium">
                          Resolution note
                        </label>
                        <textarea
                          id={"edit-note-" + row.id}
                          rows={2}
                          maxLength={1000}
                          value={editing.resolutionNote}
                          onChange={(e) => setEditing({ ...editing, resolutionNote: e.target.value })}
                          className="mt-1 w-full rounded-md border border-input bg-background p-3 text-sm"
                        />
                      </div>

                      {editError && (
                        <p role="alert" className="text-xs text-destructive">
                          {editError}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" size="sm" disabled={savingEdit} className="min-h-11">
                          {savingEdit ? "Saving..." : "Save update"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={() => setEditing(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
