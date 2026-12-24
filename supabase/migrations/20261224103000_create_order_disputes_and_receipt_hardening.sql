-- Additive, idempotent migration for order disputes, refunds, and receipt hardening.
-- Safe to run multiple times without modifying existing rows.

CREATE TABLE IF NOT EXISTS public.order_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  dispute_type text NOT NULL CHECK (
    dispute_type IN ('refund_request', 'wrong_delivery', 'payment_issue', 'duplicate_charge', 'other')
  ),
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'investigating', 'resolved_refunded', 'resolved_fulfilled', 'rejected', 'closed')
  ),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 5),
  resolution_note text NULL,
  refund_reference text NULL,
  refund_amount numeric(12, 2) NULL CHECK (refund_amount IS NULL OR refund_amount >= 0),
  refund_currency text NULL CHECK (refund_currency IS NULL OR refund_currency IN ('NPR', 'AUD', 'USD')),
  opened_by_user_id uuid NULL,
  resolved_by_user_id uuid NULL,
  resolved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_disputes_order_created
  ON public.order_disputes (order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_disputes_status_created
  ON public.order_disputes (status, created_at DESC);

CREATE OR REPLACE FUNCTION public.touch_order_disputes_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_disputes_updated_at ON public.order_disputes;
CREATE TRIGGER trg_order_disputes_updated_at
  BEFORE UPDATE ON public.order_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_order_disputes_updated_at();

ALTER TABLE public.order_disputes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.order_disputes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.order_disputes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.order_disputes TO service_role;

DROP POLICY IF EXISTS "Admins and order owners can view order disputes" ON public.order_disputes;
CREATE POLICY "Admins and order owners can view order disputes"
  ON public.order_disputes
  FOR SELECT
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_disputes.order_id
        AND o.user_id = auth.uid()
    )
  );
