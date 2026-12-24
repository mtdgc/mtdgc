import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { ADMIN_RETRY_FAILED_STATUS, ADMIN_RETRY_SUCCEEDED_STATUS, ADMIN_RETRYING_STATUS } from "@/lib/admin-safe-errors";

export type AdminRetryOutcome = "idle" | "retrying" | "failed" | "succeeded";

/**
 * Retry state for an admin load-error banner.
 * While retrying, the caller keeps its error message set so the banner and Retry button stay mounted and
 * keyboard focus stays on Retry if the retry fails. After success the banner goes away and
 * useFocusHeadingAfterRetry moves focus to the section heading.
 */
export function useAdminRetry() {
  const [outcome, setOutcome] = useState<AdminRetryOutcome>("idle");
  const busy = useRef(false);
  const run = useCallback(async (attempt: () => Promise<boolean>) => {
    if (busy.current) return;
    busy.current = true;
    setOutcome("retrying");
    let ok = false;
    try {
      ok = await attempt();
    } catch {
      ok = false;
    } finally {
      busy.current = false;
    }
    setOutcome(ok ? "succeeded" : "failed");
  }, []);
  const reset = useCallback(() => setOutcome("idle"), []);
  const status =
    outcome === "retrying" ? ADMIN_RETRYING_STATUS : outcome === "failed" ? ADMIN_RETRY_FAILED_STATUS : outcome === "succeeded" ? ADMIN_RETRY_SUCCEEDED_STATUS : "";
  return { outcome, retrying: outcome === "retrying", run, reset, status };
}

/**
 * Moves focus to the section heading (which needs tabIndex={-1}) after a retry succeeds and the banner is gone.
 */
export function useFocusHeadingAfterRetry(outcome: AdminRetryOutcome, headingRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (outcome !== "succeeded") return;
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [outcome, headingRef]);
}
