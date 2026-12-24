/**
 * Safe browser storage helpers.
 *
 * Safari Private Mode, blocked site data, and WhatsApp, Instagram or Facebook in-app browsers can
 * make window.localStorage / window.sessionStorage throw a SecurityError when the property is
 * accessed, and setItem can throw QuotaExceededError when storage is full. Every app read, write
 * and remove should go through these helpers, which never throw: reads return null and writes or
 * removes return false when storage is missing (including on the server), blocked or full.
 */

export type BrowserStorageKind = "local" | "session";

export type SafeStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

type EnumerableStorageLike = Pick<Storage, "length" | "key" | "getItem">;

/** Returns the browser storage object, or null when it is missing, blocked or accessed on the server. */
export function getBrowserStorage(kind: BrowserStorageKind): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const storage = kind === "local" ? window.localStorage : window.sessionStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/** Reads a key. Returns null when the key is missing or storage is unavailable. Never throws. */
export function safeStorageGet(kind: BrowserStorageKind, key: string): string | null {
  try {
    const storage = getBrowserStorage(kind);
    if (!storage) return null;
    const value = storage.getItem(key);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** Writes a key. Returns false when storage is unavailable or full. Never throws. */
export function safeStorageSet(kind: BrowserStorageKind, key: string, value: string): boolean {
  try {
    const storage = getBrowserStorage(kind);
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Removes a key. Returns false when storage is unavailable. Never throws. */
export function safeStorageRemove(kind: BrowserStorageKind, key: string): boolean {
  try {
    const storage = getBrowserStorage(kind);
    if (!storage) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a key from localStorage first, then sessionStorage. Useful for order access tokens that
 * checkout saves to both, so a blocked localStorage still finds the sessionStorage copy.
 */
export function safeStorageGetEither(key: string): string | null {
  return safeStorageGet("local", key) ?? safeStorageGet("session", key);
}

/** Reads and parses a JSON value. Returns the fallback for missing, invalid or unreadable data. */
export function safeStorageGetJson<T>(kind: BrowserStorageKind, key: string, fallback: T): T {
  const raw = safeStorageGet(kind, key);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

/** Lists [key, value] pairs of a storage object. Returns no entries when storage is unreadable. */
export function safeStorageEntries(storage: EnumerableStorageLike | null | undefined): Array<[string, string | null]> {
  const out: Array<[string, string | null]> = [];
  if (!storage) return out;
  try {
    const length = storage.length;
    if (typeof length !== "number" || !Number.isFinite(length)) return out;
    for (let i = 0; i < length; i += 1) {
      const key = storage.key(i);
      if (key) out.push([key, storage.getItem(key)]);
    }
  } catch {
    /* storage unavailable */
  }
  return out;
}

/**
 * A Storage-shaped adapter for libraries (such as the Supabase auth client) that call storage
 * methods directly. Each method goes through the safe helpers, so blocked or full storage makes
 * the session live in memory for this page instead of throwing.
 */
export function createSafeStorageAdapter(kind: BrowserStorageKind = "local"): SafeStorageLike {
  return {
    getItem: (key) => safeStorageGet(kind, key),
    setItem: (key, value) => {
      safeStorageSet(kind, key, value);
    },
    removeItem: (key) => {
      safeStorageRemove(kind, key);
    },
  };
}
