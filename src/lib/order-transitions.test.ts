import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  ADMIN_SETTABLE_ORDER_STATUSES,
  ALLOWED_ORDER_TRANSITIONS,
  ORDER_STATUSES,
  assertValidOrderTransition,
  canTransitionOrderStatus,
  getAllowedNextOrderStatuses,
  getOrderTransitionError,
  isKnownOrderStatus,
  isTerminalOrderStatus,
} from "./order-transitions";

// Expected graph, written independently of the implementation.
const EXPECTED: Record<string, string[]> = {
  pending: ["paid", "cancelled"],
  pending_payment: ["paid", "cancelled"],
  payment_submitted: ["paid", "rejected", "cancelled", "refunded"],
  paid: ["rejected", "cancelled", "refunded"],
  verified: ["processing", "delivered", "cancelled", "refunded"],
  processing: ["delivered", "cancelled", "refunded"],
  delivered: ["refunded"],
  fulfilled: ["refunded"],
  completed: ["refunded"],
  rejected: ["paid", "cancelled", "refunded"],
  failed: ["paid", "cancelled", "refunded"],
  cancelled: [],
  refunded: [],
};

const DB_ENUM = ["pending", "processing", "paid", "failed", "cancelled", "refunded", "fulfilled", "completed", "pending_payment", "payment_submitted", "verified", "rejected", "delivered"];
const UNKNOWN = ["", "future_status", "PAID", "paid ", "toString", "__proto__", "constructor"];

describe("order-state transition graph", () => {
  test("covers exactly the 13 database enum values", () => {
    const types = readFileSync(new URL("../../src/integrations/supabase/types.ts", import.meta.url), "utf8");
    const block = types.slice(types.indexOf("      order_status:\n"), types.indexOf("      product_status:"));
    const declared = [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);
    assert.deepEqual([...declared].sort(), [...DB_ENUM].sort());
    assert.deepEqual([...ORDER_STATUSES].sort(), [...DB_ENUM].sort());
    assert.deepEqual(Object.keys(ALLOWED_ORDER_TRANSITIONS).sort(), [...DB_ENUM].sort());
  });

  test("admin targets match the updateOrderStatus server validator", () => {
    const admin = readFileSync(new URL("./admin.functions.ts", import.meta.url), "utf8");
    const m = admin.match(/const orderStatus = z\.enum\(\[([^\]]+)\]\)/);
    assert.ok(m);
    const targets = [...m![1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!);
    assert.deepEqual(targets, [...ADMIN_SETTABLE_ORDER_STATUSES]);
  });

  test("every status pair in the full matrix is allowed or refused exactly as specified", () => {
    let pairs = 0;
    for (const from of DB_ENUM) {
      for (const to of DB_ENUM) {
        pairs++;
        const same = from === to;
        const expected = same || EXPECTED[from]!.includes(to);
        assert.equal(canTransitionOrderStatus(from, to), expected, `${from} -> ${to}`);
        if (expected) {
          assert.doesNotThrow(() => assertValidOrderTransition(from, to), `${from} -> ${to}`);
          assert.equal(getOrderTransitionError(from, to), null);
        } else {
          assert.throws(() => assertValidOrderTransition(from, to), (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.ok(error.message.length > 10, "clear message");
            assert.match(error.message, /cannot|final|not a recognised/);
            return true;
          }, `${from} -> ${to} should be refused`);
        }
        if (!same) {
          assert.equal(getAllowedNextOrderStatuses(from).includes(to as never), EXPECTED[from]!.includes(to), `next list ${from} -> ${to}`);
        }
      }
      assert.deepEqual([...getAllowedNextOrderStatuses(from)], EXPECTED[from], from);
    }
    assert.equal(pairs, 169);
  });

  test("allowed targets are always admin-settable statuses", () => {
    for (const from of DB_ENUM) {
      for (const to of ALLOWED_ORDER_TRANSITIONS[from as keyof typeof ALLOWED_ORDER_TRANSITIONS]) {
        assert.ok((ADMIN_SETTABLE_ORDER_STATUSES as readonly string[]).includes(to), `${from} -> ${to}`);
        assert.notEqual(from, to);
      }
    }
  });

  test("fulfilment statuses are never reachable from an unverified state through the admin setter", () => {
    for (const from of ["pending", "pending_payment", "payment_submitted", "paid", "rejected", "failed"]) {
      for (const to of ["verified", "processing", "delivered"]) {
        assert.equal(canTransitionOrderStatus(from, to), false, `${from} -> ${to}`);
      }
    }
  });

  test("terminal states are locked", () => {
    for (const status of DB_ENUM) {
      assert.equal(isTerminalOrderStatus(status), status === "cancelled" || status === "refunded", status);
    }
    for (const from of ["cancelled", "refunded"]) {
      for (const to of DB_ENUM.filter((s) => s !== from)) {
        assert.equal(canTransitionOrderStatus(from, to), false);
        assert.throws(() => assertValidOrderTransition(from, to), new RegExp(`This order is ${from}, which is final`));
      }
    }
  });

  test("delivered and its legacy aliases can only be refunded", () => {
    for (const from of ["delivered", "fulfilled", "completed"]) {
      assert.deepEqual([...getAllowedNextOrderStatuses(from)], ["refunded"]);
      for (const to of ["pending", "pending_payment", "cancelled", "processing", "verified", "paid", "rejected"]) {
        assert.equal(canTransitionOrderStatus(from, to), false, `${from} -> ${to}`);
      }
    }
  });

  test("rejected and failed orders can be recovered, cancelled or refunded", () => {
    for (const from of ["rejected", "failed"]) {
      assert.equal(canTransitionOrderStatus(from, "paid"), true);
      assert.equal(canTransitionOrderStatus(from, "cancelled"), true);
      assert.equal(canTransitionOrderStatus(from, "refunded"), true);
    }
  });

  test("unknown statuses are rejected safely", () => {
    for (const bad of UNKNOWN) {
      assert.equal(isKnownOrderStatus(bad), false, bad);
      assert.deepEqual([...getAllowedNextOrderStatuses(bad)], []);
      assert.equal(isTerminalOrderStatus(bad), false);
      for (const to of [...DB_ENUM, ...UNKNOWN]) {
        assert.equal(canTransitionOrderStatus(bad, to), false, `${bad} -> ${to}`);
        assert.throws(() => assertValidOrderTransition(bad, to), /unrecognised status/);
      }
      for (const from of DB_ENUM) {
        assert.equal(canTransitionOrderStatus(from, bad), false, `${from} -> ${bad}`);
        assert.throws(() => assertValidOrderTransition(from, bad));
      }
    }
    assert.equal(isKnownOrderStatus(null), false);
    assert.equal(isKnownOrderStatus(undefined), false);
  });

  test("refusal messages are plain English and list the allowed next statuses", () => {
    assert.equal(
      getOrderTransitionError("paid", "delivered"),
      "An order that is paid cannot be changed to delivered. Allowed next statuses: rejected, cancelled, refunded.",
    );
    assert.equal(
      getOrderTransitionError("pending_payment", "refunded"),
      "An order that is pending payment cannot be changed to refunded. Allowed next statuses: paid, cancelled.",
    );
    assert.equal(getOrderTransitionError("refunded", "paid"), "This order is refunded, which is final, so its status cannot be changed.");
  });

  test("the transition table cannot be mutated at runtime", () => {
    assert.ok(Object.isFrozen(ALLOWED_ORDER_TRANSITIONS));
  });
});

describe("updateOrderStatus enforces the graph on the server", () => {
  const admin = readFileSync(new URL("./admin.functions.ts", import.meta.url), "utf8");
  const start = admin.indexOf("export const updateOrderStatus");
  const handler = admin.slice(start, admin.indexOf("export const addOrderNote"));

  test("reads the current status once, checks the transition, then applies the existing payment gate, then writes", () => {
    const read = handler.indexOf('.select("id, total_minor, status")');
    const noop = handler.indexOf("isSameOrderStatus(order.status, data.status)");
    const check = handler.indexOf("assertValidOrderTransition(order.status, data.status)");
    const gate = handler.indexOf("hasVerifiedOrderPayment(");
    const write = handler.indexOf(".update({ status: data.status");
    const event = handler.indexOf('from("order_status_events").insert');
    assert.ok(read > 0 && noop > read && check > noop && gate > check && write > gate && event > write);
    assert.equal(handler.split('.select("id, total_minor, status")').length - 1, 1, "single order read");
    assert.match(handler, /await assertAdmin\(context as Ctx\);[\s\S]*\.select\("id, total_minor, status"\)/);
  });

  test("keeps the existing payment-verification gate conditions", () => {
    assert.match(handler, /\["verified", "processing", "delivered"\]\.includes\(data\.status\)/);
    assert.match(handler, /!hasVerifiedOrderPayment\(order\.id, order\.total_minor, proofs \?\? \[\]\)/);
    assert.match(handler, /!\["verified", "processing", "delivered"\]\.includes\(order\.status\)\) throw new Error\(PAYMENT_GATE_ERROR\)/);
  });

  test("updates only if the status is still the one that was validated", () => {
    assert.match(handler, /\.eq\("id", data\.id\)\.eq\("status", order\.status\)\.select\("id"\)/);
  });

  test("other status writers keep their own conditional checks", () => {
    assert.match(admin, /\.eq\("status", "payment_submitted"\)/);
  });
});
