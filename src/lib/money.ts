/**
 * Decimal money rounding helpers.
 *
 * JavaScript numbers are binary floats, so multiplying a typed decimal amount by 100 can land just
 * below a half-cent boundary (for example 1.005 * 100 = 100.49999999999999, and 8.165 * 100 =
 * 816.4999999999999). Plain Math.round(value * 100) then rounds those amounts down by one paisa or
 * cent. These helpers round the shortest decimal representation of the number instead, so amounts
 * that were typed with three or more decimals round half away from zero exactly as written.
 */

/**
 * Round a finite amount to 2 decimal places, half away from zero, using its decimal text.
 * Non-finite values are returned unchanged so callers can reject them explicitly.
 */
export function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return value;
  // Beyond 2^53 every representable number is a whole integer, so there is nothing to round.
  if (Math.abs(value) >= Number.MAX_SAFE_INTEGER) return value;
  const negative = value < 0;
  const [mantissa = "0", exponentText] = Math.abs(value).toString().split("e");
  const exponent = exponentText ? Number(exponentText) : 0;
  const [whole = "0", fraction = ""] = mantissa.split(".");
  const digits = whole + fraction;
  // Position of the decimal point inside "digits" after applying any exponent.
  const point = whole.length + exponent;
  // Work in hundredths: keep digits up to 2 places past the point and look at the next digit.
  const keep = point + 2;
  let scaled: number;
  if (keep <= 0) {
    // |value| < 0.001 (or the kept part is empty): only exactly 0.005 and above can round to 0.01.
    scaled = keep === 0 && Number(digits[0] ?? "0") >= 5 ? 1 : 0;
  } else {
    const keptText = digits.slice(0, keep).padEnd(keep, "0");
    scaled = Number(keptText);
    const nextDigit = keep < digits.length ? Number(digits[keep]) : 0;
    if (nextDigit >= 5) scaled += 1;
  }
  const rounded = scaled / 100;
  if (rounded === 0) return 0;
  return negative ? -rounded : rounded;
}

/**
 * Convert a typed non-negative decimal price (commas already stripped) to integer minor units,
 * rounding half up to the nearest minor unit. Returns null when the text is not a plain decimal.
 */
export function decimalTextToMinorUnits(text: string): number | null {
  const cleaned = text.trim();
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  const minor = Math.round(roundMoney2(value) * 100);
  return Number.isSafeInteger(minor) ? minor : null;
}
