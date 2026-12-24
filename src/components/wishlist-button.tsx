import { Link } from "@tanstack/react-router";
import { Heart } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { loadSupabaseClient, loadSupabaseClientIfSession, type SupabaseBrowserClient } from "@/integrations/supabase/lazy-client";
import { createSubmissionGuard } from "@/lib/submission-guard";

export function WishlistButton({ productId }: { productId: string }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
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
      <Button asChild variant="ghost" size="lg">
        <Link to="/auth" search={{ redirect: typeof window !== "undefined" ? window.location.pathname : "/" }}>
          <Heart className="size-4" aria-hidden="true" /> Sign in to save
        </Link>
      </Button>
    );
  }

  async function toggle() {
    if (busy || !userId || !toggleGuard.current.begin()) return;
    setBusy(true);
    try {
    const supabase = clientRef.current ?? (await loadSupabaseClient());
    clientRef.current = supabase;
    if (saved) {
      const { error } = await supabase.from("wishlist_items").delete().eq("product_id", productId).eq("user_id", userId);
      if (!error) setSaved(false);
    } else {
      const { error } = await supabase.from("wishlist_items").insert({ product_id: productId, user_id: userId });
      if (!error) setSaved(true);
    }
    } catch {
      // Keep the previous state; the customer can tap again.
    } finally {
      toggleGuard.current.end();
      setBusy(false);
    }
  }

  return (
    <Button variant="ghost" size="lg" onClick={toggle} disabled={busy} aria-pressed={saved}>
      <Heart className={saved ? "size-4 fill-current" : "size-4"} aria-hidden="true" />
      {saved ? "Saved to wishlist" : "Save to wishlist"}
    </Button>
  );
}
