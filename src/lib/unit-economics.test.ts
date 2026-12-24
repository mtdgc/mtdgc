import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  calculateVariantEconomics,
  isMissingEconomicsTableError,
  SUPPLIER_CREDENTIALS_ERROR,
  validateSupplierInput,
  validateUnitEconomicsInput,
} from "./unit-economics";

const SAMPLE_UUID = "11111111-1111-4111-8111-111111111111";
const SAMPLE_SUPPLIER_UUID = "22222222-2222-4222-8222-222222222222";

describe("calculateVariantEconomics", () => {
  test("computes NPR cost with FX buffer, payment fee, and fixed fee for healthy margin", () => {
    const res = calculateVariantEconomics({
      sellPriceNpr: 2000,
      costAmount: 1500,
      costCurrency: "NPR",
      fxRateToNpr: 999, // ignored for NPR
      fxBufferPct: 2,
      paymentFeePct: 1.5,
      fixedFeeNpr: 20,
    });

    assert.equal(res.baseCostNpr, 1500);
    assert.equal(res.fxBufferedCostNpr, 1530);
    assert.equal(res.paymentFeeNpr, 30);
    assert.equal(res.fixedFeeNpr, 20);
    assert.equal(res.totalCostNpr, 1580);
    assert.equal(res.netMarginNpr, 420);
    assert.equal(res.netMarginPct, 21);
    assert.equal(res.status, "healthy");
  });

  test("converts USD cost via fxRateToNpr and classifies thin margin (0% to <10%)", () => {
    const res = calculateVariantEconomics({
      sellPriceNpr: 1500,
      costAmount: 10,
      costCurrency: "USD",
      fxRateToNpr: 135,
      fxBufferPct: 2,
      paymentFeePct: 1,
      fixedFeeNpr: 10,
    });

    assert.equal(res.baseCostNpr, 1350);
    assert.equal(res.fxBufferedCostNpr, 1377);
    assert.equal(res.paymentFeeNpr, 15);
    assert.equal(res.totalCostNpr, 1402);
    assert.equal(res.netMarginNpr, 98);
    assert.equal(res.netMarginPct, 6.53);
    assert.equal(res.status, "thin");
  });

  test("converts AUD cost and computes AUD margin summary when sellPriceAud is provided", () => {
    const res = calculateVariantEconomics({
      sellPriceNpr: 2250,
      sellPriceAud: 25,
      costAmount: 18,
      costCurrency: "AUD",
      fxRateToNpr: 90,
      fxBufferPct: 2,
      paymentFeePct: 0,
      fixedFeeNpr: 0,
    });

    assert.equal(res.baseCostNpr, 1620);
    assert.equal(res.fxBufferedCostNpr, 1652.4);
    assert.equal(res.totalCostNpr, 1652.4);
    assert.equal(res.netMarginNpr, 597.6);
    assert.equal(res.status, "healthy");
    assert.ok(res.audSummary);
    assert.equal(res.audSummary.sellPriceAud, 25);
    assert.equal(res.audSummary.audToNprRate, 90);
    assert.equal(res.audSummary.netMarginAud, 6.64);
    assert.equal(res.audSummary.netMarginPct, 26.56);
  });

  test("flags negative margin when total cost exceeds sell price", () => {
    const res = calculateVariantEconomics({
      sellPriceNpr: 1000,
      costAmount: 980,
      costCurrency: "NPR",
      fxRateToNpr: 1,
      fxBufferPct: 3,
      paymentFeePct: 2,
      fixedFeeNpr: 15,
    });

    assert.equal(res.status, "negative");
    assert.ok(res.netMarginNpr !== null && res.netMarginNpr < 0);
    assert.ok(res.netMarginPct !== null && res.netMarginPct < 0);
  });

  test("returns missing status when no cost is recorded and handles zero sell price cleanly", () => {
    const missing = calculateVariantEconomics({
      sellPriceNpr: 1000,
      costAmount: null,
      costCurrency: "NPR",
      fxRateToNpr: 1,
      fxBufferPct: 2,
      paymentFeePct: 0,
      fixedFeeNpr: 0,
    });
    assert.equal(missing.status, "missing");
    assert.equal(missing.totalCostNpr, null);
    assert.equal(missing.netMarginNpr, null);

    const zeroSell = calculateVariantEconomics({
      sellPriceNpr: 0,
      costAmount: 0,
      costCurrency: "NPR",
      fxRateToNpr: 1,
      fxBufferPct: 0,
      paymentFeePct: 0,
      fixedFeeNpr: 0,
    });
    assert.equal(zeroSell.netMarginPct, null);
    assert.equal(zeroSell.status, "thin");
  });
});

describe("validateSupplierInput", () => {
  test("accepts valid digital code supplier", () => {
    const res = validateSupplierInput({
      name: "  Official Gift Card Distributor  ",
      status: "active",
      contactChannel: "partner@distributor.example",
      regionFocus: "both",
      settlementCurrency: "USD",
      leadTimeNote: "Same-day digital codes",
      requiresCustomerCredentials: false,
      notes: "Invoice settled weekly",
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.name, "Official Gift Card Distributor");
      assert.equal(res.data.requires_customer_credentials, false);
      assert.equal(res.data.settlement_currency, "USD");
    }
  });

  test("rejects suppliers with requiresCustomerCredentials = true", () => {
    const res = validateSupplierInput({
      name: "Account Login Vendor",
      status: "active",
      regionFocus: "nepal",
      settlementCurrency: "NPR",
      requiresCustomerCredentials: true,
    });

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error, SUPPLIER_CREDENTIALS_ERROR);
    }
  });

  test("rejects password/OTP wording in supplier notes or contact channel", () => {
    const res = validateSupplierInput({
      name: "Quick Vendor",
      status: "active",
      contactChannel: "WhatsApp",
      regionFocus: "nepal",
      settlementCurrency: "NPR",
      requiresCustomerCredentials: false,
      notes: "Ask customer for OTP and password before top-up",
    });

    assert.equal(res.ok, false);
  });

  test("rejects short supplier name", () => {
    const res = validateSupplierInput({
      name: "A",
      status: "active",
      regionFocus: "both",
      settlementCurrency: "NPR",
    });

    assert.equal(res.ok, false);
  });
});

describe("validateUnitEconomicsInput", () => {
  test("accepts valid economics and normalizes NPR fx rate to 1", () => {
    const res = validateUnitEconomicsInput({
      variantId: SAMPLE_UUID,
      supplierId: SAMPLE_SUPPLIER_UUID,
      supplierSku: "SUP-100",
      costAmount: 1200.5,
      costCurrency: "NPR",
      fxRateToNpr: 135,
      fxBufferPct: 2.5,
      paymentFeePct: 1,
      fixedFeeNpr: 10,
      notes: "Standard tier",
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.fx_rate_to_npr, 1);
      assert.equal(res.data.cost_amount, 1200.5);
    }
  });

  test("rejects negative cost, zero FX rate for USD, out-of-range buffer, and credential text", () => {
    assert.equal(
      validateUnitEconomicsInput({
        variantId: SAMPLE_UUID,
        costAmount: -1,
        costCurrency: "NPR",
        fxRateToNpr: 1,
        fxBufferPct: 2,
        paymentFeePct: 0,
        fixedFeeNpr: 0,
      }).ok,
      false,
    );

    assert.equal(
      validateUnitEconomicsInput({
        variantId: SAMPLE_UUID,
        costAmount: 10,
        costCurrency: "USD",
        fxRateToNpr: 0,
        fxBufferPct: 2,
        paymentFeePct: 0,
        fixedFeeNpr: 0,
      }).ok,
      false,
    );

    assert.equal(
      validateUnitEconomicsInput({
        variantId: SAMPLE_UUID,
        costAmount: 10,
        costCurrency: "AUD",
        fxRateToNpr: 90,
        fxBufferPct: 55,
        paymentFeePct: 0,
        fixedFeeNpr: 0,
      }).ok,
      false,
    );

    assert.equal(
      validateUnitEconomicsInput({
        variantId: SAMPLE_UUID,
        costAmount: 10,
        costCurrency: "NPR",
        fxRateToNpr: 1,
        fxBufferPct: 2,
        paymentFeePct: 0,
        fixedFeeNpr: 0,
        notes: "Needs customer password",
      }).ok,
      false,
    );
  });
});

describe("isMissingEconomicsTableError & SQL migration contract", () => {
  test("detects PostgreSQL 42P01 and PostgREST PGRST205 missing table errors", () => {
    assert.equal(isMissingEconomicsTableError({ code: "42P01", message: "relation does not exist" }), true);
    assert.equal(isMissingEconomicsTableError({ code: "PGRST205", message: "table not in schema cache" }), true);
    assert.equal(
      isMissingEconomicsTableError({ message: "Could not find the table 'public.suppliers' in the schema cache" }),
      true,
    );
    assert.equal(
      isMissingEconomicsTableError({ message: "relation public.variant_unit_economics does not exist" }),
      true,
    );
    assert.equal(isMissingEconomicsTableError({ code: "23505", message: "duplicate key" }), false);
    assert.equal(isMissingEconomicsTableError(null), false);
  });

  test("migration enforces admin-only RLS, revokes anon access, and blocks credential suppliers", () => {
    const sql = readFileSync(
      new URL("../../supabase/migrations/20261224100000_create_supplier_register_and_unit_economics.sql", import.meta.url),
      "utf8",
    );

    assert.match(sql, /CREATE TABLE IF NOT EXISTS public.suppliers/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public.variant_unit_economics/);
    assert.equal(sql.includes("CHECK (requires_customer_credentials = false)"), true);
    assert.match(sql, /ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /ALTER TABLE public.variant_unit_economics ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /REVOKE ALL ON TABLE public.suppliers FROM PUBLIC, anon, authenticated, service_role/);
    assert.match(sql, /REVOKE ALL ON TABLE public.variant_unit_economics FROM PUBLIC, anon, authenticated, service_role/);
    assert.match(sql, /GRANT SELECT ON TABLE public.suppliers TO authenticated/);
    assert.match(sql, /GRANT SELECT ON TABLE public.variant_unit_economics TO authenticated/);
    assert.equal(sql.includes("USING (public.has_role(auth.uid(), 'admin'))"), true);
    assert.equal(sql.includes("\u2014"), false, "Migration SQL must not contain em dashes");
  });
});
