import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AdminLoadError } from "@/components/admin/admin-load-error";
import { useAdminRetry, useFocusHeadingAfterRetry } from "@/components/admin/admin-retry";
import { Button } from "@/components/ui/button";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { supplierArchiveConfirmMessage } from "@/lib/admin-action-confirm";
import {
  archiveSupplier as archiveSupplierServer,
  listSuppliersAndEconomics as listSuppliersAndEconomicsServer,
  saveSupplier as saveSupplierServer,
  saveVariantUnitEconomics as saveVariantUnitEconomicsServer,
  type EconomicsVariantItem,
  type SupplierRow,
  type VariantUnitEconomicsRow,
} from "@/lib/admin.functions";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { formatAudGuide, formatMoney, formatNpr, NPR_PER_AUD_GUIDE } from "@/lib/format";
import {
  calculateVariantEconomics,
  ECONOMICS_CURRENCIES,
  SUPPLIER_REGION_FOCUSES,
  SUPPLIER_STATUSES,
  validateSupplierInput,
  validateUnitEconomicsInput,
  economicsSellPrices,
  type EconomicsCurrency,
  type MarginHealthStatus,
  type SupplierRegionFocus,
  type SupplierStatus,
} from "@/lib/unit-economics";

type EconomicsFilter = "all" | "missing" | "attention" | "healthy";

interface SupplierFormState {
  id: string | null;
  name: string;
  status: SupplierStatus;
  contactChannel: string;
  regionFocus: SupplierRegionFocus;
  settlementCurrency: EconomicsCurrency;
  leadTimeNote: string;
  notes: string;
}

interface EconomicsFormState {
  variantId: string;
  supplierId: string;
  supplierSku: string;
  costAmount: string;
  costCurrency: EconomicsCurrency;
  fxRateToNpr: string;
  fxBufferPct: string;
  paymentFeePct: string;
  fixedFeeNpr: string;
  notes: string;
}

const EMPTY_SUPPLIER_FORM: SupplierFormState = {
  id: null,
  name: "",
  status: "active",
  contactChannel: "",
  regionFocus: "both",
  settlementCurrency: "NPR",
  leadTimeNote: "",
  notes: "",
};

const REGION_LABELS: Record<SupplierRegionFocus, string> = {
  nepal: "Nepal",
  australia: "Australia",
  both: "Nepal + Australia",
};

const STATUS_BADGE: Record<SupplierStatus, string> = {
  active: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  paused: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  archived: "border-border bg-muted text-muted-foreground",
};

const MARGIN_BADGE: Record<MarginHealthStatus, { label: string; className: string }> = {
  healthy: {
    label: "Healthy",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  thin: {
    label: "Thin",
    className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  negative: {
    label: "Negative",
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  },
  missing: {
    label: "Missing",
    className: "border-border bg-muted text-muted-foreground",
  },
};

function formatNprAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Not set";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return sign + "Rs " + abs.toLocaleString("en-NP", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "N/A";
  return value.toFixed(1) + "%";
}

function parseNumberField(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export interface SuppliersEconomicsInitialData {
  suppliers: SupplierRow[];
  economics: VariantUnitEconomicsRow[];
  variants: EconomicsVariantItem[];
  tableReady: boolean;
}

export function SuppliersEconomicsPanel({
  initialData,
}: {
  initialData?: SuppliersEconomicsInitialData;
} = {}) {
  const loadAll = useServerFn(listSuppliersAndEconomicsServer);
  const saveSupplierFn = useServerFn(saveSupplierServer);
  const archiveSupplierFn = useServerFn(archiveSupplierServer);
  const saveEconomicsFn = useServerFn(saveVariantUnitEconomicsServer);

  const [suppliers, setSuppliers] = useState<SupplierRow[]>(initialData?.suppliers ?? []);
  const [economics, setEconomics] = useState<VariantUnitEconomicsRow[]>(initialData?.economics ?? []);
  const [variants, setVariants] = useState<EconomicsVariantItem[]>(initialData?.variants ?? []);
  const [tableReady, setTableReady] = useState<boolean>(initialData?.tableReady ?? true);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string>("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Synchronous locks: a rapid double-tap or Enter can submit twice before React disables the button.
  const supplierSaveGuard = useRef(createSubmissionGuard());
  const supplierArchiveGuard = useRef(createSubmissionGuard());
  const economicsSaveGuard = useRef(createSubmissionGuard());
  const [archivingSupplierId, setArchivingSupplierId] = useState<string | null>(null);
  const retry = useAdminRetry();
  useFocusHeadingAfterRetry(retry.outcome, headingRef);

  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [supplierForm, setSupplierForm] = useState<SupplierFormState>(EMPTY_SUPPLIER_FORM);
  const [supplierFormError, setSupplierFormError] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [economicsForm, setEconomicsForm] = useState<EconomicsFormState | null>(null);
  const [economicsFormError, setEconomicsFormError] = useState("");
  const [savingEconomics, setSavingEconomics] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<EconomicsFilter>("all");

  // A previous load error stays visible until a refresh succeeds, so the error banner and its Retry button
  // stay mounted while retrying.
  // Ignore responses from a refresh that a newer refresh has replaced.
  const refreshSeq = useRef(0);
  const refresh = useCallback(async (): Promise<boolean> => {
    const seq = ++refreshSeq.current;
    setLoading(true);
    try {
      const result = await loadAll();
      if (seq !== refreshSeq.current) return true;
      setSuppliers(result.suppliers);
      setEconomics(result.economics);
      setVariants(result.variants);
      setTableReady(result.tableReady);
      setError("");
      return true;
    } catch {
      if (seq !== refreshSeq.current) return true;
      setError("Could not load supplier register and unit economics. Please try again.");
      return false;
    } finally {
      if (seq === refreshSeq.current) setLoading(false);
    }
  }, [loadAll]);

  useEffect(() => {
    if (initialData) return;
    void refresh();
  }, [initialData, refresh]);

  const supplierById = useMemo(() => {
    const map = new Map<string, SupplierRow>();
    for (const s of suppliers) map.set(s.id, s);
    return map;
  }, [suppliers]);

  const economicsByVariantId = useMemo(() => {
    const map = new Map<string, VariantUnitEconomicsRow>();
    for (const row of economics) map.set(row.variant_id, row);
    return map;
  }, [economics]);

  const enrichedVariants = useMemo(() => {
    return variants.map((variant) => {
      const econ = economicsByVariantId.get(variant.id) ?? null;
      const { sellPriceNpr, sellPriceAud } = economicsSellPrices(variant.price_minor, variant.currency);
      const calc = calculateVariantEconomics({
        sellPriceNpr,
        sellPriceAud,
        costAmount: econ ? Number(econ.cost_amount) : null,
        costCurrency: (econ?.cost_currency as EconomicsCurrency | undefined) ?? "NPR",
        fxRateToNpr: econ ? Number(econ.fx_rate_to_npr) : 1,
        fxBufferPct: econ ? Number(econ.fx_buffer_pct) : 2,
        paymentFeePct: econ ? Number(econ.payment_fee_pct) : 0,
        fixedFeeNpr: econ ? Number(econ.fixed_fee_npr) : 0,
      });
      const supplier = econ?.supplier_id ? supplierById.get(econ.supplier_id) ?? null : null;
      return { variant, econ, calc, supplier };
    });
  }, [variants, economicsByVariantId, supplierById]);

  const counts = useMemo(() => {
    let healthy = 0;
    let thin = 0;
    let negative = 0;
    let missing = 0;
    for (const item of enrichedVariants) {
      if (item.calc.status === "healthy") healthy += 1;
      else if (item.calc.status === "thin") thin += 1;
      else if (item.calc.status === "negative") negative += 1;
      else missing += 1;
    }
    return { total: enrichedVariants.length, healthy, thin, negative, missing };
  }, [enrichedVariants]);

  const filteredVariants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedVariants.filter(({ variant, supplier, calc }) => {
      if (filter === "missing" && calc.status !== "missing") return false;
      if (filter === "attention" && calc.status !== "thin" && calc.status !== "negative") return false;
      if (filter === "healthy" && calc.status !== "healthy") return false;
      if (!q) return true;
      return (
        variant.product_name.toLowerCase().includes(q) ||
        variant.name.toLowerCase().includes(q) ||
        variant.sku.toLowerCase().includes(q) ||
        (supplier?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [enrichedVariants, filter, searchQuery]);

  const openNewSupplierForm = () => {
    setSupplierForm(EMPTY_SUPPLIER_FORM);
    setSupplierFormError("");
    setShowSupplierForm(true);
  };

  const openEditSupplierForm = (supplier: SupplierRow) => {
    setSupplierForm({
      id: supplier.id,
      name: supplier.name,
      status: (supplier.status as SupplierStatus) || "active",
      contactChannel: supplier.contact_channel ?? "",
      regionFocus: (supplier.region_focus as SupplierRegionFocus) || "both",
      settlementCurrency: (supplier.settlement_currency as EconomicsCurrency) || "NPR",
      leadTimeNote: supplier.lead_time_note ?? "",
      notes: supplier.notes ?? "",
    });
    setSupplierFormError("");
    setShowSupplierForm(true);
  };

  const handleSaveSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    if (supplierSaveGuard.current.pending()) return;
    setSupplierFormError("");

    const check = validateSupplierInput({
      id: supplierForm.id,
      name: supplierForm.name,
      status: supplierForm.status,
      contactChannel: supplierForm.contactChannel,
      regionFocus: supplierForm.regionFocus,
      settlementCurrency: supplierForm.settlementCurrency,
      leadTimeNote: supplierForm.leadTimeNote,
      requiresCustomerCredentials: false,
      notes: supplierForm.notes,
    });

    if (!check.ok) {
      setSupplierFormError(check.error);
      return;
    }

    if (!supplierSaveGuard.current.begin()) return;
    setSavingSupplier(true);
    try {
      const saved = await saveSupplierFn({
        data: {
          id: supplierForm.id,
          name: supplierForm.name,
          status: supplierForm.status,
          contactChannel: supplierForm.contactChannel || null,
          regionFocus: supplierForm.regionFocus,
          settlementCurrency: supplierForm.settlementCurrency,
          leadTimeNote: supplierForm.leadTimeNote || null,
          requiresCustomerCredentials: false,
          notes: supplierForm.notes || null,
        },
      });
      setSuppliers((prev) => {
        const exists = prev.some((row) => row.id === saved.id);
        return exists
          ? prev.map((row) => (row.id === saved.id ? saved : row))
          : [...prev, saved].sort((a, b) => a.name.localeCompare(b.name));
      });
      setShowSupplierForm(false);
      setSupplierForm(EMPTY_SUPPLIER_FORM);
      toast.success(supplierForm.id ? "Supplier updated." : "Supplier added.");
    } catch (err) {
      const msg = adminSafeErrorMessage(err, "Could not save supplier. Please try again.");
      setSupplierFormError(msg);
      toast.error(msg);
    } finally {
      supplierSaveGuard.current.end();
      setSavingSupplier(false);
    }
  };

  const handleArchiveSupplier = async (supplier: SupplierRow) => {
    if (supplierArchiveGuard.current.pending()) return;
    if (!window.confirm(supplierArchiveConfirmMessage(supplier.name))) return;
    if (!supplierArchiveGuard.current.begin()) return;
    setArchivingSupplierId(supplier.id);
    try {
      await archiveSupplierFn({ data: { id: supplier.id } });
      setSuppliers((prev) =>
        prev.map((row) => (row.id === supplier.id ? { ...row, status: "archived" } : row)),
      );
      toast.success("Supplier archived.");
    } catch (err) {
      const msg = adminSafeErrorMessage(err, "Could not archive supplier. Please try again.");
      toast.error(msg);
    } finally {
      supplierArchiveGuard.current.end();
      setArchivingSupplierId(null);
    }
  };

  const openEditEconomics = (variant: EconomicsVariantItem, econ: VariantUnitEconomicsRow | null) => {
    setEditingVariantId(variant.id);
    setEconomicsFormError("");
    setEconomicsForm({
      variantId: variant.id,
      supplierId: econ?.supplier_id ?? "",
      supplierSku: econ?.supplier_sku ?? "",
      costAmount: econ ? String(econ.cost_amount) : "",
      costCurrency: (econ?.cost_currency as EconomicsCurrency | undefined) ?? "NPR",
      fxRateToNpr: econ ? String(econ.fx_rate_to_npr) : "1",
      fxBufferPct: econ ? String(econ.fx_buffer_pct) : "2",
      paymentFeePct: econ ? String(econ.payment_fee_pct) : "0",
      fixedFeeNpr: econ ? String(econ.fixed_fee_npr) : "0",
      notes: econ?.notes ?? "",
    });
  };

  const livePreview = useMemo(() => {
    if (!economicsForm || !editingVariantId) return null;
    const variant = variants.find((v) => v.id === editingVariantId);
    if (!variant) return null;
    const costAmount = parseNumberField(economicsForm.costAmount, Number.NaN);
    const fxRateToNpr =
      economicsForm.costCurrency === "NPR" ? 1 : parseNumberField(economicsForm.fxRateToNpr, Number.NaN);
    // An empty FX buffer saves as the 2% default, so the preview uses the same default.
    const fxBufferPct = parseNumberField(economicsForm.fxBufferPct, 2);
    const paymentFeePct = parseNumberField(economicsForm.paymentFeePct, 0);
    const fixedFeeNpr = parseNumberField(economicsForm.fixedFeeNpr, 0);
    const { sellPriceNpr, sellPriceAud } = economicsSellPrices(variant.price_minor, variant.currency);

    return calculateVariantEconomics({
      sellPriceNpr,
      sellPriceAud,
      costAmount: Number.isFinite(costAmount) ? costAmount : null,
      costCurrency: economicsForm.costCurrency,
      fxRateToNpr: Number.isFinite(fxRateToNpr) && fxRateToNpr > 0 ? fxRateToNpr : 1,
      fxBufferPct: Number.isFinite(fxBufferPct) ? fxBufferPct : 0,
      paymentFeePct: Number.isFinite(paymentFeePct) ? paymentFeePct : 0,
      fixedFeeNpr: Number.isFinite(fixedFeeNpr) ? fixedFeeNpr : 0,
    });
  }, [economicsForm, editingVariantId, variants]);

  const handleSaveEconomics = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!economicsForm || economicsSaveGuard.current.pending()) return;
    setEconomicsFormError("");

    const costAmount = parseNumberField(economicsForm.costAmount, Number.NaN);
    const fxRateToNpr =
      economicsForm.costCurrency === "NPR" ? 1 : parseNumberField(economicsForm.fxRateToNpr, Number.NaN);
    const fxBufferPct = parseNumberField(economicsForm.fxBufferPct, 2);
    const paymentFeePct = parseNumberField(economicsForm.paymentFeePct, 0);
    const fixedFeeNpr = parseNumberField(economicsForm.fixedFeeNpr, 0);

    const check = validateUnitEconomicsInput({
      variantId: economicsForm.variantId,
      supplierId: economicsForm.supplierId || null,
      supplierSku: economicsForm.supplierSku || null,
      costAmount,
      costCurrency: economicsForm.costCurrency,
      fxRateToNpr,
      fxBufferPct,
      paymentFeePct,
      fixedFeeNpr,
      notes: economicsForm.notes || null,
    });

    if (!check.ok) {
      setEconomicsFormError(check.error);
      return;
    }

    if (!economicsSaveGuard.current.begin()) return;
    setSavingEconomics(true);
    try {
      const saved = await saveEconomicsFn({
        data: {
          variantId: economicsForm.variantId,
          supplierId: economicsForm.supplierId || null,
          supplierSku: economicsForm.supplierSku || null,
          costAmount: check.data.cost_amount,
          costCurrency: check.data.cost_currency,
          fxRateToNpr: check.data.fx_rate_to_npr,
          fxBufferPct: check.data.fx_buffer_pct,
          paymentFeePct: check.data.payment_fee_pct,
          fixedFeeNpr: check.data.fixed_fee_npr,
          notes: check.data.notes,
        },
      });
      setEconomics((prev) => {
        const exists = prev.some((row) => row.variant_id === saved.variant_id);
        return exists
          ? prev.map((row) => (row.variant_id === saved.variant_id ? saved : row))
          : [saved, ...prev];
      });
      setEditingVariantId(null);
      setEconomicsForm(null);
      toast.success("Unit economics saved.");
    } catch (err) {
      const msg = adminSafeErrorMessage(err, "Could not save unit economics. Please try again.");
      setEconomicsFormError(msg);
      toast.error(msg);
    } finally {
      economicsSaveGuard.current.end();
      setSavingEconomics(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-glass-border bg-glass-bg p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="font-display text-lg font-medium text-foreground focus:outline-none">
              Supplier register & unit economics
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Private admin-only sourcing costs, FX buffers, and margin checks. Never shown on public storefront pages.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={() => void refresh()}
              disabled={loading}
            >
              {loading ? "Refreshing..." : "Refresh"}
            </Button>
            {tableReady && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="min-h-11"
                onClick={openNewSupplierForm}
              >
                Add supplier
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
          Compliance rule: No password, OTP, or account-credential suppliers are allowed. Only register official or code-based digital suppliers.
        </div>

        {error && (
          <AdminLoadError message={error} retrying={retry.retrying} retryStatus={retry.status} onRetry={() => void retry.run(refresh)} statusId="admin-suppliers-retry-status" />
        )}
        {loading && !error && (
          <p role="status" className="mt-4 text-sm text-muted-foreground">Loading supplier register and unit economics.</p>
        )}

        {!loading && !tableReady && (
          <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Supplier register and unit economics are not yet enabled</p>
            <p className="mt-1 text-xs">
              Apply the supplier register and unit economics database migration to start recording private suppliers, sourcing costs, and FX buffers.
            </p>
          </div>
        )}

        {tableReady && showSupplierForm && (
          <form onSubmit={handleSaveSupplier} className="mt-4 space-y-3 rounded-lg border border-border bg-background/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-foreground">
                {supplierForm.id ? "Edit supplier" : "New supplier"}
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => setShowSupplierForm(false)}
              >
                Cancel
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="supplier-name" className="block text-xs font-medium text-foreground">
                  Supplier name *
                </label>
                <input
                  id="supplier-name"
                  type="text"
                  maxLength={120}
                  required
                  value={supplierForm.name}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Official Code Distributor"
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="min-w-0">
                <label htmlFor="supplier-status" className="block text-xs font-medium text-foreground">
                  Status
                </label>
                <select
                  id="supplier-status"
                  value={supplierForm.status}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, status: e.target.value as SupplierStatus }))}
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  {SUPPLIER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="supplier-region" className="block text-xs font-medium text-foreground">
                  Region focus
                </label>
                <select
                  id="supplier-region"
                  value={supplierForm.regionFocus}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, regionFocus: e.target.value as SupplierRegionFocus }))}
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  {SUPPLIER_REGION_FOCUSES.map((r) => (
                    <option key={r} value={r}>
                      {REGION_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="supplier-currency" className="block text-xs font-medium text-foreground">
                  Settlement currency
                </label>
                <select
                  id="supplier-currency"
                  value={supplierForm.settlementCurrency}
                  onChange={(e) =>
                    setSupplierForm((f) => ({ ...f, settlementCurrency: e.target.value as EconomicsCurrency }))
                  }
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  {ECONOMICS_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="supplier-contact" className="block text-xs font-medium text-foreground">
                  Contact channel (never store passwords or API keys)
                </label>
                <input
                  id="supplier-contact"
                  type="text"
                  maxLength={200}
                  value={supplierForm.contactChannel}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, contactChannel: e.target.value }))}
                  placeholder="WhatsApp, email, or partner portal name"
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="min-w-0">
                <label htmlFor="supplier-lead-time" className="block text-xs font-medium text-foreground">
                  Internal lead-time note
                </label>
                <input
                  id="supplier-lead-time"
                  type="text"
                  maxLength={200}
                  value={supplierForm.leadTimeNote}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, leadTimeNote: e.target.value }))}
                  placeholder="e.g. Same-day digital codes during business hours"
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label htmlFor="supplier-notes" className="block text-xs font-medium text-foreground">
                Internal notes
              </label>
              <textarea
                id="supplier-notes"
                rows={2}
                maxLength={1000}
                value={supplierForm.notes}
                onChange={(e) => setSupplierForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Settlement terms, minimum order, backup policy"
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </div>

            {supplierFormError && (
              <p role="alert" className="text-xs text-destructive">
                {supplierFormError}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" size="sm" className="min-h-11" disabled={savingSupplier}>
                {savingSupplier ? "Saving..." : supplierForm.id ? "Save supplier" : "Create supplier"}
              </Button>
            </div>
          </form>
        )}

        {tableReady && (
          <div className="mt-5">
            <h3 className="font-display text-sm font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Registered suppliers ({suppliers.length})
            </h3>
            {suppliers.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No suppliers registered yet. Add your first verified digital supplier above.
              </p>
            ) : (
              <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                {suppliers.map((supplier) => (
                  <li
                    key={supplier.id}
                    className="min-w-0 rounded-lg border border-border bg-background/60 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="break-words font-medium text-foreground">{supplier.name}</span>
                      <span
                        className={
                          "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium " +
                          (STATUS_BADGE[supplier.status as SupplierStatus] ?? STATUS_BADGE.archived)
                        }
                      >
                        {supplier.status}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>Region: {REGION_LABELS[supplier.region_focus as SupplierRegionFocus] ?? supplier.region_focus}</span>
                      <span>Settlement: {supplier.settlement_currency}</span>
                    </div>
                    {supplier.contact_channel && (
                      <p className="mt-1.5 break-words text-xs text-muted-foreground">
                        Contact: {supplier.contact_channel}
                      </p>
                    )}
                    {supplier.lead_time_note && (
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        Lead time: {supplier.lead_time_note}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 text-xs"
                        onClick={() => openEditSupplierForm(supplier)}
                      >
                        Edit
                      </Button>
                      {supplier.status !== "archived" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 text-xs"
                          disabled={archivingSupplierId !== null}
                          aria-busy={archivingSupplierId === supplier.id}
                          onClick={() => void handleArchiveSupplier(supplier)}
                        >
                          Archive
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {tableReady && (
        <section className="rounded-xl border border-glass-border bg-glass-bg p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-medium text-foreground">Variant unit economics</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Track sourcing cost, FX rate, FX buffer, payment fees, and net margin before expanding catalog availability.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-muted-foreground">Healthy (&gt;=10%)</p>
              <p className="mt-1 font-display text-xl font-semibold text-emerald-700 dark:text-emerald-300">
                {counts.healthy}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-muted-foreground">Thin (0% to &lt;10%)</p>
              <p className="mt-1 font-display text-xl font-semibold text-amber-700 dark:text-amber-300">
                {counts.thin}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-muted-foreground">Negative (&lt;0%)</p>
              <p className="mt-1 font-display text-xl font-semibold text-destructive">{counts.negative}</p>
            </div>
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-muted-foreground">Missing cost</p>
              <p className="mt-1 font-display text-xl font-semibold text-foreground">{counts.missing}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter variants by margin health">
              {(
                [
                  ["all", "All (" + counts.total + ")"],
                  ["missing", "Missing cost (" + counts.missing + ")"],
                  ["attention", "Thin / Negative (" + (counts.thin + counts.negative) + ")"],
                  ["healthy", "Healthy (" + counts.healthy + ")"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  variant={filter === key ? "primary" : "outline"}
                  size="sm"
                  className="min-h-11 text-xs"
                  onClick={() => setFilter(key)}
                >
                  {label}
                </Button>
              ))}
            </div>

            <div className="min-w-0 sm:w-64">
              <label htmlFor="economics-search" className="sr-only">
                Search variants
              </label>
              <input
                id="economics-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search product, variant, SKU..."
                className="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </div>
          </div>

          {filteredVariants.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No variants match the selected filter.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {filteredVariants.map(({ variant, econ, calc, supplier }) => {
                const badge = MARGIN_BADGE[calc.status];
                const isEditing = editingVariantId === variant.id && economicsForm !== null;
                // An AUD-priced variant is already in AUD, so it gets no converted AUD guide.
                const audGuide = variant.currency === "AUD" ? null : formatAudGuide(variant.price_minor);

                return (
                  <li
                    key={variant.id}
                    className="min-w-0 rounded-lg border border-border bg-background/60 p-3.5 sm:p-4"
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-words font-medium text-foreground">
                            {variant.product_name}
                          </span>
                          <span className="text-xs text-muted-foreground">({variant.name})</span>
                          <span
                            className={
                              "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium " +
                              badge.className
                            }
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                          SKU: {variant.sku} | Sell: {formatMoney(variant.price_minor, variant.currency)}
                          {audGuide ? " (" + audGuide + ")" : ""}
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 shrink-0 text-xs"
                        onClick={() =>
                          isEditing
                            ? (setEditingVariantId(null), setEconomicsForm(null))
                            : openEditEconomics(variant, econ)
                        }
                      >
                        {isEditing ? "Close" : econ ? "Edit economics" : "Set cost"}
                      </Button>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      <div>
                        <span className="block text-muted-foreground">Supplier</span>
                        <span className="font-medium text-foreground">
                          {supplier ? supplier.name : "Unassigned"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-muted-foreground">Sourcing cost</span>
                        <span className="font-medium text-foreground">
                          {econ
                            ? Number(econ.cost_amount).toFixed(2) +
                              " " +
                              econ.cost_currency +
                              (econ.cost_currency !== "NPR" ? " @ " + Number(econ.fx_rate_to_npr) : "")
                            : "Not set"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-muted-foreground">Total cost (NPR)</span>
                        <span className="font-medium text-foreground">
                          {formatNprAmount(calc.totalCostNpr)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-muted-foreground">Net margin</span>
                        <span
                          className={
                            "font-medium " +
                            (calc.status === "negative"
                              ? "text-destructive"
                              : calc.status === "healthy"
                                ? "text-emerald-700 dark:text-emerald-300"
                                : calc.status === "thin"
                                  ? "text-amber-700 dark:text-amber-300"
                                  : "text-muted-foreground")
                          }
                        >
                          {calc.netMarginNpr !== null
                            ? formatNprAmount(calc.netMarginNpr) + " (" + formatPct(calc.netMarginPct) + ")"
                            : "Missing"}
                        </span>
                      </div>
                    </div>

                    {econ && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        FX buffer: {Number(econ.fx_buffer_pct)}% | Payment fee: {Number(econ.payment_fee_pct)}% | Fixed fee: Rs{" "}
                        {Number(econ.fixed_fee_npr).toFixed(2)}
                        {calc.audSummary
                          ? " | AUD margin: A$" +
                            calc.audSummary.netMarginAud.toFixed(2) +
                            " (" +
                            formatPct(calc.audSummary.netMarginPct) +
                            ")"
                          : ""}
                      </p>
                    )}

                    {isEditing && economicsForm && (
                      <form
                        onSubmit={handleSaveEconomics}
                        className="mt-4 space-y-3 rounded-lg border border-border bg-muted/20 p-3.5"
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <div className="min-w-0">
                            <label htmlFor={"econ-supplier-" + variant.id} className="block text-xs font-medium text-foreground">
                              Supplier
                            </label>
                            <select
                              id={"econ-supplier-" + variant.id}
                              value={economicsForm.supplierId}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, supplierId: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            >
                              <option value="">Unassigned</option>
                              {suppliers.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.status})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-sku-" + variant.id} className="block text-xs font-medium text-foreground">
                              Supplier SKU
                            </label>
                            <input
                              id={"econ-sku-" + variant.id}
                              type="text"
                              maxLength={80}
                              value={economicsForm.supplierSku}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, supplierSku: e.target.value } : f))
                              }
                              placeholder="Optional code"
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-cost-" + variant.id} className="block text-xs font-medium text-foreground">
                              Cost amount *
                            </label>
                            <input
                              id={"econ-cost-" + variant.id}
                              type="number"
                              step="0.01"
                              min="0"
                              required
                              value={economicsForm.costAmount}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, costAmount: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-currency-" + variant.id} className="block text-xs font-medium text-foreground">
                              Cost currency
                            </label>
                            <select
                              id={"econ-currency-" + variant.id}
                              value={economicsForm.costCurrency}
                              onChange={(e) => {
                                const next = e.target.value as EconomicsCurrency;
                                setEconomicsForm((f) =>
                                  f
                                    ? {
                                        ...f,
                                        costCurrency: next,
                                        fxRateToNpr:
                                          next === "NPR"
                                            ? "1"
                                            : next === "AUD" && f.fxRateToNpr === "1"
                                              ? String(NPR_PER_AUD_GUIDE)
                                              : f.fxRateToNpr,
                                      }
                                    : f,
                                );
                              }}
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            >
                              {ECONOMICS_CURRENCIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-fx-" + variant.id} className="block text-xs font-medium text-foreground">
                              FX rate to NPR
                            </label>
                            <input
                              id={"econ-fx-" + variant.id}
                              type="number"
                              step="0.0001"
                              min="0.0001"
                              disabled={economicsForm.costCurrency === "NPR"}
                              value={economicsForm.costCurrency === "NPR" ? "1" : economicsForm.fxRateToNpr}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, fxRateToNpr: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-buffer-" + variant.id} className="block text-xs font-medium text-foreground">
                              FX buffer (%)
                            </label>
                            <input
                              id={"econ-buffer-" + variant.id}
                              type="number"
                              step="0.1"
                              min="0"
                              max="50"
                              value={economicsForm.fxBufferPct}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, fxBufferPct: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-payfee-" + variant.id} className="block text-xs font-medium text-foreground">
                              Payment fee (%)
                            </label>
                            <input
                              id={"econ-payfee-" + variant.id}
                              type="number"
                              step="0.1"
                              min="0"
                              max="50"
                              value={economicsForm.paymentFeePct}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, paymentFeePct: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-fixedfee-" + variant.id} className="block text-xs font-medium text-foreground">
                              Fixed fee (NPR)
                            </label>
                            <input
                              id={"econ-fixedfee-" + variant.id}
                              type="number"
                              step="0.01"
                              min="0"
                              value={economicsForm.fixedFeeNpr}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, fixedFeeNpr: e.target.value } : f))
                              }
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={"econ-notes-" + variant.id} className="block text-xs font-medium text-foreground">
                              Notes
                            </label>
                            <input
                              id={"econ-notes-" + variant.id}
                              type="text"
                              maxLength={500}
                              value={economicsForm.notes}
                              onChange={(e) =>
                                setEconomicsForm((f) => (f ? { ...f, notes: e.target.value } : f))
                              }
                              placeholder="Internal pricing note"
                              className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                            />
                          </div>
                        </div>

                        {livePreview && (
                          <div className="rounded-md border border-border bg-background/80 p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-foreground">Live margin preview</span>
                              <span
                                className={
                                  "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium " +
                                  MARGIN_BADGE[livePreview.status].className
                                }
                              >
                                {MARGIN_BADGE[livePreview.status].label}
                              </span>
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                              <div>
                                <span className="block text-muted-foreground">Base cost</span>
                                <span className="font-medium text-foreground">
                                  {formatNprAmount(livePreview.baseCostNpr)}
                                </span>
                              </div>
                              <div>
                                <span className="block text-muted-foreground">With FX buffer</span>
                                <span className="font-medium text-foreground">
                                  {formatNprAmount(livePreview.fxBufferedCostNpr)}
                                </span>
                              </div>
                              <div>
                                <span className="block text-muted-foreground">Total cost</span>
                                <span className="font-medium text-foreground">
                                  {formatNprAmount(livePreview.totalCostNpr)}
                                </span>
                              </div>
                              <div>
                                <span className="block text-muted-foreground">Net margin</span>
                                <span className="font-medium text-foreground">
                                  {livePreview.netMarginNpr !== null
                                    ? formatNprAmount(livePreview.netMarginNpr) +
                                      " (" +
                                      formatPct(livePreview.netMarginPct) +
                                      ")"
                                    : "Enter cost"}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        {economicsFormError && (
                          <p role="alert" className="text-xs text-destructive">
                            {economicsFormError}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            className="min-h-11"
                            disabled={savingEconomics}
                          >
                            {savingEconomics ? "Saving..." : "Save unit economics"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            onClick={() => {
                              setEditingVariantId(null);
                              setEconomicsForm(null);
                            }}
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
        </section>
      )}
    </div>
  );
}
