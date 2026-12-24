/**
 * Blob URL helpers that never leak object URLs.
 *
 * URL.createObjectURL keeps the whole Blob in memory until it is revoked. On mobile browsers, picking
 * several images or downloading several files without revoking can hold many megabytes. These helpers
 * track the URLs they create and never throw.
 */

export const DOWNLOAD_REVOKE_DELAY_MS = 60_000;

type UrlApi = Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;

function urlApi(): UrlApi | null {
  try {
    return typeof URL !== "undefined" && typeof URL.createObjectURL === "function" ? URL : null;
  } catch {
    return null;
  }
}

/** Creates a blob URL, or null when object URLs are unavailable or creation fails. Never throws. */
export function createObjectUrlSafely(blob: Blob): string | null {
  try {
    return urlApi()?.createObjectURL(blob) ?? null;
  } catch {
    return null;
  }
}

/** Revokes a blob URL created by this module. Ignores null, non-blob URLs and revoke failures. */
export function revokeObjectUrlSafely(url: string | null | undefined): void {
  if (typeof url !== "string" || !url.startsWith("blob:")) return;
  try {
    urlApi()?.revokeObjectURL(url);
  } catch {
    /* ignore */
  }
}

/**
 * Holds at most one live preview URL. Replacing the preview revokes the previous URL, and clearing it
 * (or unmounting the owner) revokes the current one.
 */
export function createPreviewUrlHolder() {
  let current: string | null = null;
  return {
    /** Revokes the previous preview and returns a new blob URL for the file (null when there is no file). */
    replace(file: Blob | null | undefined): string | null {
      revokeObjectUrlSafely(current);
      current = file ? createObjectUrlSafely(file) : null;
      return current;
    },
    /** Revokes the current preview, if any. */
    clear(): void {
      revokeObjectUrlSafely(current);
      current = null;
    },
    current(): string | null {
      return current;
    },
  };
}

export type DownloadEnvironment = {
  document?: Document | null | undefined;
  schedule?: ((callback: () => void, ms: number) => unknown) | undefined;
};

/**
 * Starts a file download from text and revokes its blob URL afterwards. The link is attached to the
 * document while it is clicked (Firefox ignores clicks on detached links), removed straight away, and
 * the URL is revoked after a delay long enough for slow mobile browsers to start the download.
 * Returns false when the download could not be started; the URL is revoked immediately in that case.
 */
export function downloadTextFile(
  filename: string,
  text: string,
  type: string,
  env: DownloadEnvironment = {},
): boolean {
  let url: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    const doc = env.document === undefined ? (typeof document !== "undefined" ? document : null) : env.document;
    if (!doc?.body) return false;
    url = createObjectUrlSafely(new Blob([text], { type }));
    if (!url) return false;
    anchor = doc.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    doc.body.appendChild(anchor);
    anchor.click();
    const created = url;
    const schedule = env.schedule ?? ((callback, ms) => setTimeout(callback, ms));
    schedule(() => revokeObjectUrlSafely(created), DOWNLOAD_REVOKE_DELAY_MS);
    url = null;
    return true;
  } catch {
    return false;
  } finally {
    if (url) revokeObjectUrlSafely(url);
    try {
      if (anchor?.parentNode) anchor.parentNode.removeChild(anchor);
    } catch {
      /* ignore */
    }
  }
}
