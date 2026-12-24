import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createSubmissionGuard } from "@/lib/submission-guard";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { saveProduct } from "@/lib/admin.functions";
import { adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { publicDeliveryMethod, publicDeliveryTime } from "@/lib/format";
import { LISTING_CURRENCIES, LISTING_CURRENCY_LABEL, MAIN_STATUSES, OTHER_STATUSES, STATUS_HELP, isListingCurrency, isProductStatus, slugify, splitList, statusLabel, validateProductFields as validate, withProductDefaults as withDefaults, productPayload, type ListingCurrency, type ProductFields } from "@/lib/product-admin-form";
import { publicationBlockReason } from "@/lib/publication-check";
import { UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import { VariantsEditor } from "./variants-editor";

type Form = ProductFields & { currency: ListingCurrency };

const EMPTY: Form = {
  name: "", slug: "", brand: "", summary: "", description: "", category_id: "", region: "Global", platform: "",
  delivery_method: "Manual digital fulfilment", delivery_time: "Confirmed after order review", requirements: "",
  redemption_instructions: "", refund_eligibility: "Reviewed before fulfilment", tags: "",
  image_url: "", seo_title: "", seo_description: "", status: "coming_soon", is_published: false, currency: "NPR",
};

const SECTIONS = [
  { id: "basic", title: "Basic info" },
  { id: "options", title: "Options & prices" },
  { id: "delivery", title: "Delivery & details" },
  { id: "content", title: "Content & FAQs" },
  { id: "status", title: "Status" },
] as const;

const inputClass = "mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm";

function Section({ id, step, title, hint, children }: { id: string; step: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset id={`product-${id}`} className="min-w-0 scroll-mt-20 rounded-lg border border-border bg-card/40 p-3 sm:p-4">
      <legend className="px-1 font-display text-sm font-medium">
        <span className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-secondary text-xs">{step}</span>
        {title}
      </legend>
      {hint && <p className="mb-3 text-xs text-muted-foreground">{hint}</p>}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function ProductForm({ productId, onSaved, onCancel }: { productId?: string | undefined; onSaved: (id?: string) => void; onCancel: () => void }) {
  const [form, setForm] = useState<Form>(EMPTY);
  const [slugEdited, setSlugEdited] = useState(Boolean(productId));
  const [categories, setCategories] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Currency saved on the server; options are priced in this until the product is saved again.
  const [savedCurrency, setSavedCurrency] = useState<ListingCurrency>("NPR");
  const [variants, setVariants] = useState<{ status: string; price_minor: number }[] | null>(productId ? null : []);
  const publicationReason = variants === null ? "Checking option prices before publishing." : publicationBlockReason(form, variants);
  const save = useServerFn(saveProduct);
  // Synchronous lock: a rapid double-tap on Save can submit twice before React disables the button.
  const saveGuard = useRef(createSubmissionGuard());
  const onVariantsChange = useCallback((rows: { status: string; price_minor: number }[]) => setVariants(rows), []);

  useEffect(() => {
    supabase.from("categories").select("id, name, slug").order("sort_order").then(({ data }) => setCategories(data ?? []));
    if (!productId) return;
    supabase.from("products").select("*").eq("id", productId).single().then(({ data }) => {
      if (!data) return;
      setForm({
        name: data.name, slug: data.slug, brand: data.brand, summary: data.summary, description: data.description,
        category_id: data.category_id ?? "", region: data.region, platform: data.platform ?? "",
        delivery_method: data.delivery_method, delivery_time: data.delivery_time,
        requirements: Array.isArray(data.requirements) ? (data.requirements as string[]).join(", ") : "",
        redemption_instructions: data.redemption_instructions ?? "", refund_eligibility: data.refund_eligibility ?? "",
        tags: (data.tags ?? []).join(", "),
        image_url: data.image_url ?? "", seo_title: data.seo_title, seo_description: data.seo_description,
        status: isProductStatus(data.status) ? data.status : "coming_soon", is_published: data.is_published,
        currency: isListingCurrency(data.currency) ? data.currency : "NPR",
      });
      setSavedCurrency(isListingCurrency(data.currency) ? data.currency : "NPR");
    });
  }, [productId]);

  const set = (k: keyof Form, v: string | boolean) =>
    setForm((f) => {
      const next = { ...f, [k]: v };
      // New products get a web address from the name until the owner edits it.
      if (k === "name" && !slugEdited && typeof v === "string") next.slug = slugify(v);
      return next;
    });

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (saving || saveGuard.current.pending()) return;
    const filled = withDefaults(form);
    setForm(filled);
    const e = validate(filled);
    setErrors(e);
    setMessage(null);
    if (Object.keys(e).length) {
      setMessage("Some fields need attention. They are marked in red.");
      return;
    }
    if (!saveGuard.current.begin()) return;
    setSaving(true);
    try {
      const result = await save({
        data: {
          ...(productId ? { id: productId } : {}),
          ...productPayload(filled), currency: filled.currency, is_published: filled.is_published && !publicationReason,
        },
      });
      setSavedCurrency(filled.currency);
      setMessage(productId ? "Product saved." : "Product created. You can now add its options and prices.");
      onSaved(result?.id);
    } catch (err) {
      setMessage(adminSafeErrorMessage(err, "Could not save the product. Please try again."));
    } finally {
      saveGuard.current.end();
      setSaving(false);
    }
  };

  const field = (k: keyof Form, label: string, opts: { multiline?: boolean; hint?: string; placeholder?: string; wide?: boolean; max?: number } = {}) => {
    const value = form[k] as string;
    return (
      <label className={opts.wide ? "block md:col-span-2" : "block"}>
        <span className="font-display text-xs text-muted-foreground">
          {label}
          {opts.max && <span className="float-right">{value.length}/{opts.max}</span>}
        </span>
        {opts.multiline ? (
          <textarea value={value} placeholder={opts.placeholder} onChange={(e) => set(k, e.target.value)} rows={3} aria-invalid={Boolean(errors[k])} className="mt-1 w-full rounded-md border border-input bg-card p-3 text-sm" />
        ) : (
          <input value={value} placeholder={opts.placeholder} onChange={(e) => set(k, e.target.value)} aria-invalid={Boolean(errors[k])} className={inputClass} />
        )}
        {opts.hint && !errors[k] && <span className="mt-1 block text-xs text-muted-foreground">{opts.hint}</span>}
        {errors[k] && <span className="mt-1 block text-xs text-destructive">{errors[k]}</span>}
      </label>
    );
  };

  const isGiftCard = categories.some((category) => category.id === form.category_id && category.slug === "gift-cards");
  const faqName = form.name.trim() || "this product";

  return (
    <form onSubmit={submit} noValidate className="mt-3 min-w-0 border-t border-border py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-base font-medium">{productId ? `Edit ${form.name || "product"}` : "Add a product"}</h3>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Close</Button>
      </div>
      <nav aria-label="Product form sections" className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
        {SECTIONS.map((s, i) => (
          <a key={s.id} href={`#product-${s.id}`} className="shrink-0 rounded-full border border-border px-3 py-2 text-xs text-muted-foreground hover:bg-secondary">
            {i + 1}. {s.title}
          </a>
        ))}
      </nav>

      <div className="mt-3 grid min-w-0 gap-4">
        <Section id="basic" step={1} title="Basic info" hint="What the product is and where it appears.">
          {field("name", "Product name", { placeholder: "PUBG Mobile UC" })}
          {field("brand", "Brand", { placeholder: "Krafton" })}
          <label className="block">
            <span className="font-display text-xs text-muted-foreground">Category</span>
            <select value={form.category_id} onChange={(e) => set("category_id", e.target.value)} className={inputClass}>
              <option value="">None</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="font-display text-xs text-muted-foreground">Web address</span>
            <input
              value={form.slug}
              placeholder={slugify(form.name) || "product-name"}
              onChange={(e) => { setSlugEdited(true); set("slug", e.target.value); }}
              aria-invalid={Boolean(errors.slug)}
              className={inputClass}
            />
            <span className={`mt-1 block text-xs ${errors.slug ? "text-destructive" : "text-muted-foreground"}`}>
              {errors.slug ?? `mtdgc.com/products/${form.slug || slugify(form.name) || "…"}${productId ? " · changing this changes the product link" : ""}`}
            </span>
          </label>
          <label className="block">
            <span className="font-display text-xs text-muted-foreground">Listing currency</span>
            <select aria-label="Listing currency" value={form.currency} onChange={(e) => set("currency", e.target.value)} className={inputClass}>
              {LISTING_CURRENCIES.map((c) => <option key={c} value={c}>{LISTING_CURRENCY_LABEL[c]}</option>)}
            </select>
            <span className="mt-1 block text-xs text-muted-foreground">
              {form.currency !== savedCurrency
                ? "Save the product to switch it. Its options move to the new currency and keep their typed amounts, so check each option price afterwards."
                : "Every option of this product is priced in this currency. Customers pay in the same currency at checkout."}
            </span>
          </label>
          {field("region", "Region", { placeholder: "Global, Nepal, India…" })}
          {field("platform", "Platform (optional)", { placeholder: "Android, iOS, PC…" })}
          {field("image_url", "Image link (optional)", { placeholder: "https://…", wide: true })}
        </Section>

        <Section id="options" step={2} title="Options & prices" hint="Each option is one thing a customer can pick, for example 60 UC or 1 month, with its own price.">
          {productId ? (
            <VariantsEditor productId={productId} productSlug={form.slug} isGiftCard={isGiftCard} currency={savedCurrency} onVariantsChange={onVariantsChange} />
          ) : (
            <p className="text-sm text-muted-foreground md:col-span-2">Save the product first (button at the bottom). The options table appears here straight after.</p>
          )}
        </Section>

        <Section id="delivery" step={3} title="Delivery & details" hint="How the customer receives it and what they must give you at checkout.">
          {field("delivery_method", "Delivery method", { placeholder: "Manual digital fulfilment" })}
          {field("delivery_time", "Delivery time", { placeholder: "Within 30 minutes" })}
          {field("requirements", "Details to ask the customer", {
            multiline: true, wide: true, placeholder: "Player ID, Server",
            hint: `Separate with commas or new lines, up to 8. ${UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE}`,
          })}
          {field("redemption_instructions", "How to use it after delivery (optional)", { multiline: true, wide: true, placeholder: "Open the app, go to Wallet, enter the code…" })}
        </Section>

        <Section id="content" step={4} title="Content & FAQs" hint="Words shown on the product page and in search results.">
          {field("summary", "Short summary", { multiline: true, max: 300, wide: true })}
          {field("description", "Full description", { multiline: true, wide: true })}
          {field("refund_eligibility", "Refund note", { max: 300, wide: true })}
          {field("tags", "Search words (optional)", { placeholder: "pubg, uc, battle royale", hint: "Help customers find it. Separate with commas.", wide: true })}
          {field("seo_title", "Search engine title", { max: 70, placeholder: form.name.slice(0, 70), hint: "Leave empty to use the product name." })}
          {field("seo_description", "Search engine description", { multiline: true, max: 170, placeholder: form.summary.slice(0, 170), hint: "Leave empty to use the summary." })}
          <div className="rounded-md border border-dashed border-border p-3 text-xs md:col-span-2">
            <p className="font-display text-muted-foreground">FAQ preview. These answers are written automatically from Region and Delivery above:</p>
            <p className="mt-2 font-medium">Which region does {faqName} work in?</p>
            <p className="text-muted-foreground">This product is for the {form.region || "…"} region. Check that your account matches before ordering.</p>
            <p className="mt-2 font-medium">How is {faqName} delivered?</p>
            <p className="text-muted-foreground">{publicDeliveryMethod(form.delivery_method)}. Expected time: {publicDeliveryTime(form.delivery_time)}.</p>
          </div>
        </Section>

        <Section id="status" step={5} title="Status" hint="Controls whether customers can see and order this product.">
          <label className="block">
            <span className="font-display text-xs text-muted-foreground">Availability</span>
            <select value={form.status} onChange={(e) => set("status", e.target.value)} className={inputClass}>
              <optgroup label="Main">
                {MAIN_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </optgroup>
              <optgroup label="Other">
                {OTHER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </optgroup>
            </select>
            <span className="mt-1 block text-xs text-muted-foreground">{STATUS_HELP[form.status]}</span>
          </label>
          <div>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={form.is_published && !publicationReason} disabled={Boolean(publicationReason)} aria-describedby={publicationReason ? "publication-reason" : undefined} onChange={(e) => set("is_published", e.target.checked)} />
              Show on the website (published)
            </label>
            {publicationReason && <p id="publication-reason" role="status" className="text-xs text-muted-foreground">{publicationReason}</p>}
          </div>
        </Section>
      </div>

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-1 md:bottom-0 mt-4 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
        <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : productId ? "Save product" : "Create product"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Close</Button>
        {message && <span role="status" className="text-sm">{message}</span>}
      </div>
    </form>
  );
}
