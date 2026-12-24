import { Link } from "@tanstack/react-router";
import { Heart } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { loadSupabaseClient, loadSupabaseClientIfSession, type SupabaseBrowserClient } from "@/integrations/supabase/lazy-client";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";
import { withDbTimeout } from "@/lib/db-timeout";
import {
  WISHLIST_TOGGLE_FAILED_MESSAGE,
  isDuplicateWishlistError,
  isWishlistProductId,
  wishlistToggleLabel,
  wishlistToggleStatus,
  wishlistToggleText,
} from "@/lib/wishlist-toggle";

export function WishlistButton({ productId, productName }: { productId: string; productName?: string }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);
  const clientRef = useRef<SupabaseBrowserClient | null>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const toggleGuard = useRef(createSubmissionGuard());

  useEffect(() => {
    let active = true;
    void (async () => {
      // Signed-out visitors see "Sign in to save" without downloading Supabase JS.
      const supabase = await loadSupabaseClientIfSession();
      if (!active) return;
      if (!supabase) {
        setUserId(null);
        setReady(true);
        return;
      }
      clientRef.current = supabase;
      const { data } = await supabase.auth.getUser();
      if (!active) return;
      const uid = data.user?.id ?? null;
      setUserId(uid);
      if (uid) {
        const { data: row } = await supabase
          .from("wishlist_items")
          .select("product_id")
          .eq("product_id", productId)
          .maybeSingle();
        if (active) setSaved(Boolean(row));
      }
      if (active) setReady(true);
    })().catch(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [productId]);

  if (!ready) return null;

  if (!userId) {
    return (
      <Button asChild variant="ghost" size="lg" className="min-h-11">
        <Link
          to="/auth"
          search={{ redirect: typeof window !== "undefined" ? window.location.pathname : "/" }}
          aria-label={productName?.trim() ? `Sign in to save ${productName.trim()} to your wishlist` : "Sign in to save to your wishlist"}
        >
          <Heart className="size-4" aria-hidden="true" /> Sign in to save
        </Link>
      </Button>
    );
  }

  async function toggle() {
    if (busy || !userId || !toggleGuard.current.begin()) return;
    setBusy(true);
    setFailed(false);
    if (!isWishlistProductId(productId)) {
      // A malformed product id is never sent to the database; the customer sees the usual safe failure message.
      setFailed(true);
      setStatus(WISHLIST_TOGGLE_FAILED_MESSAGE);
      toggleGuard.current.end();
      setBusy(false);
      return;
    }
    try {
      const supabase = clientRef.current ?? (await loadSupabaseClient());
      clientRef.current = supabase;
      if (saved) {
        // Bounded so a hung request cannot leave the button stuck on "busy".
        const { error } = await withDbTimeout((signal) => supabase.from("wishlist_items").delete().eq("product_id", productId).eq("user_id", userId).abortSignal(signal));
        if (error) throw error;
        setSaved(false);
        setStatus(wishlistToggleStatus(productName, false));
      } else {
        const { error } = await withDbTimeout((signal) => supabase.from("wishlist_items").insert({ product_id: productId, user_id: userId }).abortSignal(signal));
        if (error && !isDuplicateWishlistError(error)) throw error;
        setSaved(true);
        setStatus(wishlistToggleStatus(productName, true));
      }
    } catch (caught) {
      // Keep the previous state, tell the customer, and let them tap again.
      setFailed(true);
      setStatus(customerFailureMessage(caught, WISHLIST_TOGGLE_FAILED_MESSAGE));
    } finally {
      toggleGuard.current.end();
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="ghost" size="lg" className="min-h-11" onClick={toggle} disabled={busy} aria-busy={busy || undefined} aria-pressed={saved} aria-label={wishlistToggleLabel(productName, saved)}>
        <Heart className={saved ? "size-4 fill-current" : "size-4"} aria-hidden="true" />
        {wishlistToggleText(saved)}
      </Button>
      <p role="status" aria-live="polite" aria-atomic="true" data-wishlist-toggle-status className={failed ? "text-xs text-destructive" : "sr-only"}>{status}</p>
    </div>
  );
}
