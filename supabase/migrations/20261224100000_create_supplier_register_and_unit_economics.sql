-- Private admin-only supplier register and per-variant unit economics.
-- Safe to run repeatedly (idempotent).

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) >= 2),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  contact_channel text NULL,
  region_focus text NOT NULL DEFAULT 'both' CHECK (region_focus IN ('nepal', 'australia', 'both')),
  settlement_currency text NOT NULL DEFAULT 'NPR' CHECK (settlement_currency IN ('NPR', 'AUD', 'USD')),
  lead_time_note text NULL,
  requires_customer_credentials boolean NOT NULL DEFAULT false CHECK (requires_customer_credentials = false),
  notes text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.variant_unit_economics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL UNIQUE REFERENCES public.product_variants(id) ON DELETE CASCADE,
  supplier_id uuid NULL REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_sku text NULL,
  cost_amount numeric(12,2) NOT NULL CHECK (cost_amount >= 0),
  cost_currency text NOT NULL DEFAULT 'NPR' CHECK (cost_currency IN ('NPR', 'AUD', 'USD')),
  fx_rate_to_npr numeric(12,4) NOT NULL DEFAULT 1.0000 CHECK (fx_rate_to_npr > 0),
  fx_buffer_pct numeric(5,2) NOT NULL DEFAULT 2.00 CHECK (fx_buffer_pct >= 0 AND fx_buffer_pct <= 50),
  payment_fee_pct numeric(5,2) NOT NULL DEFAULT 0.00 CHECK (payment_fee_pct >= 0 AND payment_fee_pct <= 50),
  fixed_fee_npr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (fixed_fee_npr >= 0),
  notes text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_status_name
  ON public.suppliers (status, name);

CREATE INDEX IF NOT EXISTS idx_variant_unit_economics_supplier_id
  ON public.variant_unit_economics (supplier_id);

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.variant_unit_economics ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.suppliers FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.suppliers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.suppliers TO service_role;

REVOKE ALL ON TABLE public.variant_unit_economics FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.variant_unit_economics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.variant_unit_economics TO service_role;

DROP POLICY IF EXISTS "Admins can view suppliers" ON public.suppliers;
CREATE POLICY "Admins can view suppliers"
  ON public.suppliers
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can view variant unit economics" ON public.variant_unit_economics;
CREATE POLICY "Admins can view variant unit economics"
  ON public.variant_unit_economics
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
