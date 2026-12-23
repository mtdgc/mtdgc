import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const hardening = readFileSync(
  "supabase/migrations/20261224030000_harden_has_role_grants.sql",
  "utf8",
);
const grantCutover = readFileSync("supabase/cutover/0011_harden_grants.sql", "utf8");
const adminFunctions = readFileSync("src/lib/admin.functions.ts", "utf8");
const adminRoute = readFileSync("src/routes/_authenticated/admin.tsx", "utf8");

const sql = hardening.replace(/--[^\n]*/g, "");

function functionBody(): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.has_role");
  assert.notEqual(start, -1, "hardening migration must redefine public.has_role");
  const end = sql.indexOf("$$;", start);
  assert.notEqual(end, -1, "has_role definition must terminate");
  return sql.slice(start, end + 3);
}

describe("has_role security hardening migration contract", () => {
  test("the earlier cutover grants anon EXECUTE, which this migration removes", () => {
    assert.ok(
      grantCutover.includes(
        "GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO anon, authenticated, service_role",
      ),
    );
    assert.ok(
      sql.includes("REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC"),
    );
    assert.ok(
      sql.includes("REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM anon"),
    );
    assert.ok(!/GRANT EXECUTE ON FUNCTION public\.has_role\([^)]*\) TO [^;]*\banon\b/i.test(sql));
  });

  test("authenticated and service_role keep EXECUTE for RLS policies and the admin self-check", () => {
    assert.ok(
      sql.includes(
        "GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role",
      ),
    );
  });

  test("has_role keeps its signature, SQL language, STABLE, SECURITY DEFINER and fixed search_path", () => {
    const body = functionBody();
    assert.ok(body.includes("public.has_role(_user_id uuid, _role public.app_role)"));
    assert.ok(body.includes("RETURNS boolean"));
    assert.ok(body.includes("LANGUAGE sql"));
    assert.ok(/\bSTABLE\b/.test(body));
    assert.ok(body.includes("SECURITY DEFINER"));
    assert.ok(body.includes("SET search_path = public"));
  });

  test("API callers can only check their own id while trusted callers keep full lookup", () => {
    const body = functionBody();
    assert.ok(body.includes("WHEN auth.role() IS NULL THEN EXISTS"));
    assert.ok(body.includes("WHEN auth.role() = 'service_role' THEN EXISTS"));
    assert.ok(body.includes("WHEN _user_id = auth.uid() THEN EXISTS"));
    assert.ok(/ELSE false\s*END/.test(body));
    // The self-only branch must come after the trusted-caller branches.
    assert.ok(body.indexOf("auth.role() = 'service_role'") < body.indexOf("_user_id = auth.uid()"));
  });

  test("anon read policies are split so anon never needs EXECUTE on has_role", () => {
    const splits: Array<[string, string, string]> = [
      ["public.categories", "Published categories read", "Published categories anon read"],
      ["public.products", "Published products read", "Published products anon read"],
      ["public.product_variants", "Published variants read", "Published variants anon read"],
      ["public.reviews", "Approved reviews read", "Approved reviews anon read"],
    ];
    for (const [table, authenticatedPolicy, anonPolicy] of splits) {
      const authStart = sql.indexOf(`CREATE POLICY "${authenticatedPolicy}"`);
      const anonStart = sql.indexOf(`CREATE POLICY "${anonPolicy}"`);
      assert.notEqual(authStart, -1, `${authenticatedPolicy} must be recreated`);
      assert.notEqual(anonStart, -1, `${anonPolicy} must be created`);
      const authPolicy = sql.slice(authStart, sql.indexOf(";", authStart));
      const anon = sql.slice(anonStart, sql.indexOf(";", anonStart));
      assert.ok(authPolicy.includes(`ON ${table}`), `${authenticatedPolicy} must target ${table}`);
      assert.ok(authPolicy.includes("FOR SELECT TO authenticated"));
      assert.ok(authPolicy.includes("public.has_role(auth.uid(), 'admin'::public.app_role)"));
      assert.ok(anon.includes(`ON ${table}`), `${anonPolicy} must target ${table}`);
      assert.ok(anon.includes("FOR SELECT TO anon"));
      assert.ok(!anon.includes("has_role"), `${anonPolicy} must not call has_role`);
      assert.ok(!anon.includes("authenticated"), `${anonPolicy} must apply to anon only`);
    }
    assert.ok(
      sql.includes("USING (is_approved);"),
      "anon reviews must stay limited to approved reviews",
    );
  });

  test("no other dependent policy is dropped or rewritten", () => {
    const dropped = [...sql.matchAll(/DROP POLICY IF EXISTS "([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(dropped, [
      "Approved reviews anon read",
      "Approved reviews read",
      "Published categories anon read",
      "Published categories read",
      "Published products anon read",
      "Published products read",
      "Published variants anon read",
      "Published variants read",
    ]);
  });

  test("existing admin self-checks pass the caller's own id, so the auth.uid() guard keeps them working", () => {
    assert.ok(
      adminFunctions.includes(
        'context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" })',
      ),
    );
    assert.ok(
      adminRoute.includes('supabase.rpc("has_role", { _user_id: user.id, _role: "admin" })'),
    );
  });
});
