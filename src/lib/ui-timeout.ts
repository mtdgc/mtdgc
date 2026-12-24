/**
 * Bounds how long the UI waits for a customer write (profile save, support request).
 * The request itself is never aborted: if it finishes after the timeout, its late result is ignored
 * and never becomes an unhandled rejection. The caller shows a retry message and clears its busy state.
 */

/** Upper bound for how long a save or submit button stays busy. */
export const UI_WRITE_TIMEOUT_MS = 15000;

export const UI_TIMEOUT_MESSAGE = "ui-timeout";

export function isUiTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.message === UI_TIMEOUT_MESSAGE;
}

export async function withUiTimeout<T>(work: PromiseLike<T>, timeoutMs: number = UI_WRITE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = Promise.resolve(work);
  pending.catch(() => undefined);
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(UI_TIMEOUT_MESSAGE)), timeoutMs);
  });
  try {
    return await Promise.race([pending, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
