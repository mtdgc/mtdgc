/**
 * Calm, customer-facing wording for failures caused by the shopper's own connection.
 *
 * Browsers reject fetch with raw TypeError text when the device is offline or the connection drops:
 * "Failed to fetch" (Chrome), "Load failed" (Safari), "NetworkError when attempting to fetch resource"
 * (Firefox) or "The Internet connection appears to be offline" (older Safari). Supabase wraps the same
 * failures in AuthRetryableFetchError. None of that text should ever reach a shopper, so callers map a
 * failed request to a fixed offline message when the failure is a network drop, and keep their normal
 * safe message otherwise.
 */

export const OFFLINE_CUSTOMER_MESSAGE =
  "You appear to be offline or your connection dropped. Check your internet connection and try again.";

const NETWORK_FAILURE_PATTERN =
  /failed to fetch|load failed|networkerror|network request failed|network connection was lost|internet connection appears to be offline|err_internet_disconnected|err_network_changed|err_connection_(?:reset|refused|closed|timed_out)/i;

function browserReportsOffline(): boolean {
  try {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  } catch {
    return false;
  }
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as { message?: unknown; name?: unknown };
    return [record.name, record.message].filter((part) => typeof part === "string").join(" ");
  }
  return "";
}

/**
 * True when a failed request looks like an offline device or a dropped connection. Also true when the
 * browser itself reports the device as offline. Never throws.
 */
export function isOfflineFailure(error: unknown): boolean {
  try {
    if (browserReportsOffline()) return true;
    const seen = new Set<unknown>();
    let current: unknown = error;
    for (let depth = 0; depth < 4 && current != null && !seen.has(current); depth += 1) {
      seen.add(current);
      const text = textOf(current);
      if (NETWORK_FAILURE_PATTERN.test(text)) return true;
      if (/AuthRetryableFetchError/.test(text)) return true;
      current = typeof current === "object" ? (current as { cause?: unknown }).cause : undefined;
    }
    return false;
  } catch {
    return false;
  }
}

/** The offline message when the failure is a network drop, otherwise the caller's normal safe message. */
export function customerFailureMessage(error: unknown, fallback: string): string {
  return isOfflineFailure(error) ? OFFLINE_CUSTOMER_MESSAGE : fallback;
}
