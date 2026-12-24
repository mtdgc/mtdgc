import { createFileRoute, Outlet, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { safeInternalRedirectParam } from "@/lib/internal-redirect";
import { isExplicitSignOutPending, sessionEndAction, signInRedirectSearch } from "@/lib/auth-session-events";
import { getBrowserStorage } from "@/lib/safe-storage";

import { LoaderCircle } from "lucide-react";
import { Wordmark } from "@/components/brand/wordmark";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  pendingMs: 0,
  pendingMinMs: 200,
  pendingComponent: AccountLoading,
  beforeLoad: async ({ location }) => {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      // Keep where the visitor was headed, but only as a plain same-origin path.
      const back = safeInternalRedirectParam(location.href);
      throw redirect({ to: "/auth", search: back ? { redirect: back } : {} });
    }
    return { user: data.user };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const router = useRouter();

  // React to a sign-out in another tab, a revoked session or an expired session that cannot be refreshed:
  // leave the signed-in page (clearing its data) and ask the visitor to sign in again.
  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | undefined;
    void import("@/integrations/supabase/client").then(({ supabase }) => {
      if (!active) return;
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (!active) return;
        const action = sessionEndAction(event, isExplicitSignOutPending(getBrowserStorage("session")));
        if (action !== "redirect-to-sign-in") return;
        const here = router.state.location.href;
        void navigate({ to: "/auth", search: signInRedirectSearch(here), replace: true });
      });
      subscription = data.subscription;
      // Unmounted before the client finished loading: do not leave the listener behind.
      if (!active) subscription.unsubscribe();
    }).catch(() => {
      // Without the auth client the route guard still protects the next navigation.
    });
    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, [navigate, router]);

  return <Outlet />;
}

function AccountLoading() {
  return (
    <main id="main-content" className="mx-auto flex min-h-80 max-w-6xl flex-col items-center justify-center gap-4 px-4 py-12" aria-busy="true">
      <Wordmark size="lg" />
      <div role="status" className="flex items-center gap-3 text-muted-foreground">
        <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
        <p>Loading your account</p>
      </div>
    </main>
  );
}
