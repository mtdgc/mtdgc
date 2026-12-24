import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";

/**
 * Load-error banner for admin tabs and panels, with a focus-preserving Retry button and a polite status.
 * The banner and its Retry button stay mounted while a retry runs (the button uses aria-disabled and aria-busy
 * instead of native disabled), so keyboard focus stays on Retry when the retry fails.
 */
export function AdminLoadError({
  message,
  retrying,
  retryStatus,
  onRetry,
  statusId,
  className = "mt-4",
}: {
  message: string;
  retrying: boolean;
  retryStatus: string;
  onRetry: () => void;
  statusId: string;
  className?: string;
}) {
  return (
    <div role="alert" className={className + " rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"} data-admin-load-error>
      <p>{message}</p>
      <FocusSafeRetryButton retrying={retrying} onRetry={onRetry} statusId={statusId} label="Try again" className="mt-3" />
      <RetryStatus id={statusId} message={retryStatus} />
    </div>
  );
}
