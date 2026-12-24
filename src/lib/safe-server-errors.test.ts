import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";

import {
  ADMIN_REQUEST_UNAVAILABLE_MESSAGE,
  CATALOG_UNAVAILABLE_MESSAGE,
  EXPECTED_ADMIN_MESSAGES,
  isExpectedAdminError,
  isExpectedCatalogError,
} from "./safe-server-errors";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const admin = read("./admin.functions.ts");
const catalog = read("./catalog.functions.ts");
const orders = read("./orders.functions.ts");
const authMiddleware = read("../integrations/supabase/auth-middleware.ts");
const serverClient = read("../integrations/supabase/client.server.ts");
const checkout = read("../routes/checkout.tsx");
const orderPage = read("../routes/order.$orderNumber.tsx");

const INTERNAL = [
  new Error("Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Set them in the hosting environment (see .env.example)."),
  new Error('relation "public.orders" does not exist'),
  new Error("fetch failed"),
  new TypeError("Cannot read properties of undefined (reading 'id')"),
  Object.assign(new Error("Admin access required"), { name: "PostgrestError" }),
  "SUPABASE_SERVICE_ROLE_KEY missing",
  undefined,
];

describe("safe admin server errors", () => {
  test("every admin server function runs behind the safe error middleware, outside the auth middleware", () => {
    const fns = admin.match(/export const \w+ = createServerFn\(/g) ?? [];
    const wrapped = admin.match(/\.middleware\(\[safeAdminServerErrors, requireSupabaseAuth\]\)/g) ?? [];
    assert.equal(fns.length, 27);
    assert.equal(wrapped.length, fns.length);
    assert.doesNotMatch(admin, /\.middleware\(\[requireSupabaseAuth\]\)/);
  });

  test("every literal message thrown by admin.functions.ts is treated as expected", () => {
    const literals = [...admin.matchAll(/throw new Error\("([^"]*)"\)/g)].map((m) => m[1]!);
    assert.ok(literals.length >= 40);
    for (const message of literals) assert.ok(isExpectedAdminError(new Error(message)), message);
  });

  test("templated admin validation and transition messages stay expected", () => {
    for (const message of [
      "Option code PUBG-60 is already used",
      "Cannot change dispute status from open to closed.",
      "This order is delivered, which is final, so its status cannot be changed.",
      "An order that is paid cannot be changed to delivered. Allowed next statuses: verified, rejected, cancelled.",
      'This order has an unrecognised status ("weird"), so its status cannot be changed here.',
      '"weird" is not a recognised order status.',
      "Unauthorized: Invalid token",
    ]) {
      assert.ok(isExpectedAdminError(new Error(message)), message);
    }
    const zodError = Object.assign(new Error("[]"), { name: "ZodError" });
    assert.ok(isExpectedAdminError(zodError));
  });

  test("unexpected configuration, database, network and runtime failures are not expected", () => {
    for (const error of INTERNAL) assert.equal(isExpectedAdminError(error), false, String(error));
    assert.equal(isExpectedAdminError(new Error("Missing Supabase environment variable(s): SUPABASE_PUBLISHABLE_KEY.")), false);
    assert.ok(EXPECTED_ADMIN_MESSAGES.has("Admin access required"));
  });

  test("the safe admin message names no configuration, database or stack details", () => {
    assert.doesNotMatch(ADMIN_REQUEST_UNAVAILABLE_MESSAGE, /SUPABASE|postgres|database|env|stack|relation/i);
  });
});

describe("safe catalog server errors", () => {
  test("every public catalog server function uses the safe error middleware", () => {
    const fns = catalog.match(/export const \w+ = createServerFn\(/g) ?? [];
    assert.equal(fns.length, 4);
    assert.equal((catalog.match(/safeCatalogServerErrors/g) ?? []).length, fns.length + 1);
  });

  test("known catalog messages stay expected and internal failures do not", () => {
    for (const message of ["Invalid catalog address.", "Could not load the catalog.", "Could not load this product.", "Could not load this category."]) {
      assert.ok(isExpectedCatalogError(new Error(message)), message);
    }
    for (const error of INTERNAL) assert.equal(isExpectedCatalogError(error), false, String(error));
    assert.equal(isExpectedCatalogError(new Error("supabaseUrl is required.")), false);
    assert.doesNotMatch(CATALOG_UNAVAILABLE_MESSAGE, /SUPABASE|postgres|database|env|stack/i);
  });
});

describe("configuration logs never name environment variables", () => {
  for (const [name, source] of [["auth-middleware.ts", authMiddleware], ["client.server.ts", serverClient]] as const) {
    test(name + " logs a fixed message when configuration is missing", () => {
      const logs = source.match(/console\.\w+\([^;]*\);/g) ?? [];
      assert.ok(logs.length >= 1, name);
      for (const line of logs) assert.doesNotMatch(line, /SUPABASE_|SERVICE_ROLE|PUBLISHABLE|missing\.join|\$\{message\}/i, line);
    });
  }

  test("the safe error middlewares log only fixed diagnostics", () => {
    const helper = read("./safe-server-errors.ts");
    const logs = helper.match(/console\.\w+\([^;]*\)/g) ?? [];
    assert.equal(logs.length, 2);
    for (const line of logs) assert.match(line, /^console\.error\("\[(?:admin|catalog)\] request failed unexpectedly"\)$/);
  });
});

describe("checkout payment settings unavailable retry", () => {
  test("getPaymentSettings reports a transient failure separately from unconfigured settings", () => {
    const start = orders.indexOf("export const getPaymentSettings");
    const body = orders.slice(start, orders.indexOf("export const submitPaymentProof"));
    assert.match(body, /\} catch \{\s*[\s\S]*?return \{ configured: false as const, unavailable: true as const \};/);
    assert.match(body, /if \(!data\) return \{ configured: false as const \};/);
  });

  test("checkout shows the friendly notice and a 44px Retry button when payment settings are unavailable", () => {
    assert.match(checkout, /const payUnavailable = Boolean\(pay && "unavailable" in pay && pay\.unavailable\)/);
    assert.match(checkout, /\{currency !== "AUD" && payUnavailable && \(\s*<PaymentSettingsRetry/);
    assert.match(checkout, /\) : payUnavailable \? \(\s*<PaymentSettingsRetry/);
    assert.match(checkout, /Payment details could not be loaded right now\./);
    assert.match(checkout, /onClick=\{\(\) => \{ if \(retrying\) return; onRetry\(\); \}\}/);
    assert.match(checkout, /\{retrying \? "Retrying" : "Retry"\}/);
    assert.match(checkout, /\} catch \{\s*result = \{ configured: false, unavailable: true \};\s*\}/);
  });
});

describe("/order/$orderNumber unlock error announcements", () => {
  test("the unlock field error is not an alert, so it is not announced alongside the polite status region", () => {
    assert.match(orderPage, /\{contactError && <p id="order-contact-error" className="text-sm text-destructive">\{contactError\}<\/p>\}/);
    assert.doesNotMatch(orderPage, /id="order-contact-error" role="alert"/);
    assert.match(orderPage, /aria-describedby=\{contactError \? "order-contact-error" : undefined\}/);
    assert.equal((orderPage.match(/aria-live=/g) ?? []).length, 1);
  });
});

describe("every createServerFn has a safe error wrapper (static guardrail)", () => {
  const dir = new URL("./", import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith(".functions.ts")).sort();

  /** Split a module into one chunk per createServerFn call, from its declaration to the next declaration. */
  const chunks = (source: string) => {
    const starts = [...source.matchAll(/createServerFn\(/g)].map((m) => m.index ?? 0);
    return starts.map((start, i) => source.slice(start, starts[i + 1] ?? source.length));
  };

  const SAFE_WRAPPERS: Record<string, RegExp> = {
    "admin.functions.ts": /\.middleware\(\[safeAdminServerErrors, requireSupabaseAuth\]\)/,
    "catalog.functions.ts": /\.middleware\(\[safeCatalogServerErrors\]\)/,
  };
  // Order functions either use safeOrderListErrors or wrap their work in a try/catch that returns a safe result.
  const ORDERS_SAFE = /\.middleware\(\[safeOrderListErrors, requireSupabaseAuth\]\)|\} catch(?: \(\w+\))? \{[\s\S]*?(?:return \{ (?:status: "unavailable"|configured: false as const, unavailable: true|ok: false)[^\n]*\}|return \{ status: "unavailable" as const, message: CHECKOUT_GENERIC_ERROR \};)/;

  test("the three server function modules are the only ones and each declares server functions", () => {
    assert.deepEqual(files, ["admin.functions.ts", "catalog.functions.ts", "orders.functions.ts", "support.functions.ts"]);
  });

  test("every createServerFn in support.functions.ts requires sign-in and returns a safe status envelope", () => {
    const source = readFileSync(new URL("support.functions.ts", dir), "utf8");
    const parts = chunks(source);
    assert.equal(parts.length, 1);
    for (const part of parts) {
      assert.match(part, /\.middleware\(\[requireSupabaseAuth\]\)/);
      assert.match(part, /\} catch \{\s*console\.error\("\[support\] support request unavailable"\);\s*return \{ status: "error", message: SUPPORT_SUBMIT_FAILED_MESSAGE };/);
    }
  });

  for (const file of ["admin.functions.ts", "catalog.functions.ts", "orders.functions.ts"]) {
    test(`every createServerFn in ${file} is wrapped by a safe error handler`, () => {
      const source = readFileSync(new URL(file, dir), "utf8");
      const parts = chunks(source);
      assert.ok(parts.length >= (file === "admin.functions.ts" ? 27 : file === "catalog.functions.ts" ? 4 : 6), file);
      const wrapper = SAFE_WRAPPERS[file] ?? ORDERS_SAFE;
      parts.forEach((part, index) => {
        assert.match(part, wrapper, `${file} server function #${index + 1} has no safe error wrapper`);
        if (file !== "orders.functions.ts" || /safeOrderListErrors/.test(part)) return;
        // A safe try/catch must return, never rethrow raw error text.
        const handler = part.slice(part.indexOf(".handler("));
        // placeOrder may rethrow only its known customer-facing outcomes; nothing else is rethrown.
        const rethrows = handler.slice(handler.indexOf("} catch")).match(/throw \w+;/g) ?? [];
        for (const line of rethrows) assert.equal(line, "throw caught;");
        if (rethrows.length) assert.match(handler, /if \(isExpectedPlaceOrderError\(caught\)\) throw caught;/);
      });
    });
  }

  test("no other source file declares createServerFn outside the guarded modules", () => {
    const root = new URL("../", import.meta.url);
    const offenders: string[] = [];
    const walk = (url: URL) => {
      for (const entry of readdirSync(url, { withFileTypes: true })) {
        const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), url);
        if (entry.isDirectory()) walk(child);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".functions.ts")) {
          if (/createServerFn\(/.test(readFileSync(child, "utf8"))) offenders.push(entry.name);
        }
      }
    };
    walk(root);
    assert.deepEqual(offenders, []);
  });
});

describe("configuration errors never name environment variables", () => {
  for (const [name, source] of [["auth-middleware.ts", authMiddleware], ["client.server.ts", serverClient]] as const) {
    test(name + " throws only generic configuration messages", () => {
      const thrown = [...source.matchAll(/throw new Error\(([^)]*)\)/g)].map((m) => m[1]!.trim());
      assert.ok(thrown.length >= 1, name);
      for (const arg of thrown) {
        assert.doesNotMatch(arg, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|missing|\$\{|\.env/i, arg);
      }
      assert.doesNotMatch(source, /Missing Supabase environment variable/);
      assert.match(source, /throw new Error\(SERVER_(?:AUTH|DATABASE)_CONFIG_UNAVAILABLE_MESSAGE\)/);
    });

    test(name + " generic configuration message text names no configuration", async () => {
      const constants = [...source.matchAll(/export const (SERVER_\w+_CONFIG_UNAVAILABLE_MESSAGE) = "([^"]+)";/g)];
      assert.equal(constants.length, 1, name);
      assert.doesNotMatch(constants[0]![2]!, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|environment|variable|\.env|key/i);
    });
  }
});


describe("browser Supabase client configuration errors", () => {
  const browserClient = read("../integrations/supabase/client.ts");

  test("client.ts throws only a generic configuration message that names no environment variables", () => {
    const thrown = [...browserClient.matchAll(/throw new Error\(([^)]*)\)/g)].map((m) => m[1]!.trim());
    assert.ok(thrown.length >= 1);
    for (const arg of thrown) assert.doesNotMatch(arg, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|missing|\$\{|\.env/i, arg);
    assert.doesNotMatch(browserClient, /Missing Supabase environment variable/);
    assert.match(browserClient, /throw new Error\(BROWSER_AUTH_CONFIG_UNAVAILABLE_MESSAGE\)/);
    const constant = browserClient.match(/export const BROWSER_AUTH_CONFIG_UNAVAILABLE_MESSAGE = "([^"]+)";/);
    assert.ok(constant);
    assert.doesNotMatch(constant![1]!, /SUPABASE|SERVICE_ROLE|PUBLISHABLE|environment|variable|\.env|key/i);
  });

  test("client.ts logs a fixed message when configuration is missing", () => {
    const logs = browserClient.match(/console\.\w+\([^;]*\);/g) ?? [];
    assert.ok(logs.length >= 1);
    for (const line of logs) assert.doesNotMatch(line, /SUPABASE_|SERVICE_ROLE|PUBLISHABLE|missing\.join|\$\{message\}/i, line);
  });
});

describe("server routes outside *.functions.ts never leak configuration or database details", () => {
  const srcRoot = new URL("../", import.meta.url);
  const sources: { name: string; text: string }[] = [];
  const walk = (url: URL, prefix: string) => {
    for (const entry of readdirSync(url, { withFileTypes: true })) {
      const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), url);
      if (entry.isDirectory()) walk(child, prefix + entry.name + "/");
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".functions.ts")) {
        sources.push({ name: prefix + entry.name, text: readFileSync(child, "utf8") });
      }
    }
  };
  walk(srcRoot, "");
  const sitemap = read("../routes/sitemap[.]xml.ts");

  test("the scan covers the sitemap route, server entry and start middleware", () => {
    const names = sources.map((f) => f.name);
    for (const required of ["routes/sitemap[.]xml.ts", "server.ts", "start.ts", "integrations/supabase/client.ts"]) {
      assert.ok(names.includes(required), required);
    }
    assert.ok(sources.length > 50);
  });

  test("no source outside *.functions.ts throws or returns text naming environment variables", () => {
    const offenders: string[] = [];
    for (const { name, text } of sources) {
      if (/Missing Supabase environment variable/.test(text)) offenders.push(name + ": missing-env message");
      for (const m of text.matchAll(/throw new Error\(([^;]*?)\);/g)) {
        if (/SUPABASE_|SERVICE_ROLE|PUBLISHABLE_KEY|missing\.join/.test(m[1]!)) offenders.push(name + ": " + m[1]);
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("server entry points answer failures with the generic error page, never raw error text", () => {
    for (const file of ["../server.ts", "../start.ts"]) {
      const text = read(file);
      assert.match(text, /renderErrorPage\(\)/);
      assert.doesNotMatch(text, /new Response\([^)]*(?:error|caught)\.message/i, file);
      assert.doesNotMatch(text, /SUPABASE_/, file);
    }
  });

  test("sitemap.xml guards its database reads and falls back to valid static XML", () => {
    assert.match(sitemap, /if \(url && key\) \{[\s\S]*?\n\s*try \{/);
    assert.match(sitemap, /\} catch \{[\s\S]*?urls\.splice\(staticCount\);[\s\S]*?guidePaths = LANDING_PATHS;/);
    assert.match(sitemap, /const result = await buildSitemap\(timeoutMs\);[\s\S]*?\} catch \{\s*(?:\/\/[^\n]*\n\s*)*body = staticSitemap\(\);\s*fallback = true;/);
    assert.match(sitemap, /GET: \(\) => sitemapResponse\(\)/);
    assert.doesNotMatch(sitemap, /SERVICE_ROLE/);
    // Reading configuration is fine; putting its names into thrown errors, logs or responses is not.
    assert.doesNotMatch(sitemap, /(?:throw|new Response|console\.\w+)[^\n]*SUPABASE_/);
    assert.doesNotMatch(sitemap, /\.message|JSON\.stringify\((?:error|caught)/);
    // Only published rows are read, through the publishable key.
    assert.doesNotMatch(sitemap, /client\.server|supabaseAdmin/);
  });

  test("every server route handler that touches the database catches failures", () => {
    const handlers = sources.filter((f) => f.name.startsWith("routes/") && /handlers:\s*\{/.test(f.text));
    assert.ok(handlers.some((f) => f.name === "routes/sitemap[.]xml.ts"));
    for (const { name, text } of handlers) {
      if (!/\.from\(|supabase|createClient/.test(text)) continue;
      assert.match(text, /try \{/, name + " reads the database without a try/catch");
    }
  });
});
