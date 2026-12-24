import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { validateSupportTicketSubmission, type SupportSubmitResult } from "@/lib/support-submit";
import { withDbTimeout } from "@/lib/db-timeout";

/** Safe message when a support request cannot be saved right now. Names no database or configuration details. */
export const SUPPORT_SUBMIT_FAILED_MESSAGE =
  "We could not send your request right now. Please try again or message us on WhatsApp.";

/** Upper bound for the signed-in support ticket insert. */
export const SUPPORT_WRITE_TIMEOUT_MS = 8000;
const SUPPORT_WRITE_TIMEOUT_MESSAGE = "support-write-timeout";

/**
 * Saves a signed-in customer's support request.
 *
 * Only signed-in customers can raise a support request (support_tickets grants INSERT to authenticated
 * only), and the /support page keeps showing its sign-in prompt to signed-out visitors before calling
 * this function. requireSupabaseAuth verifies the caller's own bearer token, and the insert runs with
 * that token through the publishable-key client, so row level security still decides what can be
 * written and no service-role client is used. The ticket is always stored under the verified caller's
 * user id. Every outcome is a safe status envelope; raw database errors are never returned.
 */
export const submitSupportTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => data)
  .handler(async ({ data, context }): Promise<SupportSubmitResult> => {
    try {
      const validated = validateSupportTicketSubmission(data);
      if (!validated.ok) return { status: "invalid", message: validated.error };

      const { error } = await withDbTimeout(
        (signal) =>
          context.supabase
            .from("support_tickets")
            .insert({ user_id: context.userId, ...validated.data })
            .abortSignal(signal),
        { timeoutMs: SUPPORT_WRITE_TIMEOUT_MS, message: SUPPORT_WRITE_TIMEOUT_MESSAGE },
      );
      if (error) {
        console.error("[support] support request could not be saved");
        return { status: "error", message: SUPPORT_SUBMIT_FAILED_MESSAGE };
      }
      return { status: "sent" };
    } catch {
      console.error("[support] support request unavailable");
      return { status: "error", message: SUPPORT_SUBMIT_FAILED_MESSAGE };
    }
  });
