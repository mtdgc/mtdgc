export type CopyButtonState = "idle" | "copied" | "failed";

/** How long the copy confirmation (or the manual-copy hint after a failure) stays visible. */
export function copyFeedbackResetMs(ok: boolean): number {
  return ok ? 2500 : 8000;
}

/** The account number exactly as it should be pasted into a banking app (all whitespace removed). */
export function accountNumberForCopy(value: string): string {
  return value.replace(/\s+/g, "");
}
