/**
 * Non-blocking database read timeout.
 *
 * Races a database read against a timer so a hung or very slow database turns into a clean, generic
 * error (which the safe catalog error middleware and route resilience turn into the friendly HTTP 503
 * unavailable page) instead of a raw platform gateway timeout. The read receives an AbortSignal so
 * clients that support cancellation (Supabase query builders via .abortSignal) stop the request, and
 * Promise.race still bounds the wait if a client ignores the abort. The timer is always cleared.
 */

/** Upper bound for one public catalog read. */
export const CATALOG_DB_TIMEOUT_MS = 4500;

/** Generic timeout message. Never names configuration or environment variables. */
export const DB_TIMEOUT_MESSAGE = "The catalog is temporarily unavailable.";

export type DbTimeoutOptions = {
  timeoutMs?: number;
  message?: string;
};

export function isDbTimeoutError(error: unknown, message: string = DB_TIMEOUT_MESSAGE): boolean {
  return error instanceof Error && error.message === message;
}

/**
 * Runs read(signal) and rejects with a generic Error(message) if it has not settled within timeoutMs.
 * Errors thrown by the read itself are rethrown unchanged, unless the read failed because of the
 * timeout abort, in which case the generic timeout error is thrown.
 */
export async function withDbTimeout<T>(
  read: (signal: AbortSignal) => PromiseLike<T> | T,
  options?: DbTimeoutOptions,
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? CATALOG_DB_TIMEOUT_MS;
  const message = options?.message ?? DB_TIMEOUT_MESSAGE;
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        // Abort listeners must never hide the timeout itself.
      }
      reject(new Error(message));
    }, timeoutMs);
  });

  let work: Promise<T>;
  try {
    work = Promise.resolve(read(controller.signal));
  } catch (error) {
    work = Promise.reject(error);
  }
  // A late settlement after the timeout must never become an unhandled rejection.
  work.catch(() => undefined);

  try {
    return await Promise.race([work, timeout]);
  } catch (error) {
    if (timedOut) throw new Error(message);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
