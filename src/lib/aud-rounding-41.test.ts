import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { formatAudGuide, NPR_PER_AUD_GUIDE, nprMinorToAudGuide, roundUpAudHalfDollar } from "./format";

describe("AUD guide rounds up to the next A$0.50", () => {
  test("roundUpAudHalfDollar follows the owner's examples", () => {
    const cases: Array<[number, number]> = [
      [1.2, 1.5], [9.99, 10], [1.01, 1.5], [1.5, 1.5], [1.51, 2], [10, 10], [0.01, 0.5], [0.5, 0.5], [0.51, 1],
      [19.99, 20], [2.5, 2.5], [3.5, 3.5], [10.5, 10.5], [1, 1], [2, 2], [155 / 90, 2],
    ];
    for (const [input, expected] of cases) assert.equal(roundUpAudHalfDollar(input), expected, String(input));
  });

  test("roundUpAudHalfDollar ignores floating-point noise just above a step", () => {
    assert.equal(roundUpAudHalfDollar(0.1 + 0.2), 0.5);
    assert.equal(roundUpAudHalfDollar(1.5 + Number.EPSILON), 1.5);
    assert.equal(roundUpAudHalfDollar(3.5 + 1e-12), 3.5);
    assert.equal(roundUpAudHalfDollar(10 + 1e-12), 10);
    assert.equal(roundUpAudHalfDollar(0.30000000000000004), 0.5);
    assert.equal(roundUpAudHalfDollar(1.5000000000000002), 1.5);
    // Differences within 1e-9 of a step are floating-point noise, so they stay on the step.
    assert.equal(roundUpAudHalfDollar(1.0000000001), 1);
    // A real amount above a whole dollar or half dollar still rounds up.
    assert.equal(roundUpAudHalfDollar(1.000001), 1.5);
    assert.equal(roundUpAudHalfDollar(3.500001), 4);
    assert.equal(roundUpAudHalfDollar(1.4999999), 1.5);
  });

  test("every half-dollar step from A$0.50 to A$500 stays on itself, and a paisa above moves up", () => {
    for (let halves = 1; halves <= 1000; halves += 1) {
      const aud = halves / 2;
      assert.equal(roundUpAudHalfDollar(aud), aud, String(aud));
      assert.equal(roundUpAudHalfDollar(aud + 0.001), aud + 0.5, String(aud));
      const paisa = halves * NPR_PER_AUD_GUIDE * 50;
      assert.equal(nprMinorToAudGuide(paisa), aud, "paisa " + paisa);
      assert.equal(nprMinorToAudGuide(paisa + 1), aud + 0.5, "paisa " + (paisa + 1));
      if (paisa > 1) assert.equal(nprMinorToAudGuide(paisa - 1), aud, "paisa " + (paisa - 1));
    }
  });

  test("nprMinorToAudGuide converts paisa exactly", () => {
    assert.equal(nprMinorToAudGuide(15500), 2);
    assert.equal(nprMinorToAudGuide(9000), 1);
    assert.equal(nprMinorToAudGuide(13500), 1.5);
    assert.equal(nprMinorToAudGuide(13600), 2);
    assert.equal(nprMinorToAudGuide(1), 0.5);
    assert.equal(nprMinorToAudGuide(4500), 0.5);
    assert.equal(nprMinorToAudGuide(4501), 1);
    assert.equal(nprMinorToAudGuide(90000), 10);
    // Non-integer paisa falls back to the decimal path.
    assert.equal(nprMinorToAudGuide(13500.5), 2);
  });

  test("formatAudGuide shows the rounded guide and keeps the existing null cases", () => {
    assert.equal(formatAudGuide(15500), "≈ A$2.00 guide");
    assert.equal(formatAudGuide(9000), "≈ A$1.00 guide");
    assert.equal(formatAudGuide(13500), "≈ A$1.50 guide");
    assert.equal(formatAudGuide(13600), "≈ A$2.00 guide");
    assert.equal(formatAudGuide(12500), "≈ A$1.50 guide");
    assert.equal(formatAudGuide(NPR_PER_AUD_GUIDE * 100), "≈ A$1.00 guide");
    assert.equal(formatAudGuide(0), null);
    assert.equal(formatAudGuide(-1), null);
    assert.equal(formatAudGuide(-15500), null);
    assert.equal(formatAudGuide(Number.NaN), null);
    assert.equal(formatAudGuide(Number.POSITIVE_INFINITY), null);
    assert.equal(formatAudGuide(Number.NEGATIVE_INFINITY), null);
  });

  test("the displayed guide is never below the raw conversion", () => {
    for (let paisa = 1; paisa <= 200000; paisa += 7) {
      const shown = Number(formatAudGuide(paisa)!.replace(/[^0-9.]/g, ""));
      const raw = paisa / 100 / NPR_PER_AUD_GUIDE;
      assert.ok(shown >= raw - 1e-9, paisa + " shown " + shown + " raw " + raw);
      assert.ok(shown - raw < 0.5 + 1e-9, paisa + " rounded up by more than 0.50");
      assert.equal(Math.round(shown * 2), shown * 2, paisa + " not on a 0.50 step");
    }
  });
});
