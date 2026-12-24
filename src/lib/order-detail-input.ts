import { contactKind } from "@/lib/product-help";

/** Mobile keyboard, autofill and capitalisation hints for an input element. */
export type OrderDetailInputAttrs = {
  type?: "email" | "tel";
  inputMode?: "email" | "tel" | "numeric";
  autoComplete?: string;
  autoCapitalize?: "none" | "words";
  spellCheck?: false;
};

const DIGITS_ONLY_ID = /player id|user id|\buid\b|zone id/i;
const GAME_IDENTIFIER = /player|\bid\b|uid|nickname|in-game|username|server|zone|tag|account/i;

/**
 * Hints for a product's order-detail field (Player ID, Zone ID, email address, ...), chosen from its label
 * with the same rules the field validation uses. Game identifiers never autofill the shopper's own contact
 * details, and fields that are letters and digits turn off autocapitalise and spell-check so phones do not
 * change or underline copied IDs.
 */
export function orderDetailInputAttrs(label: string): OrderDetailInputAttrs {
  const kind = contactKind(label);
  if (kind === "email") {
    return { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false };
  }
  if (kind === "phone") {
    return { type: "tel", inputMode: "tel", autoComplete: "tel" };
  }
  if (DIGITS_ONLY_ID.test(label)) {
    return { inputMode: "numeric", autoComplete: "off", autoCapitalize: "none", spellCheck: false };
  }
  if (GAME_IDENTIFIER.test(label)) {
    return { autoComplete: "off", autoCapitalize: "none", spellCheck: false };
  }
  return { autoComplete: "off", spellCheck: false };
}
