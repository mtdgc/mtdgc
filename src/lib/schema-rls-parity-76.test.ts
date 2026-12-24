import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

// Sprint #76: static parity between the SQL schema history, the generated Supabase types,
// and every .from() / .rpc() query in src/, plus RLS and SECURITY DEFINER hygiene.

const root = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sqlFiles = (dir: string) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => dir + "/" + f);

// Chronological order: drizzle base schema, then the cutover grants, then supabase migrations.
const schemaFiles = [
  ...sqlFiles("drizzle/migrations"),
  ...sqlFiles("supabase/cutover"),
  ...sqlFiles("supabase/migrations"),
];
const stripComments = (sql: string) => sql.replace(/--[^\n]*/g, "");

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === "'") quoted = !quoted;
    if (!quoted) {
      if (ch === "(" || ch === "{" || ch === "[") depth++;
      if (ch === ")" || ch === "}" || ch === "]") depth--;
      if (ch === "," && depth === 0) {
        out.push(cur);
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

type Column = { type: string; notNull: boolean; hasDefault: boolean };
const tables = new Map<string, Map<string, Column>>();
const rlsEnabled = new Set<string>();
const enums = new Map<string, string[]>();
type Fn = { name: string; file: string; securityDefiner: boolean; searchPath: string | null };
const functions = new Map<string, Fn>();

for (const file of schemaFiles) {
  const sql = stripComments(read(file));
  for (const m of sql.matchAll(/CREATE TYPE public\.(\w+) AS ENUM \(([^)]*)\)/gi)) {
    enums.set(
      m[1]!,
      [...m[2]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!),
    );
  }
  for (const m of sql.matchAll(/ALTER TYPE public\.(\w+) ADD VALUE IF NOT EXISTS '([^']+)'/gi)) {
    enums.get(m[1]!)?.push(m[2]!);
  }
  for (const m of sql.matchAll(
    /CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+)\s*\(([\s\S]*?)\n?\)\s*;/gi,
  )) {
    const cols = tables.get(m[1]!) ?? new Map<string, Column>();
    for (const part of splitTop(m[2]!)) {
      const cm = /^(\w+)\s+([\w.]+(?:\([^)]*\))?(?:\[\])?)/.exec(part);
      if (!cm || /^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)$/i.test(cm[1]!)) continue;
      cols.set(cm[1]!, {
        type: cm[2]!.toLowerCase().replace(/\s+/g, ""),
        notNull: /NOT NULL|PRIMARY KEY/i.test(part),
        hasDefault: /DEFAULT/i.test(part),
      });
    }
    tables.set(m[1]!, cols);
  }
  for (const m of sql.matchAll(/ALTER TABLE (?:ONLY )?public\.(\w+)([\s\S]*?);/gi)) {
    if (/ENABLE ROW LEVEL SECURITY/i.test(m[2]!)) rlsEnabled.add(m[1]!);
    for (const a of m[2]!.matchAll(
      /ADD COLUMN (?:IF NOT EXISTS )?(\w+)\s+([\w.]+(?:\([^)]*\))?(?:\[\])?)([^,]*)/gi,
    )) {
      tables.get(m[1]!)?.set(a[1]!, {
        type: a[2]!.toLowerCase().replace(/\s+/g, ""),
        notNull: /NOT NULL/i.test(a[3]!),
        hasDefault: /DEFAULT/i.test(a[3]!),
      });
    }
  }
  for (const m of sql.matchAll(
    /CREATE (?:OR REPLACE )?FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\)\s*RETURNS([\s\S]*?)AS\s*\$/gi,
  )) {
    const header = m[3]!;
    const sp = /SET\s+search_path\s*(?:=|TO)\s*([^\s]+)/i.exec(header);
    functions.set(m[1]!, {
      name: m[1]!,
      file,
      securityDefiner: /SECURITY\s+DEFINER/i.test(header),
      searchPath: sp ? sp[1]!.replace(/'/g, "") : null,
    });
  }
  for (const m of sql.matchAll(/DROP FUNCTION (?:IF EXISTS )?(?:public\.)?(\w+)/gi))
    functions.delete(m[1]!);
}

// Generated types
const typesSource = read("src/integrations/supabase/types.ts");
const tablesBlock = typesSource.slice(
  typesSource.indexOf("Tables: {"),
  typesSource.indexOf("Views: {"),
);
type Typed = { columns: Map<string, string>; insertRequired: Set<string>; relations: string[] };
const typed = new Map<string, Typed>();
{
  const heads = [
    ...tablesBlock.matchAll(
      /\n {6}(\w+): \{\n {8}Row: \{([\s\S]*?)\n {8}\}\n {8}Insert: \{([\s\S]*?)\n {8}\}/g,
    ),
  ];
  heads.forEach((h, i) => {
    const columns = new Map<string, string>();
    for (const line of h[2]!.split("\n")) {
      const cm = /^\s+(\w+): (.*)$/.exec(line);
      if (cm) columns.set(cm[1]!, cm[2]!);
    }
    const insertRequired = new Set<string>();
    for (const line of h[3]!.split("\n")) {
      const cm = /^\s+(\w+)(\??): /.exec(line);
      if (cm && !cm[2]) insertRequired.add(cm[1]!);
    }
    const end = heads[i + 1]?.index ?? tablesBlock.length;
    const segment = tablesBlock.slice(h.index! + h[0].length, end);
    const relations = [...segment.matchAll(/referencedRelation: "(\w+)"/g)].map((x) => x[1]!);
    typed.set(h[1]!, { columns, insertRequired, relations });
  });
}
const functionsBlock = typesSource.slice(
  typesSource.indexOf("    Functions: {"),
  typesSource.indexOf("    Enums: {"),
);
const typedFunctions = new Set([...functionsBlock.matchAll(/\n {6}(\w+): \{/g)].map((m) => m[1]!));
const enumsBlock = typesSource.slice(
  typesSource.indexOf("    Enums: {"),
  typesSource.indexOf("    CompositeTypes: {"),
);

function tsMatchesSql(sqlType: string, ts: string): boolean {
  const base = ts.replace(/\s*\|\s*null$/, "").trim();
  if (/^(uuid|text|timestamptz|timestamp|date)$/.test(sqlType)) return base === "string";
  if (sqlType === "text[]") return base === "string[]";
  if (/^(integer|bigint|smallint|numeric)/.test(sqlType)) return base === "number";
  if (sqlType === "boolean") return base === "boolean";
  if (sqlType === "jsonb" || sqlType === "json") return base === "Json";
  const enumMatch = /^public\.(\w+)$/.exec(sqlType);
  if (enumMatch) return base === 'Database["public"]["Enums"]["' + enumMatch[1] + '"]';
  return false;
}

// Source queries (non-test files)
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    const rel = dir + "/" + name;
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(rel);
  }
  return out;
}
const sourceFiles = walk("src");

type Query = { file: string; table: string; storage: boolean; chain: string };
const queries: Query[] = [];
const rpcCalls: { file: string; fn: string; args: string }[] = [];
for (const file of sourceFiles) {
  const src = read(file);
  for (const m of src.matchAll(
    /(\.storage)?\s*\.from\(\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*\)/g,
  )) {
    if (!m[1] && /\bArray$|\bBuffer$/.test(src.slice(Math.max(0, m.index! - 6), m.index!)))
      continue;
    const table = m[2] ?? m[3] ?? "<" + m[4] + ">";
    // Follow only the chained builder calls (.select(...).eq(...) ...) so later statements are not attributed here.
    let pos = m.index! + m[0].length;
    let end = pos;
    for (;;) {
      const link = /^\s*\.\w+\s*\(/.exec(src.slice(pos));
      if (!link) break;
      let i = pos + link[0].length;
      let depth = 1;
      let quote: string | null = null;
      while (i < src.length && depth > 0) {
        const ch = src[i]!;
        if (quote) {
          if (ch === "\\") i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "(") depth++;
        else if (ch === ")") depth--;
        i++;
      }
      pos = i;
      end = i;
    }
    queries.push({
      file,
      table,
      storage: Boolean(m[1]),
      chain: src.slice(m.index! + m[0].length, end),
    });
  }
  for (const m of src.matchAll(/\.rpc\(\s*"([^"]+)"\s*(?:,\s*(\{[\s\S]*?\}))?\s*\)/g)) {
    rpcCalls.push({ file, fn: m[1]!, args: m[2] ?? "" });
  }
}
const tableQueries = queries.filter((q) => !q.storage);
const DYNAMIC_TABLES: Record<string, string[]> = { "<table>": ["products", "product_variants"] };
const resolvedTables = (q: Query) =>
  q.table.startsWith("<") ? (DYNAMIC_TABLES[q.table] ?? []) : [q.table];

const stringConstants = new Map<string, string>();
for (const file of sourceFiles) {
  for (const m of read(file).matchAll(/(?:const|let)\s+(\w+)\s*=\s*\n?\s*"([^"]*)"\s*;/g))
    stringConstants.set(m[1]!, m[2]!);
}

describe("Sprint #76 schema, types and query parity", () => {
  test("the schema history creates the same public tables as the generated types", () => {
    assert.ok(schemaFiles.length >= 17, "expected drizzle, cutover and supabase migration files");
    assert.deepEqual([...tables.keys()].sort(), [...typed.keys()].sort());
    assert.equal(tables.size, 18);
  });

  test("every column matches in name, type, nullability and insert requirement", () => {
    const problems: string[] = [];
    for (const [table, cols] of tables) {
      const t = typed.get(table);
      if (!t) continue;
      for (const name of new Set([...cols.keys(), ...t.columns.keys()])) {
        const sqlCol = cols.get(name);
        const tsCol = t.columns.get(name);
        if (!sqlCol) problems.push(table + "." + name + " only in types");
        else if (tsCol === undefined) problems.push(table + "." + name + " only in SQL");
        else {
          if (!tsMatchesSql(sqlCol.type, tsCol))
            problems.push(table + "." + name + " type " + sqlCol.type + " vs " + tsCol);
          if (/\|\s*null/.test(tsCol) === sqlCol.notNull)
            problems.push(table + "." + name + " nullability drift");
          const requiredOnInsert = sqlCol.notNull && !sqlCol.hasDefault;
          if (t.insertRequired.has(name) !== requiredOnInsert)
            problems.push(table + "." + name + " insert requirement drift");
        }
      }
    }
    assert.deepEqual(problems, []);
  });

  test("enum values match the generated types", () => {
    assert.equal(enums.size, 3);
    for (const [name, values] of enums) {
      const block = new RegExp(
        "\\b" + name + ":([\\s\\S]*?)(?=\\n      \\w+:|\\n    \\}|\\n  \\})",
      ).exec(enumsBlock);
      assert.ok(block, "enum missing from types: " + name);
      const typedValues = [...block![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
      assert.deepEqual(typedValues, values, "enum drift: " + name);
    }
  });

  test("every .from() table and .rpc() function in src exists in types and migrations", () => {
    assert.ok(
      tableQueries.length >= 100,
      "expected to find the src queries, found " + tableQueries.length,
    );
    for (const q of tableQueries) {
      const targets = resolvedTables(q);
      assert.ok(targets.length > 0, q.file + " dynamic table " + q.table + " is not mapped");
      for (const t of targets) {
        assert.ok(typed.has(t), q.file + " queries table missing from types: " + t);
        assert.ok(tables.has(t), q.file + " queries table missing from migrations: " + t);
      }
    }
    assert.ok(rpcCalls.length >= 2, "expected rpc calls");
    for (const call of rpcCalls) {
      assert.ok(typedFunctions.has(call.fn), call.file + " rpc missing from types: " + call.fn);
      assert.ok(functions.has(call.fn), call.file + " rpc missing from migrations: " + call.fn);
    }
    for (const call of rpcCalls.filter((c) => c.fn === "has_role"))
      assert.match(call.args, /_user_id:[\s\S]*_role:/);
  });

  test("every selected, filtered, ordered and written column exists on its table", () => {
    const problems: string[] = [];
    const checkSelect = (table: string, select: string, where: string) => {
      for (let item of splitTop(select)) {
        item = item.replace(/\s+/g, "");
        if (item === "*" || item === "") continue;
        const embed = /^(\w+)(?:!\w+)?\((.*)\)$/.exec(item);
        if (embed) {
          const target = embed[1]!;
          if (!typed.has(target)) {
            problems.push(where + " embeds unknown " + target);
            continue;
          }
          const related =
            typed.get(table)!.relations.includes(target) ||
            typed.get(target)!.relations.includes(table);
          if (!related)
            problems.push(
              where + " embed " + table + " -> " + target + " has no foreign key in types",
            );
          checkSelect(target, embed[2]!, where);
          continue;
        }
        const col = item.split(":").pop()!.split("::")[0]!;
        if (!typed.get(table)?.columns.has(col))
          problems.push(where + " unknown column " + table + "." + col);
      }
    };
    let selectsChecked = 0;
    for (const q of tableQueries) {
      for (const table of resolvedTables(q)) {
        const where = q.file + " (" + table + ")";
        for (const s of q.chain.matchAll(/\.select\(\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|(\w+))/g)) {
          selectsChecked++;
          let select = s[1] ?? s[2];
          if (select === undefined && s[3] !== undefined) {
            select = s[3].replace(
              /\$\{(\w+)\}/g,
              (_: string, name: string) => stringConstants.get(name) ?? "?",
            );
            if (select.includes("?")) problems.push(where + " unresolved template select");
          }
          if (select === undefined && s[4]) {
            if (s[4] === "column") {
              // allValues() selects "slug" from products or "sku" from product_variants (typed union).
              if (
                !typed.get("products")?.columns.has("slug") ||
                !typed.get("product_variants")?.columns.has("sku")
              )
                problems.push(where + " dynamic column missing");
              continue;
            }
            select = stringConstants.get(s[4]);
            if (select === undefined) {
              problems.push(where + " unresolved select " + s[4]);
              continue;
            }
          }
          if (select !== undefined) checkSelect(table, select, where);
        }
        for (const f of q.chain.matchAll(
          /\.(?:eq|neq|gt|gte|lt|lte|like|ilike|is|in|order)\(\s*"([^"]+)"/g,
        )) {
          const col = f[1]!;
          if (!col.includes(".") && !typed.get(table)?.columns.has(col))
            problems.push(where + " filter/order unknown column " + col);
        }
        for (const w of q.chain.matchAll(/\.(?:insert|update|upsert)\(\s*\{([\s\S]*?)\}\s*[,)]/g)) {
          for (const k of splitTop(w[1]!)) {
            const km = /^(\w+)\s*:/.exec(k);
            if (!km) continue;
            const k1 = [km[1]!];
            if (!typed.get(table)?.columns.has(k1[0]!))
              problems.push(where + " write unknown column " + k1[0]);
          }
        }
      }
    }
    assert.ok(selectsChecked >= 60, "expected to check selects, found " + selectsChecked);
    assert.deepEqual(problems, []);
  });
});

describe("Sprint #76 RLS and SECURITY DEFINER hygiene", () => {
  test("every public table enables row level security", () => {
    const missing = [...tables.keys()].filter((t) => !rlsEnabled.has(t));
    assert.deepEqual(missing, []);
  });

  test("every final SECURITY DEFINER function pins search_path", () => {
    const definers = [...functions.values()].filter((f) => f.securityDefiner);
    assert.deepEqual(definers.map((f) => f.name).sort(), ["expire_unpaid_orders", "has_role"]);
    for (const f of definers) {
      assert.ok(f.searchPath !== null, f.name + " is SECURITY DEFINER without SET search_path");
      assert.match(
        f.searchPath!,
        /^(public|public,\s*pg_temp|"")$/,
        f.name + " search_path " + f.searchPath,
      );
    }
    for (const f of functions.values())
      assert.ok(f.searchPath !== null, f.name + " does not pin search_path");
  });

  test("private tables have no anon/public policy and anon gets no broad grants", () => {
    const policies = new Map<string, { table: string; roles: string; body: string }>();
    for (const file of schemaFiles) {
      const sql = stripComments(read(file));
      const events: { index: number; kind: "drop" | "create"; m: RegExpExecArray }[] = [];
      for (const m of sql.matchAll(/DROP POLICY IF EXISTS "([^"]+)" ON ([\w.]+)/gi))
        events.push({ index: m.index!, kind: "drop", m });
      for (const m of sql.matchAll(/CREATE POLICY "([^"]+)"\s+ON\s+([\w.]+)([\s\S]*?);/gi))
        events.push({ index: m.index!, kind: "create", m });
      events.sort((a, b) => a.index - b.index);
      for (const e of events) {
        const key = e.m[2] + "|" + e.m[1];
        if (e.kind === "drop") policies.delete(key);
        else {
          const body = e.m[3]!;
          const roles =
            /\bTO\s+([\w\s,]+?)(?=\s+USING|\s+WITH CHECK|\s*$)/i.exec(body)?.[1] ?? "public";
          policies.set(key, { table: e.m[2]!, roles, body });
        }
      }
    }
    assert.ok(policies.size >= 30, "expected to replay policies, found " + policies.size);
    const publicCatalog = new Set([
      "public.categories",
      "public.products",
      "public.product_variants",
      "public.reviews",
    ]);
    for (const p of policies.values()) {
      if (!/\b(anon|public)\b/i.test(p.roles)) continue;
      assert.ok(
        publicCatalog.has(p.table),
        "policy open to anon/public on " + p.table + " (" + p.roles + ")",
      );
      assert.doesNotMatch(p.body, /USING\s*\(\s*true\s*\)/i);
      assert.match(p.body, /FOR SELECT/i);
    }
    const cutover = stripComments(read("supabase/cutover/0011_harden_grants.sql"));
    assert.match(cutover, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;/);
    const anonSelect = /GRANT SELECT ON ([^;]*) TO anon;/.exec(cutover);
    assert.ok(anonSelect);
    const anonTables = anonSelect![1]!
      .split(",")
      .map((s) => s.trim())
      .sort();
    assert.deepEqual(anonTables, [
      "public.categories",
      "public.product_variants",
      "public.products",
      "public.reviews",
    ]);
    const after = schemaFiles
      .slice(schemaFiles.indexOf("supabase/cutover/0011_harden_grants.sql") + 1)
      .map((f) => stripComments(read(f)))
      .join("\n");
    assert.doesNotMatch(after, /GRANT\s+[^;]*\bON\s+(?:TABLE\s+)?public\.[^;]*\banon\b/i);
    const allSql = schemaFiles.map((f) => stripComments(read(f))).join("\n");
    assert.doesNotMatch(allSql, /GRANT\s+ALL[^;]*\bON\s+(?:TABLE\s+)?public\.[^;]*\banon\b/i);
  });

  test("signed-in customers cannot read order_status_events directly (admin-only policy)", () => {
    const events = stripComments(read("drizzle/migrations/0004_order_status_events.sql"));
    assert.match(
      events,
      /CREATE POLICY "Admin status events" ON public\.order_status_events FOR ALL TO authenticated/,
    );
    const later = [...sqlFiles("supabase/cutover"), ...sqlFiles("supabase/migrations")]
      .map((f) => stripComments(read(f)))
      .join("\n");
    assert.doesNotMatch(later, /POLICY[^;]*ON public\.order_status_events/);
  });
});

describe("Sprint #76 listMyOrders timeline", () => {
  const orders = read("src/lib/orders.functions.ts");
  const list = orders.slice(
    orders.indexOf("export const listMyOrders"),
    orders.indexOf("export const getOrderForViewer"),
  );

  test("the customer RLS client reads orders and order_items without the dead events embed", () => {
    assert.match(list, /const listResult = await context\.supabase\s*\.from\("orders"\)/);
    assert.match(list, /order_items\(product_name, variant_name/);
    assert.match(list, /\.eq\("user_id", context\.userId\)/);
    assert.doesNotMatch(list, /order_status_events\(/);
    assert.doesNotMatch(list, /o\.order_status_events/);
  });

  test("timeline events load through the admin client scoped to owned order ids only", () => {
    assert.match(list, /const ownedOrderIds = orders\.map\(\(o\) => o\.id\)/);
    const guard = list.indexOf("if (ownedOrderIds.length > 0)");
    const adminImport = list.indexOf('await import("@/integrations/supabase/client.server")');
    const eventsQuery = list.indexOf('.from("order_status_events")');
    assert.ok(
      guard > 0 && adminImport > guard && eventsQuery > adminImport,
      "admin events read must be inside the owned-id guard",
    );
    const eventsBlock = list.slice(eventsQuery, list.indexOf(";", eventsQuery));
    assert.match(eventsBlock, /\.select\("order_id, status, created_at"\)/);
    assert.match(eventsBlock, /\.in\("order_id", ownedOrderIds\)/);
    assert.match(eventsBlock, /\.abortSignal\(signal\)/);
    assert.match(list.slice(guard, eventsQuery), /withDbTimeout\(\(signal\) => supabaseAdmin/);
    assert.doesNotMatch(eventsBlock, /\bnote\b|created_by|changed_by|\*/);
    assert.match(list, /if \(!ownedOrderIds\.includes\(event\.order_id\)\) continue;/);
  });

  test("a failed timeline read degrades to an empty timeline instead of failing the list", () => {
    assert.match(list, /if \(!eventsResult\.error\)/);
    assert.match(list, /\} catch \{\s*[\s\S]*?eventsByOrder\.clear\(\);\s*\}/);
    assert.match(
      list,
      /events: \(eventsByOrder\.get\(o\.id\) \?\? \[\]\)\.map\(\(e\) => \(\{ status: e\.status, at: e\.created_at \}\)\)/,
    );
    const eventsSection = list.slice(list.indexOf("const ownedOrderIds"));
    assert.doesNotMatch(eventsSection, /throw/);
  });
});
