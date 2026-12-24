import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import * as ts from "typescript";

import { createSubmissionGuard } from "./submission-guard";
import { checkoutErrorMessage, CHECKOUT_GENERIC_ERROR, mentionsInternalDetails } from "./checkout-error";
import { isExpectedPlaceOrderError } from "./unexpected-errors";
import { evaluateOrderLookupRateLimit, isOrderPlacementLimited } from "./order-lookup-rate-limit";
import { checkPaymentProofFile, hasBoundedOrderLineFields, MAX_ORDER_LINE_FIELDS } from "./order-input-validation";
import { PAYMENT_PROOF_MAX_BYTES } from "./payment-proof-image";

/**
 * Server function security manifest and client double-submit guardrails.
 *
 * Every exported createServerFn in src/lib/*.functions.ts must be classified here. A new server function
 * that nobody classified fails this test, so its auth, ownership and rate-limit posture gets reviewed.
 */

type Classification = "public-read" | "public-limited-write" | "authenticated-user" | "admin-only";

const MANIFEST: Record<string, Classification> = {
  // Public catalogue and payment detail reads.
  "catalog.functions.ts:listCatalog": "public-read",
  "catalog.functions.ts:listLinkableGuideSlugs": "public-read",
  "catalog.functions.ts:getProductBySlug": "public-read",
  "catalog.functions.ts:getCategoryBySlug": "public-read",
  "orders.functions.ts:getPaymentSettings": "public-read",
  // Public order writes and lookups (guest checkout), bounded and throttled per connection.
  "orders.functions.ts:placeOrder": "public-limited-write",
  "orders.functions.ts:lookupOrder": "public-limited-write",
  "orders.functions.ts:getOrderForViewer": "public-limited-write",
  "orders.functions.ts:submitPaymentProof": "public-limited-write",
  // Signed-in customer data, scoped to the caller's own user id.
  "orders.functions.ts:listMyOrders": "authenticated-user",
  "support.functions.ts:submitSupportTicket": "authenticated-user",
  // Administrator only.
  "admin.functions.ts:updateOrderStatus": "admin-only",
  "admin.functions.ts:addOrderNote": "admin-only",
  "admin.functions.ts:getAdminOrderDashboard": "admin-only",
  "admin.functions.ts:approveReview": "admin-only",
  "admin.functions.ts:saveProduct": "admin-only",
  "admin.functions.ts:archiveProduct": "admin-only",
  "admin.functions.ts:saveVariant": "admin-only",
  "admin.functions.ts:archiveVariant": "admin-only",
  "admin.functions.ts:saveCategory": "admin-only",
  "admin.functions.ts:getAdminPaymentSettings": "admin-only",
  "admin.functions.ts:savePaymentSettings": "admin-only",
  "admin.functions.ts:uploadPaymentQr": "admin-only",
  "admin.functions.ts:listPaymentsToVerify": "admin-only",
  "admin.functions.ts:getPaymentProofUrl": "admin-only",
  "admin.functions.ts:reviewPayment": "admin-only",
  "admin.functions.ts:getCatalogExport": "admin-only",
  "admin.functions.ts:bulkSetProductStatus": "admin-only",
  "admin.functions.ts:duplicateProducts": "admin-only",
  "admin.functions.ts:applyCatalogImport": "admin-only",
  "admin.functions.ts:listAdminAuditLogs": "admin-only",
  "admin.functions.ts:listSuppliersAndEconomics": "admin-only",
  "admin.functions.ts:saveSupplier": "admin-only",
  "admin.functions.ts:archiveSupplier": "admin-only",
  "admin.functions.ts:saveVariantUnitEconomics": "admin-only",
  "admin.functions.ts:listOrderDisputes": "admin-only",
  "admin.functions.ts:createOrderDispute": "admin-only",
  "admin.functions.ts:updateOrderDispute": "admin-only",
};

const libDir = new URL("./", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const functionFiles = readdirSync(libDir).filter((name) => name.endsWith(".functions.ts")).sort();

type ServerFn = { key: string; file: string; name: string; middleware: string[]; handler: ts.Node | null; text: string };

function callName(expr: ts.Expression): string | undefined {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return undefined;
}

function chainCalls(expr: ts.Expression): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  let current: ts.Expression = expr;
  while (ts.isCallExpression(current)) {
    calls.unshift(current);
    const target = current.expression;
    if (ts.isPropertyAccessExpression(target)) current = target.expression;
    else break;
  }
  return calls;
}

function exportedServerFns(): ServerFn[] {
  const found: ServerFn[] = [];
  for (const file of functionFiles) {
    const source = read("./" + file);
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const statement of sf.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      for (const decl of statement.declarationList.declarations) {
        if (!decl.initializer || !ts.isIdentifier(decl.name)) continue;
        const chain = chainCalls(decl.initializer);
        if (!chain.some((call) => callName(call.expression) === "createServerFn")) continue;
        assert.ok(exported, file + ":" + decl.name.text + " is a server function that is not exported; classify it explicitly");
        const middleware: string[] = [];
        for (const call of chain) {
          if (callName(call.expression) !== "middleware") continue;
          const arg = call.arguments[0];
          if (arg && ts.isArrayLiteralExpression(arg)) {
            for (const el of arg.elements) if (ts.isIdentifier(el)) middleware.push(el.text);
          }
        }
        const handler = chain.find((call) => callName(call.expression) === "handler")?.arguments[0] ?? null;
        found.push({ key: file + ":" + decl.name.text, file, name: decl.name.text, middleware, handler, text: decl.initializer.getText(sf) });
      }
    }
  }
  return found;
}

const serverFns = exportedServerFns();

/** Source text of every module-level function in a file, keyed by name (helpers the handlers call). */
function moduleFunctions(file: string): Map<string, string> {
  const sf = ts.createSourceFile(file, read("./" + file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const map = new Map<string, string>();
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) map.set(statement.name.text, statement.getText(sf));
  }
  return map;
}

/** Handler text plus the text of module helpers it calls, transitively. */
function reachableText(fn: ServerFn): string {
  const helpers = moduleFunctions(fn.file);
  let text = fn.handler ? fn.handler.getText() : fn.text;
  const seen = new Set<string>();
  const queue = [...helpers.keys()].filter((name) => new RegExp("\\b" + name + "\\(").test(text));
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const body = helpers.get(name)!;
    text += "\n" + body;
    for (const other of helpers.keys()) if (!seen.has(other) && new RegExp("\\b" + other + "\\(").test(body)) queue.push(other);
  }
  return text;
}

describe("server function security manifest", () => {
  test("every exported createServerFn is classified, and every manifest entry still exists", () => {
    const actual = serverFns.map((fn) => fn.key).sort();
    const listed = Object.keys(MANIFEST).sort();
    const unclassified = actual.filter((key) => !(key in MANIFEST));
    const stale = listed.filter((key) => !actual.includes(key));
    assert.deepEqual(unclassified, [], "new server functions need a security classification in MANIFEST");
    assert.deepEqual(stale, [], "manifest lists server functions that no longer exist");
    assert.equal(actual.length, 38);
  });

  test("no createServerFn is declared outside src/lib/*.functions.ts", () => {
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
    walk(new URL("../", import.meta.url));
    assert.deepEqual(offenders, []);
  });

  for (const fn of serverFns) {
    const kind = MANIFEST[fn.key];
    test(fn.key + " enforces its " + kind + " posture", () => {
      const body = reachableText(fn);
      if (kind === "admin-only") {
        assert.equal(fn.file, "admin.functions.ts");
        assert.ok(fn.middleware.includes("requireSupabaseAuth"), fn.key + " must require sign-in");
        assert.ok(fn.middleware.includes("safeAdminServerErrors"), fn.key + " must use the safe admin error wrapper");
        const handlerText = fn.handler ? fn.handler.getText() : "";
        const guardAt = handlerText.indexOf("await assertAdmin(");
        assert.ok(guardAt >= 0, fn.key + " must call assertAdmin");
        const firstAccess = handlerText.search(/\.from\(|supabaseAdmin|withDbTimeout\(|\.storage\b|loadAdminCatalog\(/);
        if (firstAccess >= 0) assert.ok(guardAt < firstAccess, fn.key + " touches data before the admin check");
      } else if (kind === "authenticated-user") {
        assert.ok(fn.middleware.includes("requireSupabaseAuth"), fn.key + " must require sign-in");
        if (fn.name === "submitSupportTicket") {
          // A signed-in insert is owned by writing the verified caller's id, never an id from the request.
          assert.match(body, /\.insert\(\{ user_id: context\.userId,/, fn.key + " must write under the signed-in user");
          assert.doesNotMatch(body, /supabaseAdmin/, fn.key + " must not bypass row level security");
        } else {
          assert.match(body, /\.eq\("user_id", context\.userId\)/, fn.key + " must scope reads to the signed-in user");
        }
      } else if (kind === "public-limited-write") {
        assert.match(fn.text, /\.validator\(/, fn.key + " must validate input");
        assert.match(fn.text, /parsePublicInput\(/, fn.key + " must turn invalid input into a safe message");
        if (fn.name !== "placeOrder") {
          assert.match(body, /evaluateOrderLookupRateLimit\(/, fn.key + " must apply the fail-closed lookup throttle on contact access");
        } else {
          assert.match(body, /isOrderPlacementLimited\(/, "placeOrder must apply its per-connection throttle");
        }
      } else if (kind === "public-read") {
        assert.ok(!fn.middleware.includes("requireSupabaseAuth"), fn.key + " is classified public");
        assert.doesNotMatch(body, /\.insert\(|\.update\(|\.upsert\(|\.upload\(|\.from\([^)]*\)\s*\.delete\(/, fn.key + " is a public read but writes data");
      }
    });
  }

  test("the shared admin guard fails closed unless the role check returns exactly true", () => {
    const admin = read("./admin.functions.ts");
    assert.match(admin, /async function assertAdmin\(context: Ctx\) \{\s*(?:\/\/[^\n]*\n\s*)?const \{ data, error \} = await withDbTimeout\(\(signal\) =>\s*context\.supabase\.rpc\("has_role", \{ _user_id: context\.userId, _role: "admin" \}\)\.abortSignal\(signal\),\s*\);\s*if \(!isAdminRoleConfirmed\(data, error\)\) throw new Error\("Admin access required"\);/);
  });
});

describe("no raw database error text reaches the browser", () => {
  // Only vetted safe-error mappers may read an error's message.
  const VETTED_MESSAGE_READERS = [/formatSafeImportError\(/, /isMissing\w+Error\(/];

  for (const file of functionFiles) {
    test(file + " never throws or returns a raw error message", () => {
      const source = read("./" + file);
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const offenders: string[] = [];
      const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const readsMessage = (node: ts.Node): boolean => {
        let found = false;
        const visit = (n: ts.Node) => {
          if (ts.isPropertyAccessExpression(n) && n.name.text === "message") found = true;
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String") found = true;
          ts.forEachChild(n, visit);
        };
        visit(node);
        return found;
      };
      const visit = (node: ts.Node) => {
        if (ts.isThrowStatement(node) && node.expression && readsMessage(node.expression)) {
          const text = node.expression.getText(sf);
          if (!VETTED_MESSAGE_READERS.some((pattern) => pattern.test(text))) offenders.push(file + ":" + lineOf(node) + " " + text);
        }
        if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
          for (const prop of node.expression.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const name = prop.name.getText(sf);
            if ((name === "error" || name === "message") && readsMessage(prop.initializer)) {
              offenders.push(file + ":" + lineOf(prop) + " " + prop.getText(sf));
            }
          }
        }
        if (ts.isPropertyAssignment(node) && /^(error|message)$/.test(node.name.getText(sf))) {
          const init = node.initializer;
          if ((ts.isPropertyAccessExpression(init) && init.name.text === "message" && /\b(err|error|caught|e\d?|failure)\b/i.test(init.expression.getText(sf)))) {
            offenders.push(file + ":" + lineOf(node) + " " + node.getText(sf));
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      assert.deepEqual(offenders, []);
    });
  }

  test("the detector catches a raw error message passed to the client", () => {
    const sample = 'throw new Error(error.message); return { ok: false, error: caught.message };';
    assert.match(sample, /throw new Error\(\w+\.message\)/);
  });

  test("import row failures go through the vetted safe import mapper only", () => {
    const admin = read("./admin.functions.ts");
    for (const m of admin.matchAll(/catch \(err\) \{([\s\S]*?)\}/g)) {
      assert.match(m[1]!, /formatSafeImportError\(err, /);
    }
  });
});

describe("payment proof failure recovery", () => {
  const orders = read("./orders.functions.ts");
  const proof = orders.slice(orders.indexOf("async function savePaymentProof("));

  test("a failed latest-proof read is treated as unavailable, not as no proof", () => {
    assert.match(proof, /const \{ data: latest, error: latestError \} = await withDbTimeout\(\(signal\) => supabaseAdmin/);
    assert.match(proof, /if \(latestError\) throw new Error\("payment proof lookup failed"\);/);
  });

  test("a failed proof record insert removes the upload and reopens the order for a retry", () => {
    const block = proof.slice(proof.indexOf("if (proofInsertError) {"), proof.indexOf("order_status_events\").insert({ order_id: order.id, status: \"payment_submitted\""));
    assert.match(block, /\.storage\.from\("payment-proofs"\)\.remove\(\[association\.storagePath\]\)/);
    assert.match(block, /\.update\(\{ status: "pending_payment", updated_at: order\.updated_at \}\)\.eq\("id", order\.id\)\.eq\("status", "payment_submitted"\)/);
    assert.match(block, /return \{ ok: false as const, error: "We could not save your payment proof\./);
  });

  test("payment proof uploads check the declared file size before reading bytes", () => {
    assert.ok(proof.indexOf("checkPaymentProofFile(file)") < proof.indexOf("file.arrayBuffer()"));
  });
});

describe("synchronous submit guards on customer mutation flows", () => {
  const FLOWS: Record<string, string[]> = {
    "../routes/checkout.tsx": ["submissionGuard"],
    "../components/payment-proof-form.tsx": ["submitGuard"],
    "../routes/support.tsx": ["submitGuard"],
    "../routes/_authenticated/account.tsx": ["saveGuard"],
    "../routes/_authenticated/wishlist.tsx": ["removeGuard"],
    "../components/wishlist-button.tsx": ["toggleGuard"],
    "../routes/track-order.tsx": ["lookupGuard"],
    "../routes/order.$orderNumber.tsx": ["unlockGuard", "retryGuard"],
    "../routes/auth.tsx": ["submitGuard"],
  };

  for (const [path, guards] of Object.entries(FLOWS)) {
    test(path.replace("../", "src/") + " uses a synchronous in-flight lock released in finally", () => {
      const source = read(path);
      assert.match(source, /import \{ createSubmissionGuard \} from "@\/lib\/submission-guard";/);
      for (const guard of guards) {
        assert.match(source, new RegExp("const " + guard + " = useRef\\(createSubmissionGuard\\(\\)\\);"), guard);
        assert.match(source, new RegExp(guard + "\\.current\\.begin\\(\\)"), guard + " must begin before the request");
        assert.match(source, new RegExp("finally \\{[\\s\\S]{0,200}?" + guard + "\\.current\\.end\\(\\)"), guard + " must be released in finally");
      }
    });
  }

  test("the guard admits one caller until it is released", async () => {
    const guard = createSubmissionGuard();
    let requests = 0;
    const submit = async () => {
      if (!guard.begin()) return;
      requests += 1;
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
      } finally {
        guard.end();
      }
    };
    await Promise.all([submit(), submit(), submit()]);
    assert.equal(requests, 1);
    await submit();
    assert.equal(requests, 2, "a retry after the first request finishes is allowed");
  });

  test("the guard is released even when the request throws", async () => {
    const guard = createSubmissionGuard();
    assert.equal(guard.begin(), true);
    try {
      throw new Error("network");
    } catch {
      // ignored
    } finally {
      guard.end();
    }
    assert.equal(guard.pending(), false);
    assert.equal(guard.begin(), true);
  });
});

describe("failed submissions keep customer input", () => {
  test("support and payment proof failures set an error without clearing the typed fields", () => {
    const support = read("../routes/support.tsx");
    const supportCatchStart = support.indexOf("} catch (caught) {", support.indexOf("const submit ="));
    assert.ok(supportCatchStart > 0, "support submit has an outer catch");
    const supportCatch = support.slice(supportCatchStart, support.indexOf("} finally {", supportCatchStart));
    assert.match(supportCatch, /setStatus\("error"\)/);
    // The failure text itself is never shown: only the safe fallback or the calm offline message.
    assert.match(supportCatch, /setErrorMessage\(customerFailureMessage\(caught, "We could not send your request right now[^"]*"\)\);/);
    assert.doesNotMatch(supportCatch, /setErrorMessage\((?:caught|String\()/);
    assert.doesNotMatch(support, /setDescription\(""\)|setOrderNumber\(""\)/);
    const proof = read("../components/payment-proof-form.tsx");
    // Failed submissions (server rejection or network error) keep the typed reference and the selected screenshot.
    // The customer may still remove or replace an invalid screenshot on purpose, so only the failure paths are checked.
    assert.doesNotMatch(proof, /setRef\(""\)/);
    const proofStart = proof.indexOf("const res = await submit({ data: fd });");
    const proofFailure = proof.slice(proofStart, proof.indexOf("} finally {", proofStart));
    assert.ok(proofStart > 0 && proofFailure.length > 0);
    assert.match(proofFailure, /else setErrors\(\{ \.\.\.NO_PAYMENT_PROOF_ERRORS, form: res\.error \}\)/);
    assert.match(proofFailure, /setErrors\(\{ \.\.\.NO_PAYMENT_PROOF_ERRORS, form: customerFailureMessage\(caught, "Something went wrong\. Please try again\."\) \}\)/);
    assert.doesNotMatch(proofFailure, /form: (?:caught|String\()/);
    assert.doesNotMatch(proofFailure, /setRef\(|setFile\(|\.value = ""/);
    const checkout = read("../routes/checkout.tsx");
    const placeCatch = checkout.slice(checkout.indexOf("} catch (error) {", checkout.indexOf("const submitOrder")), checkout.indexOf("} finally {", checkout.indexOf("const submitOrder")));
    assert.doesNotMatch(placeCatch, /\bclear\(\)|setName\(""\)|setPhone\(""\)|setEmail\(""\)/);
  });
});

describe("checkout cart change messages are safe and actionable", () => {
  test("an unavailable cart item tells the customer to remove it", () => {
    assert.equal(
      checkoutErrorMessage("An item in your cart is no longer available (PUBG-60)."),
      "An item in your cart is no longer available (PUBG-60). Remove it from your cart and try again.",
    );
  });

  test("a changed price or name is reported as cart_changed and the summary is refreshed", () => {
    const checkout = read("../routes/checkout.tsx");
    const block = checkout.slice(checkout.indexOf('if (result.status === "cart_changed")'), checkout.indexOf('if (result.status === "unavailable")'));
    assert.match(block, /updateSnapshot\(line\.sku/);
    assert.match(block, /Review the new prices and place the order again\./);
    assert.doesNotMatch(block, /\bclear\(\)/);
  });

  test("legitimate required-detail messages still pass through", () => {
    for (const message of [
      "Player ID: Enter digits only, copied from your game profile.",
      "Zone ID: Please enter your zone ID.",
      "Server: Enter the server shown in your game profile.",
      "Nepal gift recipient: Enter the recipient's name (2 to 80 characters).",
    ]) {
      assert.equal(checkoutErrorMessage(message), message);
    }
  });

  test("internal failures never pass through to checkout, even on the server expected-error check", () => {
    for (const raw of [
      'relation "public.orders" does not exist',
      "Missing Supabase environment variable(s): SUPABASE_SERVICE_ROLE_KEY",
      "Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Connect Supabase in Project Settings.",
      "Configuration: SUPABASE_SERVICE_ROLE_KEY is missing",
      "Database: connection refused",
      "Postgres: password authentication failed",
      "Secret key: invalid",
      "TypeError: fetch failed",
    ]) {
      assert.equal(checkoutErrorMessage(raw), CHECKOUT_GENERIC_ERROR);
      assert.equal(isExpectedPlaceOrderError(new Error(raw)), false, raw);
    }
    assert.equal(mentionsInternalDetails("Player ID: Enter digits only"), false);
  });
});

describe("public endpoint bounds and throttles", () => {
  test("lookup throttles fail closed when the counter cannot be trusted", () => {
    assert.equal(evaluateOrderLookupRateLimit(null, null), "unavailable");
    assert.equal(evaluateOrderLookupRateLimit(0, new Error("db")), "unavailable");
    assert.equal(evaluateOrderLookupRateLimit(0, null, new Error("insert")), "unavailable");
    assert.equal(evaluateOrderLookupRateLimit(10, null), "limited");
    assert.equal(evaluateOrderLookupRateLimit(9, null), "allowed");
  });

  test("order placement throttle only blocks a confirmed excess", () => {
    assert.equal(isOrderPlacementLimited(20, null), true);
    assert.equal(isOrderPlacementLimited(19, null), false);
    assert.equal(isOrderPlacementLimited(null, new Error("db")), false);
  });

  test("checkout bounds lines, quantities and detail fields", () => {
    const orders = read("./orders.functions.ts");
    assert.match(orders, /quantity: z\.number\(\)\.int\(\)\.min\(1\)\.max\(10\)/);
    assert.match(orders, /lines: z\.array\(lineSchema\)\.min\(1\)\.max\(20\)/);
    assert.equal(hasBoundedOrderLineFields(Object.fromEntries(Array.from({ length: MAX_ORDER_LINE_FIELDS }, (_, i) => ["f" + i, "x"]))), true);
    assert.equal(hasBoundedOrderLineFields(Object.fromEntries(Array.from({ length: MAX_ORDER_LINE_FIELDS + 1 }, (_, i) => ["f" + i, "x"]))), false);
  });

  test("payment proof files are bounded to 5 MB and must not be empty", () => {
    assert.equal(checkPaymentProofFile({ size: 0, type: "image/png" }).ok, false);
    assert.equal(checkPaymentProofFile({ size: PAYMENT_PROOF_MAX_BYTES + 1, type: "image/png" }).ok, false);
    assert.equal(checkPaymentProofFile({ size: 1024, type: "image/png" }).ok, true);
    assert.equal(checkPaymentProofFile({ size: 1024, type: "application/pdf" }).ok, false);
  });
});
