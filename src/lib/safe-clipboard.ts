/**
 * Safe clipboard copy.
 *
 * Tries navigator.clipboard.writeText first, then a temporary offscreen textarea with
 * document.execCommand("copy") for browsers or in-app webviews where the async Clipboard API is
 * missing or rejected (no permission, insecure context, lost user activation). Always resolves to
 * a boolean and never throws or rejects.
 */

export const COPY_SUCCESS_MESSAGE = "Copied";
export const COPY_FAILURE_MESSAGE = "Could not copy automatically. Please select and copy manually.";

export type ClipboardEnvironment = {
  clipboard?: { writeText?: ((text: string) => Promise<void>) | undefined } | null | undefined;
  document?: Document | null | undefined;
};

function defaultEnvironment(): ClipboardEnvironment {
  const env: ClipboardEnvironment = {};
  try {
    env.clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
  } catch {
    env.clipboard = null;
  }
  try {
    env.document = typeof document !== "undefined" ? document : null;
  } catch {
    env.document = null;
  }
  return env;
}

function legacyCopy(text: string, doc: Document | null | undefined): boolean {
  if (!doc || typeof doc.execCommand !== "function" || !doc.body) return false;
  let area: HTMLTextAreaElement | null = null;
  const previouslyFocused = (() => {
    try {
      return doc.activeElement as HTMLElement | null;
    } catch {
      return null;
    }
  })();
  try {
    area = doc.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.setAttribute("tabindex", "-1");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "-9999px";
    area.style.width = "1px";
    area.style.height = "1px";
    area.style.opacity = "0";
    area.style.fontSize = "16px";
    doc.body.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    try {
      area.setSelectionRange(0, text.length);
    } catch {
      /* some browsers do not support setSelectionRange on readonly textareas */
    }
    return doc.execCommand("copy") === true;
  } catch {
    return false;
  } finally {
    try {
      if (area && area.parentNode) area.parentNode.removeChild(area);
    } catch {
      /* ignore */
    }
    try {
      previouslyFocused?.focus?.({ preventScroll: true });
    } catch {
      /* ignore */
    }
  }
}

/**
 * Copies text to the clipboard. Resolves true when either the async Clipboard API or the legacy
 * fallback succeeded, and false when both failed or are unavailable. Never rejects.
 */
export async function copyTextSafely(text: string, env: ClipboardEnvironment = defaultEnvironment()): Promise<boolean> {
  try {
    const writeText = env.clipboard?.writeText;
    if (typeof writeText === "function") {
      await env.clipboard!.writeText!(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    return legacyCopy(text, env.document);
  } catch {
    return false;
  }
}
