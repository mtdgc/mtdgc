import { getBrowserStorage } from "./safe-storage";

export type CartLine = {
  sku: string;
  productSlug: string;
  productName: string;
  variantName: string;
  priceMinor: number;
  image: string | null;
  region?: string;
  /** Listing currency; missing means NPR (carts saved before AUD support). */
  currency?: "NPR" | "AUD";
  categorySlug?: string | undefined;
  quantity: number;
  fields?: Record<string, string>;
};

export const MAX_QTY = 10;
/** Upper bound on distinct cart lines restored from browser storage. */
export const MAX_CART_LINES = 50;
/** Browser storage key for the cart. */
export const CART_STORAGE_KEY = "mtdgc.cart.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Restore only valid, purchasable cart snapshots. Invalid entries are discarded
 * individually so one damaged browser-storage entry cannot erase valid items.
 */
export function parseStoredCart(raw: string | null): CartLine[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const lines = parsed.flatMap((value): CartLine[] => {
    if (!isRecord(value)) return [];

    const { sku, productSlug, productName, variantName, priceMinor } = value;
    if (
      !nonEmptyString(sku) ||
      !nonEmptyString(productSlug) ||
      productSlug.startsWith("sample-") ||
      !nonEmptyString(productName) ||
      !nonEmptyString(variantName) ||
      !Number.isSafeInteger(priceMinor) ||
      (priceMinor as number) <= 0
    ) {
      return [];
    }

    const rawQuantity = value["quantity"];
    const quantity = rawQuantity === undefined
      ? 1
      : Number.isSafeInteger(rawQuantity) && (rawQuantity as number) > 0
        ? Math.min(MAX_QTY, rawQuantity as number)
        : null;
    if (quantity === null) return [];

    const image = value["image"] === undefined || value["image"] === null
      ? null
      : typeof value["image"] === "string"
        ? value["image"]
        : null;
    // A stored currency must be one checkout supports. Missing or null means NPR (carts saved before AUD
    // support); any other value ("USD", "aud", "") is dropped instead of being silently priced as NPR.
    const rawCurrency = value["currency"];
    if (rawCurrency !== undefined && rawCurrency !== null && rawCurrency !== "NPR" && rawCurrency !== "AUD") {
      return [];
    }
    const region = typeof value["region"] === "string" ? value["region"] : undefined;
    const categorySlug = typeof value["categorySlug"] === "string" ? value["categorySlug"] : undefined;
    const currency = value["currency"] === "AUD" ? "AUD" as const : undefined;
    const fields = isRecord(value["fields"])
      ? Object.fromEntries(Object.entries(value["fields"]).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
      : undefined;

    return [{
      sku,
      productSlug,
      productName,
      variantName,
      priceMinor: priceMinor as number,
      image,
      ...(region !== undefined ? { region } : {}),
      ...(currency ? { currency } : {}),
      ...(categorySlug !== undefined ? { categorySlug } : {}),
      quantity,
      ...(fields && Object.keys(fields).length ? { fields } : {}),
    }];
  });

  return mergeDuplicateLines(lines).slice(0, MAX_CART_LINES);
}

/**
 * Two stored entries with the same SKU would share one React key and one set of quantity controls,
 * so they are merged into the first entry with the quantities added (still capped at MAX_QTY).
 */
function mergeDuplicateLines(lines: CartLine[]): CartLine[] {
  const merged: CartLine[] = [];
  const indexBySku = new Map<string, number>();
  for (const line of lines) {
    const at = indexBySku.get(line.sku);
    if (at === undefined) {
      indexBySku.set(line.sku, merged.length);
      merged.push(line);
    } else {
      const existing = merged[at]!;
      merged[at] = { ...existing, quantity: Math.min(MAX_QTY, existing.quantity + line.quantity) };
    }
  }
  return merged;
}

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

/**
 * Read the saved cart without ever throwing. Accessing window.localStorage itself can throw a
 * SecurityError when storage is blocked, and getItem can throw in restricted browsers, so the
 * storage getter is called inside the try block and any failure restores an empty cart.
 */
export function readStoredCart(getStorage: () => ReadableStorage | null | undefined = () => getBrowserStorage("local")): CartLine[] {
  try {
    const storage = getStorage();
    if (!storage) return [];
    return parseStoredCart(storage.getItem(CART_STORAGE_KEY));
  } catch {
    return [];
  }
}

/**
 * Save the cart without ever throwing. Returns false when storage is unavailable or full
 * (SecurityError, QuotaExceededError), so the in-memory cart keeps working for this visit.
 */
export function writeStoredCart(getStorage: () => WritableStorage | null | undefined = () => getBrowserStorage("local"), lines: CartLine[]): boolean {
  try {
    const storage = getStorage();
    if (!storage) return false;
    storage.setItem(CART_STORAGE_KEY, JSON.stringify(lines));
    return true;
  } catch {
    return false;
  }
}

/** Minimal shape of a browser StorageEvent used by cart sync. */
export type CartStorageEventLike = {
  key: string | null;
  newValue: string | null;
  storageArea?: unknown;
};

/**
 * Cross-tab cart sync. Returns the cart another tab saved, or null when the event is unrelated
 * (another storage area such as sessionStorage, or another key) so this tab keeps its current cart.
 * A cleared storage (key === null) restores an empty cart. Corrupted values restore only valid lines
 * through parseStoredCart and never throw.
 */
export function cartLinesFromStorageEvent(
  event: CartStorageEventLike,
  localStorageArea?: unknown,
): CartLine[] | null {
  try {
    if (
      event.storageArea !== undefined &&
      event.storageArea !== null &&
      localStorageArea !== undefined &&
      localStorageArea !== null &&
      event.storageArea !== localStorageArea
    ) {
      return null;
    }
  } catch {
    // Accessing storageArea can throw in restricted browsers; fall through to the key check.
  }
  if (event.key === null) return [];
  if (event.key !== CART_STORAGE_KEY) return null;
  return parseStoredCart(event.newValue);
}
