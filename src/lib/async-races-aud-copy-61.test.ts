import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { LANDINGS, landingForPayId } from "./landings";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const landingsSource = read("./landings.ts");
const account = read("../routes/_authenticated/account.tsx");
const orders = read("../routes/_authenticated/orders.tsx");
const wishlist = read("../routes/_authenticated/wishlist.tsx");
const orderPage = read("../routes/order.$orderNumber.tsx");
const trackOrder = read("../routes/track-order.tsx");
const auth = read("../routes/auth.tsx");
const checkout = read("../routes/checkout.tsx");
const product = read("../routes/products.$slug.tsx");

const texts = (view: ReturnType<typeof landingForPayId>) => [
  view.description,
  ...view.paragraphs,
  ...view.steps.flatMap((step) => [step.title, step.body]),
  ...view.faqs.flatMap((faq) => [faq.q, faq.a]),
];

/** Source between two markers, failing loudly when either marker is missing. */
function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, "missing start: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, "missing end: " + end);
  return source.slice(from, to);
}

describe("sprint 61: guide copy never calls the AUD amount a guide", () => {
  test("no customer-facing guide text calls the Australian dollar amount a guide, with PayID off or on", () => {
    for (const landing of LANDINGS) {
      for (const payId of [false, true]) {
        const view = landingForPayId(landing, payId);
        for (const text of texts(view)) {
          assert.doesNotMatch(text, /dollar guide|reading guide|A\$ guide|figure (?:beside [^.]* )?is a guide|The guide is not|guide for customers/i, landing.slug + " (PayID " + payId + "): " + text);
        }
      }
    }
  });

  test("the saved copy and the PayID replacements use approximate conversion wording instead", () => {
    const all = LANDINGS.flatMap((landing) => [false, true].flatMap((payId) => texts(landingForPayId(landing, payId)))).join("\n");
    assert.match(all, /approximate AUD conversion/);
    assert.match(all, /approximate A\$ conversion/);
    for (const slug of ["free-fire-diamonds-nepal", "pubg-uc-nepal", "steam-gift-card-nepal"]) {
      const landing = LANDINGS.find((item) => item.slug === slug)!;
      assert.match(landing.description, /approximate AUD conversion/, slug);
    }
  });

  test("every PayID replacement key still matches saved guide text after the rewording", () => {
    const saved = new Set(LANDINGS.flatMap((item) => texts(item)));
    const table = landingsSource.slice(landingsSource.indexOf("const PAYID_GUIDE_REPLACEMENTS"));
    const keys = [...table.matchAll(/^ {2}\[\n {4}"((?:[^"\\]|\\.)*)",\n {4}"/gm)].map((m) => JSON.parse('"' + m[1] + '"'));
    assert.ok(keys.length >= 15, "replacement keys parsed: " + keys.length);
    assert.deepEqual(keys.filter((key) => !saved.has(key)), []);
  });

  test("guide copy never puts the word guide after a dollar or AUD amount", () => {
    const all = LANDINGS.flatMap((landing) => [false, true].flatMap((payId) => texts(landingForPayId(landing, payId)))).join("\n");
    assert.doesNotMatch(all, /(?:A\$|AUD|\$)\s?[\d.,]*\s*(?:amount\s+)?guide/i);
  });
});

describe("sprint 61: /order/$orderNumber ignores responses for a previous order number", () => {
  test("each load captures its request and drops its result once the order number changed or the page was left", () => {
    assert.match(orderPage, /const orderRequest = useRef\(0\);/);
    assert.match(orderPage, /async function load\(withContact\?: string, request: number = orderRequest\.current\)/);
    assert.match(orderPage, /const current = \(\) => request === orderRequest\.current;/);
    assert.match(orderPage, /if \(withContact && current\(\)\) setContactError\(ORDER_UNLOCK_NOT_VERIFIED_MESSAGE\);/);
    assert.match(orderPage, /if \(!current\(\)\) return next;\s*setState\(next\);/);
  });

  test("changing the order number starts from a clean loading state and marks in-flight responses stale", () => {
    const effect = between(orderPage, "    const request = ++orderRequest.current;", "}, [orderNumber]);");
    for (const reset of ['setOrder(null);', 'setState("loading");', 'setContactError("");', "setRetrying(false);", "nepalRequest.current += 1;", "setNepalPay(null);", "void load(undefined, request);"]) {
      assert.ok(effect.includes(reset), reset);
    }
    assert.match(effect, /return \(\) => \{\s*(?:\/\/[^\n]*\n\s*)*orderRequest\.current \+= 1;\s*nepalRequest\.current \+= 1;\s*\};/);
  });

  test("a Try again that finishes after the order number changed does not touch the new order", () => {
    const retry = between(orderPage, "async function retryUnavailable()", "useEffect(() => {");
    assert.match(retry, /const request = orderRequest\.current;/);
    assert.match(retry, /const next = await load\(contact \|\| undefined, request\);\s*if \(request !== orderRequest\.current\) return;/);
    assert.match(retry, /finally \{\s*retryGuard\.current\.end\(\);/);
  });

  test("Nepal payment details: a slow earlier load cannot overwrite a newer Retry", () => {
    const refresh = between(orderPage, "async function refreshNepalPay()", "useEffect(() => {");
    assert.match(refresh, /const id = \+\+nepalRequest\.current;/);
    assert.match(refresh, /if \(id !== nepalRequest\.current\) return;\s*setNepalPay\(result\);/);
  });

  test("the signed-in contact prefill catches failures and skips a stale order", () => {
    const effect = between(orderPage, "    const request = ++orderRequest.current;", "}, [orderNumber]);");
    assert.match(effect, /try \{[\s\S]*loadSupabaseClientIfSession\(\)[\s\S]*if \(pre && request === orderRequest\.current\) setContact/);
    assert.match(effect, /\} catch \{\s*\/\/[^\n]*\n\s*\}/);
  });

  test("the payment proof form is keyed by order number, so its sent state never carries to another order", () => {
    const forms = orderPage.match(/<PaymentProofForm[^>]*>/g) ?? [];
    assert.equal(forms.length, 2);
    for (const form of forms) assert.match(form, /key=\{order\.orderNumber\}/);
  });
});

describe("sprint 61: /track-order ignores lookups for a previous ?order=", () => {
  test("changing ?order= bumps the lookup sequence and releases the submit lock", () => {
    const effect = between(trackOrder, "  const lookupRequest = useRef(0);", "}, [initialOrder]);");
    assert.match(effect, /lookupRequest\.current \+= 1;\s*(?:\/\/[^\n]*\n\s*)*lookupGuard\.current\.end\(\);/);
    assert.match(effect, /setLoading\(false\);/);
    assert.match(effect, /return \(\) => \{\s*lookupRequest\.current \+= 1;\s*\};/);
  });

  test("a stale lookup shows no result or error and does not release a newer lookup's lock", () => {
    const submit = between(trackOrder, "const submit = async", "const current = found");
    assert.match(submit, /const request = lookupRequest\.current;/);
    assert.match(submit, /const result = await lookup\([^\n]*\);\s*if \(!current\(\)\) return;/);
    // A stale lookup still sets no error; the message is the safe fallback, or the calm offline message for a network drop.
    assert.match(submit, /if \(current\(\)\) setFormError\(customerFailureMessage\(caught, "We could not check your order right now[^"]*"\)\);/);
    assert.doesNotMatch(submit, /setFormError\((?:caught|String\()/);
    assert.match(submit, /finally \{\s*(?:\/\/[^\n]*\n\s*)*if \(current\(\)\) \{\s*lookupGuard\.current\.end\(\);\s*setLoading\(false\);\s*\}/);
  });
});

describe("sprint 61: /orders and /wishlist ignore stale list loads", () => {
  test("orders: load and retry share one sequence, and leaving the page marks responses stale", () => {
    assert.match(orders, /const ordersRequest = useRef\(0\);/);
    const load = between(orders, "const load = useCallback", "useEffect(() => {");
    assert.match(load, /const request = \+\+ordersRequest\.current;/);
    assert.match(load, /\.then\(\(rows\) => \{\s*if \(current\(\)\) setOrders\(rows\);/);
    assert.match(load, /if \(current\(\)\) setError\(true\);/);
    assert.match(orders, /useEffect\(\(\) => \{\s*load\(\);\s*return \(\) => \{\s*ordersRequest\.current \+= 1;\s*\};\s*\}, \[load\]\);/);
    const retry = between(orders, "const retry = useCallback", "useEffect(() => {");
    assert.match(retry, /const request = \+\+ordersRequest\.current;/);
    assert.match(retry, /\.then\(\(rows\) => \{\s*if \(!current\(\)\) return;/);
    assert.match(retry, /\.finally\(\(\) => \{\s*if \(current\(\)\) setRetrying\(false\);\s*\}\);/);
  });

  test("wishlist: load and retry share one sequence, and leaving the page marks responses stale", () => {
    assert.match(wishlist, /const wishlistRequest = useRef\(0\);/);
    const load = between(wishlist, "const load = useCallback", "useEffect(() => {");
    assert.match(load, /const request = \+\+wishlistRequest\.current;/);
    assert.match(load, /const next = await fetchRows\(\);\s*if \(current\(\)\) setRows\(next\);/);
    assert.match(wishlist, /return \(\) => \{\s*wishlistRequest\.current \+= 1;\s*\};\s*\}, \[load\]\);/);
    const retry = between(wishlist, "const retry = async", "useEffect(() => {");
    assert.match(retry, /const request = \+\+wishlistRequest\.current;/);
    assert.match(retry, /const next = await fetchRows\(\);\s*if \(!current\(\)\) return;/);
    assert.match(retry, /finally \{\s*if \(current\(\)\) setRetrying\(false\);\s*\}/);
  });

  test("wishlist and orders still end a failed load in an error state with Retry", () => {
    assert.match(orders, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{retry\}/);
    assert.match(wishlist, /<FocusSafeRetryButton retrying=\{retrying\} onRetry=\{\(\) => void retry\(\)\}/);
  });
});

describe("sprint 61: /auth redirect timer, session check and Google sign-in recover cleanly", () => {
  test("leaving /auth cancels the delayed signed-in redirect", () => {
    assert.match(auth, /let active = true;\s*let redirectTimer: number \| undefined;/);
    assert.match(auth, /supabase\.auth\.getSession\(\)\.then\(\(\{ data \}\) => \{\s*(?:\/\/[^\n]*\n\s*)*if \(!active\) return;\s*redirectTimer = window\.setTimeout/);
    assert.match(auth, /redirectTimer = window\.setTimeout\(\(\) => \{\s*if \(!active\) return;[\s\S]*?if \(active && data\.session && !recoveryRef\.current\) void confirmAndForward\(\);/);
    assert.match(auth, /return \(\) => \{\s*active = false;\s*if \(redirectTimer !== undefined\) window\.clearTimeout\(redirectTimer\);\s*sub\.subscription\.unsubscribe\(\);/);
  });

  test("a failed session check does not raise an unhandled rejection", () => {
    assert.match(auth, /\}, code \|\| sensitiveHash \? 150 : 0\);\s*\}\)\.catch\(\(\) => \{/);
  });

  test("a thrown Google sign-in failure clears the busy button and shows the safe message", () => {
    const google = between(auth, "const google = async", "return (");
    assert.match(google, /try \{\s*const \{ error: oauthError \} = await supabase\.auth\.signInWithOAuth/);
    assert.match(google, /\} catch \(caught\) \{\s*(?:\/\/[^\n]*\n\s*)*setGoogleBusy\(false\);\s*setError\(customerFailureMessage\(caught, "Google sign-in did not start\. Please try again, or sign in with your email and password\."\)\);/);
    assert.doesNotMatch(google, /setError\((?:caught|oauthError)[).]|\.message/);
  });
});

describe("sprint 61: account sign-out and optional prefills handle failures", () => {
  test("a failed sign-out keeps the button wired and shows a retry message instead of an unhandled rejection", () => {
    const signOut = between(account, "const signOut = async", "return (");
    assert.match(signOut, /try \{\s*(?:\/\/[^\n]*\n\s*)*(?:markExplicitSignOut\([^;]*\);\s*)?const \{ error \} = await supabase\.auth\.signOut\(\);\s*if \(error\) throw error;\s*\} catch \(caught\) \{/);
    assert.match(signOut, /setSignOutError\(customerFailureMessage\(caught, "We could not sign you out\. Please try again\."\)\);\s*return;/);
    assert.doesNotMatch(signOut, /setSignOutError\((?:caught|error)[).]|\.message/);
    assert.match(account, /onClick=\{signOut\}>Sign out<\/Button>/);
    assert.match(account, /\{signOutError && <p role="alert"[^>]*data-sign-out-error>\{signOutError\}<\/p>\}/);
  });

  test("checkout and product page prefills catch failures", () => {
    assert.match(checkout, /setEmail\(\(v\) => v \|\| profile\?\.delivery_email \|\| user\.email \|\| ""\);\s*\}\)\.catch\(\(\) => \{/);
    assert.match(product, /\}\)\(\)\.catch\(\(\) => \{\s*(?:\/\/[^\n]*\n\s*)*\}\);\s*return \(\) => \{ active = false; \};/);
  });
});
