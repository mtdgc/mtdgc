import { NPR_PER_AUD_GUIDE } from "@/lib/format";
import { roundMoney2 } from "@/lib/money";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import { RAW_TEXT_SLACK, sanitizeCustomerText } from "@/lib/customer-text";
import { priceMinorInNprEquivalent } from "@/lib/product-availability";

export const SUPPLIER_STATUSES = ["active", "paused", "archived"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_REGION_FOCUSES = ["nepal", "australia", "both"] as const;
export type SupplierRegionFocus = (typeof SUPPLIER_REGION_FOCUSES)[number];

export const ECONOMICS_CURRENCIES = ["NPR", "AUD", "USD"] as const;
export type EconomicsCurrency = (typeof ECONOMICS_CURRENCIES)[number];

export const MARGIN_HEALTH_STATUSES = ["healthy", "thin", "negative", "missing"] as const;
export type MarginHealthStatus = (typeof MARGIN_HEALTH_STATUSES)[number];

export const SUPPLIER_CREDENTIALS_ERROR =
  "Suppliers requiring customer passwords, OTPs, or account credentials cannot be registered.";

export interface VariantEconomicsInput {
  sellPriceNpr: number;
  sellPriceAud?: number | null;
  costAmount: number | null | undefined;
  costCurrency: EconomicsCurrency;
  fxRateToNpr: number;
  fxBufferPct: number;
  paymentFeePct: number;
  fixedFeeNpr: number;
  audToNprRate?: number | null;
}

export interface AudMarginSummary {
  sellPriceAud: number;
  audToNprRate: number;
  sellEquivalentNpr: number;
  netMarginNpr: number;
  netMarginAud: number;
  netMarginPct: number | null;
}

export interface VariantEconomicsResult {
  status: MarginHealthStatus;
  sellPriceNpr: number;
  baseCostNpr: number | null;
  fxBufferedCostNpr: number | null;
  paymentFeeNpr: number | null;
  fixedFeeNpr: number | null;
  totalCostNpr: number | null;
  netMarginNpr: number | null;
  netMarginPct: number | null;
  audSummary: AudMarginSummary | null;
}

function round2(value: number): number {
  return roundMoney2(value);
}

export function calculateVariantEconomics(input: VariantEconomicsInput): VariantEconomicsResult {
  const sellPriceNpr = Number.isFinite(input.sellPriceNpr) ? round2(Math.max(0, input.sellPriceNpr)) : 0;

  if (
    input.costAmount === null ||
    input.costAmount === undefined ||
    !Number.isFinite(input.costAmount) ||
    input.costAmount < 0
  ) {
    return {
      status: "missing",
      sellPriceNpr,
      baseCostNpr: null,
      fxBufferedCostNpr: null,
      paymentFeeNpr: null,
      fixedFeeNpr: null,
      totalCostNpr: null,
      netMarginNpr: null,
      netMarginPct: null,
      audSummary: null,
    };
  }

  const effectiveFx = input.costCurrency === "NPR" ? 1 : input.fxRateToNpr;
  const fxRate = Number.isFinite(effectiveFx) && effectiveFx > 0 ? effectiveFx : 1;
  const fxBufferPct = Number.isFinite(input.fxBufferPct) && input.fxBufferPct >= 0 ? input.fxBufferPct : 0;
  const paymentFeePct = Number.isFinite(input.paymentFeePct) && input.paymentFeePct >= 0 ? input.paymentFeePct : 0;
  const fixedFeeNpr = Number.isFinite(input.fixedFeeNpr) && input.fixedFeeNpr >= 0 ? round2(input.fixedFeeNpr) : 0;

  const baseCostNpr = round2(input.costAmount * fxRate);
  const fxBufferedCostNpr = round2(baseCostNpr * (1 + fxBufferPct / 100));
  const paymentFeeNpr = round2(sellPriceNpr * (paymentFeePct / 100));
  const totalCostNpr = round2(fxBufferedCostNpr + paymentFeeNpr + fixedFeeNpr);
  const netMarginNpr = round2(sellPriceNpr - totalCostNpr);
  const netMarginPct = sellPriceNpr > 0 ? round2((netMarginNpr / sellPriceNpr) * 100) : null;

  let status: MarginHealthStatus;
  if (netMarginNpr < 0) {
    status = "negative";
  } else if (netMarginPct !== null && netMarginPct >= 10) {
    status = "healthy";
  } else {
    status = "thin";
  }

  let audSummary: AudMarginSummary | null = null;
  if (typeof input.sellPriceAud === "number" && Number.isFinite(input.sellPriceAud) && input.sellPriceAud > 0) {
    const rate =
      typeof input.audToNprRate === "number" && Number.isFinite(input.audToNprRate) && input.audToNprRate > 0
        ? input.audToNprRate
        : input.costCurrency === "AUD" && fxRate > 0
          ? fxRate
          : NPR_PER_AUD_GUIDE;
    const sellPriceAud = round2(input.sellPriceAud);
    const sellEquivalentNpr = round2(sellPriceAud * rate);
    const audPaymentFeeNpr = round2(sellEquivalentNpr * (paymentFeePct / 100));
    const audTotalCostNpr = round2(fxBufferedCostNpr + audPaymentFeeNpr + fixedFeeNpr);
    const audNetMarginNpr = round2(sellEquivalentNpr - audTotalCostNpr);
    const audNetMarginAud = round2(audNetMarginNpr / rate);
    const audNetMarginPct = sellEquivalentNpr > 0 ? round2((audNetMarginNpr / sellEquivalentNpr) * 100) : null;

    audSummary = {
      sellPriceAud,
      audToNprRate: rate,
      sellEquivalentNpr,
      netMarginNpr: audNetMarginNpr,
      netMarginAud: audNetMarginAud,
      netMarginPct: audNetMarginPct,
    };
  }

  const audValues = audSummary
    ? [audSummary.sellPriceAud, audSummary.sellEquivalentNpr, audSummary.netMarginNpr, audSummary.netMarginAud, audSummary.netMarginPct ?? 0]
    : [];
  const overflowed = [sellPriceNpr, baseCostNpr, fxBufferedCostNpr, paymentFeeNpr, fixedFeeNpr, totalCostNpr, netMarginNpr, netMarginPct ?? 0, ...audValues]
    .some((value) => !Number.isFinite(value));
  if (overflowed) {
    // Extreme inputs (for example an unbounded preview value) can overflow to Infinity or NaN.
    // Report the cost as missing instead of showing Infinity, NaN, or a misleading margin status.
    return {
      status: "missing",
      sellPriceNpr: Number.isFinite(sellPriceNpr) ? sellPriceNpr : 0,
      baseCostNpr: null,
      fxBufferedCostNpr: null,
      paymentFeeNpr: null,
      fixedFeeNpr: null,
      totalCostNpr: null,
      netMarginNpr: null,
      netMarginPct: null,
      audSummary: null,
    };
  }

  return {
    status,
    sellPriceNpr,
    baseCostNpr,
    fxBufferedCostNpr,
    paymentFeeNpr,
    fixedFeeNpr,
    totalCostNpr,
    netMarginNpr,
    netMarginPct,
    audSummary,
  };
}

export interface SupplierInput {
  id?: string | null | undefined;
  name: string;
  status: SupplierStatus;
  contactChannel?: string | null | undefined;
  regionFocus: SupplierRegionFocus;
  settlementCurrency: EconomicsCurrency;
  leadTimeNote?: string | null | undefined;
  requiresCustomerCredentials?: boolean | undefined;
  notes?: string | null | undefined;
}

export interface NormalizedSupplierInput {
  id?: string;
  name: string;
  status: SupplierStatus;
  contact_channel: string | null;
  region_focus: SupplierRegionFocus;
  settlement_currency: EconomicsCurrency;
  lead_time_note: string | null;
  requires_customer_credentials: false;
  notes: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OptionalText = { ok: true; value: string | null } | { ok: false };

/**
 * Cleans optional admin text like the server does (invisible/control characters removed, trimmed) and
 * rejects text over the stored limit instead of silently cutting it, so the form can show the problem.
 */
function normalizeOptionalText(value: string | null | undefined, maxLen: number, options: { multiline?: boolean } = {}): OptionalText {
  if (typeof value !== "string") return { ok: true, value: null };
  if (value.length > maxLen + RAW_TEXT_SLACK) return { ok: false };
  const cleaned = sanitizeCustomerText(value, options);
  if (cleaned.length > maxLen) return { ok: false };
  return { ok: true, value: cleaned || null };
}

/**
 * Sell prices for unit-economics margin maths. NPR options use their NPR price, with the converted AUD
 * amount alongside. AUD-priced options are stored in AUD cents, so their NPR sell price is the NPR
 * equivalent at the reading rate and the AUD sell price is the stored AUD amount itself.
 */
export function economicsSellPrices(priceMinor: number, currency: string | null | undefined): { sellPriceNpr: number; sellPriceAud: number | null } {
  const minor = Number.isFinite(priceMinor) ? priceMinor : 0;
  if (currency === "AUD") {
    const sellPriceAud = minor / 100;
    return { sellPriceNpr: priceMinorInNprEquivalent(minor, "AUD") / 100, sellPriceAud: sellPriceAud > 0 ? sellPriceAud : null };
  }
  const sellPriceNpr = minor / 100;
  return { sellPriceNpr, sellPriceAud: sellPriceNpr > 0 ? sellPriceNpr / NPR_PER_AUD_GUIDE : null };
}

export function validateSupplierInput(
  input: SupplierInput,
): { ok: true; data: NormalizedSupplierInput } | { ok: false; error: string } {
  if (input.requiresCustomerCredentials === true) {
    return { ok: false, error: SUPPLIER_CREDENTIALS_ERROR };
  }

  const nameRaw = typeof input.name === "string" ? input.name : "";
  const name = sanitizeCustomerText(nameRaw);
  if (name.length < 2 || name.length > 120 || nameRaw.length > 120 + RAW_TEXT_SLACK) {
    return { ok: false, error: "Supplier name must be between 2 and 120 characters." };
  }

  if (!SUPPLIER_STATUSES.includes(input.status)) {
    return { ok: false, error: "Supplier status must be active, paused, or archived." };
  }

  if (!SUPPLIER_REGION_FOCUSES.includes(input.regionFocus)) {
    return { ok: false, error: "Region focus must be nepal, australia, or both." };
  }

  if (!ECONOMICS_CURRENCIES.includes(input.settlementCurrency)) {
    return { ok: false, error: "Settlement currency must be NPR, AUD, or USD." };
  }

  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : undefined;
  if (id && !UUID_PATTERN.test(id)) {
    return { ok: false, error: "Supplier ID must be a valid UUID." };
  }

  const contactChannelResult = normalizeOptionalText(input.contactChannel, 200);
  if (!contactChannelResult.ok) return { ok: false, error: "Contact channel must be 200 characters or fewer." };
  const leadTimeResult = normalizeOptionalText(input.leadTimeNote, 200, { multiline: true });
  if (!leadTimeResult.ok) return { ok: false, error: "Lead-time note must be 200 characters or fewer." };
  const notesResult = normalizeOptionalText(input.notes, 1000, { multiline: true });
  if (!notesResult.ok) return { ok: false, error: "Notes must be 1000 characters or fewer." };
  const contactChannel = contactChannelResult.value;
  const leadTimeNote = leadTimeResult.value;
  const notes = notesResult.value;

  const unsafeField = findUnsafeCustomerRequirement([name, contactChannel, leadTimeNote, notes].filter((v): v is string => typeof v === "string"));
  if (unsafeField) {
    return { ok: false, error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE };
  }

  return {
    ok: true,
    data: {
      ...(id ? { id } : {}),
      name,
      status: input.status,
      contact_channel: contactChannel,
      region_focus: input.regionFocus,
      settlement_currency: input.settlementCurrency,
      lead_time_note: leadTimeNote,
      requires_customer_credentials: false,
      notes,
    },
  };
}

export interface UnitEconomicsSaveInput {
  variantId: string;
  supplierId?: string | null | undefined;
  supplierSku?: string | null | undefined;
  costAmount: number;
  costCurrency: EconomicsCurrency;
  fxRateToNpr: number;
  fxBufferPct: number;
  paymentFeePct: number;
  fixedFeeNpr: number;
  notes?: string | null | undefined;
}

export interface NormalizedUnitEconomicsInput {
  variant_id: string;
  supplier_id: string | null;
  supplier_sku: string | null;
  cost_amount: number;
  cost_currency: EconomicsCurrency;
  fx_rate_to_npr: number;
  fx_buffer_pct: number;
  payment_fee_pct: number;
  fixed_fee_npr: number;
  notes: string | null;
}

export function validateUnitEconomicsInput(
  input: UnitEconomicsSaveInput,
): { ok: true; data: NormalizedUnitEconomicsInput } | { ok: false; error: string } {
  const variantId = typeof input.variantId === "string" ? input.variantId.trim() : "";
  if (!UUID_PATTERN.test(variantId)) {
    return { ok: false, error: "Variant ID must be a valid UUID." };
  }

  const supplierIdRaw = typeof input.supplierId === "string" ? input.supplierId.trim() : "";
  const supplierId = supplierIdRaw || null;
  if (supplierId && !UUID_PATTERN.test(supplierId)) {
    return { ok: false, error: "Supplier ID must be a valid UUID." };
  }

  if (!ECONOMICS_CURRENCIES.includes(input.costCurrency)) {
    return { ok: false, error: "Cost currency must be NPR, AUD, or USD." };
  }

  if (typeof input.costAmount !== "number" || !Number.isFinite(input.costAmount) || input.costAmount < 0 || input.costAmount > 100_000_000) {
    return { ok: false, error: "Cost amount must be a non-negative number." };
  }

  const fxRateToNpr = input.costCurrency === "NPR" ? 1 : input.fxRateToNpr;
  if (typeof fxRateToNpr !== "number" || !Number.isFinite(fxRateToNpr) || fxRateToNpr <= 0 || fxRateToNpr > 100_000) {
    return { ok: false, error: "FX rate to NPR must be greater than zero." };
  }

  if (typeof input.fxBufferPct !== "number" || !Number.isFinite(input.fxBufferPct) || input.fxBufferPct < 0 || input.fxBufferPct > 50) {
    return { ok: false, error: "FX buffer percentage must be between 0 and 50." };
  }

  if (typeof input.paymentFeePct !== "number" || !Number.isFinite(input.paymentFeePct) || input.paymentFeePct < 0 || input.paymentFeePct > 50) {
    return { ok: false, error: "Payment fee percentage must be between 0 and 50." };
  }

  if (typeof input.fixedFeeNpr !== "number" || !Number.isFinite(input.fixedFeeNpr) || input.fixedFeeNpr < 0 || input.fixedFeeNpr > 10_000_000) {
    return { ok: false, error: "Fixed fee in NPR must be a non-negative number." };
  }

  const supplierSkuResult = normalizeOptionalText(input.supplierSku, 80);
  if (!supplierSkuResult.ok) return { ok: false, error: "Supplier SKU must be 80 characters or fewer." };
  const notesResult = normalizeOptionalText(input.notes, 500, { multiline: true });
  if (!notesResult.ok) return { ok: false, error: "Notes must be 500 characters or fewer." };
  const supplierSku = supplierSkuResult.value;
  const notes = notesResult.value;
  const unsafeField = findUnsafeCustomerRequirement([supplierSku, notes].filter((v): v is string => typeof v === "string"));
  if (unsafeField) {
    return { ok: false, error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE };
  }

  return {
    ok: true,
    data: {
      variant_id: variantId,
      supplier_id: supplierId,
      supplier_sku: supplierSku,
      cost_amount: round2(input.costAmount),
      cost_currency: input.costCurrency,
      fx_rate_to_npr: Math.round((fxRateToNpr + Number.EPSILON) * 10000) / 10000,
      fx_buffer_pct: round2(input.fxBufferPct),
      payment_fee_pct: round2(input.paymentFeePct),
      fixed_fee_npr: round2(input.fixedFeeNpr),
      notes,
    },
  };
}

export function isMissingEconomicsTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  if (code === "42P01" || code === "PGRST205") return true;

  const text = [err.message, err.details, err.hint]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  if (!/(?:suppliers|variant_unit_economics)/i.test(text)) return false;

  return (
    /does not exist/i.test(text) ||
    /could not find the table/i.test(text) ||
    /schema cache/i.test(text)
  );
}
