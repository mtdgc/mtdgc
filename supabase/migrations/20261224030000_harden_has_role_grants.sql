-- Harden public.has_role(uuid, public.app_role).
--
-- Finding: has_role is SECURITY DEFINER, accepts an arbitrary _user_id, and
-- supabase/cutover/0011_harden_grants.sql grants EXECUTE to anon, authenticated
-- and service_role. Any anonymous or signed-in client can therefore call
-- rpc("has_role", { _user_id: <any uuid>, _role: "admin" }) and learn whether
-- that user is an admin (role-membership disclosure).
--
-- Fix (not yet applied to production):
--   1. Re-create has_role with the same signature, LANGUAGE sql, STABLE,
--      SECURITY DEFINER and SET search_path = public, but make API callers
--      (JWT role anon / authenticated) only able to check their own id
--      (_user_id = auth.uid()). Calls about any other id return false.
--      Trusted callers keep the full arbitrary-id lookup: service_role
--      requests, and direct database sessions with no JWT role claim
--      (postgres, supabase_admin, migrations, pg_cron).
--   2. Four public read policies apply TO anon, authenticated and call
--      has_role, so revoking anon EXECUTE on its own makes anonymous catalog
--      and review reads fail with "permission denied for function has_role"
--      (verified on a local PostgreSQL 17 copy of the repo schema). Split
--      those four policies so anon gets an equivalent policy that does not
--      call has_role (anon has auth.uid() = NULL, so has_role(NULL, 'admin')
--      was always false for anon), and authenticated keeps the original
--      predicate unchanged.
--   3. Revoke EXECUTE from PUBLIC and anon; keep it for authenticated (needed
--      by RLS policies and by the admin self-check rpc) and service_role.
--
-- Rollback: re-apply the original definition from
-- drizzle/migrations/0000_create_mtdgc_commerce_core.sql and the grants from
-- supabase/cutover/0011_harden_grants.sql, then drop the four "* anon read"
-- policies and restore the four original read policies TO anon, authenticated.

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    -- No JWT role claim: direct database session (postgres / supabase_admin / jobs).
    WHEN auth.role() IS NULL THEN EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
    )
    -- service_role keeps full lookup for any _user_id.
    WHEN auth.role() = 'service_role' THEN EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
    )
    -- anon / authenticated API callers may only ask about themselves.
    WHEN _user_id = auth.uid() THEN EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
    )
    ELSE false
  END
$$;

-- Public catalog/review reads: anon no longer needs EXECUTE on has_role.
DROP POLICY IF EXISTS "Published categories read" ON public.categories;
CREATE POLICY "Published categories read" ON public.categories
  FOR SELECT TO authenticated
  USING (is_published OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Published categories anon read" ON public.categories;
CREATE POLICY "Published categories anon read" ON public.categories
  FOR SELECT TO anon
  USING (is_published);

DROP POLICY IF EXISTS "Published products read" ON public.products;
CREATE POLICY "Published products read" ON public.products
  FOR SELECT TO authenticated
  USING (is_published OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Published products anon read" ON public.products;
CREATE POLICY "Published products anon read" ON public.products
  FOR SELECT TO anon
  USING (is_published);

DROP POLICY IF EXISTS "Published variants read" ON public.product_variants;
CREATE POLICY "Published variants read" ON public.product_variants
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_variants.product_id AND (p.is_published OR public.has_role(auth.uid(), 'admin'::public.app_role))));
DROP POLICY IF EXISTS "Published variants anon read" ON public.product_variants;
CREATE POLICY "Published variants anon read" ON public.product_variants
  FOR SELECT TO anon
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_variants.product_id AND p.is_published));

DROP POLICY IF EXISTS "Approved reviews read" ON public.reviews;
CREATE POLICY "Approved reviews read" ON public.reviews
  FOR SELECT TO authenticated
  USING (is_approved OR user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Approved reviews anon read" ON public.reviews;
CREATE POLICY "Approved reviews anon read" ON public.reviews
  FOR SELECT TO anon
  USING (is_approved);

REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
