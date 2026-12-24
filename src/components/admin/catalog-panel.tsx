import { lazy, Suspense } from "react";
import { CategoriesPanel } from "@/components/admin/categories-panel";
import { ProductForm } from "@/components/admin/product-form";
import { Button } from "@/components/ui/button";
const CatalogCsvPanel = lazy(() => import("@/components/admin/catalog-csv-panel").then((m) => ({ default: m.CatalogCsvPanel })));
import { ProductBulkList } from "@/components/admin/product-bulk-list";
import type { ProductRow } from "./panel-types";

type Props = {
 products: ProductRow[];
 draftsOnly: boolean;
 setDraftsOnly: (value: boolean) => void;
 editing: string | null;
 setEditing: (value: string | null) => void;
 onReload: () => void;
 onArchive: (id: string) => void;
};
export function CatalogPanel({ products, draftsOnly, setDraftsOnly, editing, setEditing, onReload, onArchive }: Props) {
 const lowStock = products.flatMap((product) => (product.product_variants ?? [])
  .filter((v) => v.status === "low_stock" || (v.stock_quantity !== null && v.stock_quantity <= 5))
  .map((v) => ({ product: product.name, ...v })));
 return <>
            <section className="mt-8">
              <h2 className="font-display text-lg font-medium">Catalog</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Products, categories, denominations and availability are stored in the database, so new lines can be
                added without changing the site design.
              </p>
              <Suspense fallback={null}><CatalogCsvPanel onImported={onReload} /></Suspense>
              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5" checked={draftsOnly} onChange={(event) => setDraftsOnly(event.target.checked)} />
                Drafts only
              </label>
              <ProductBulkList products={products.filter((product) => !draftsOnly || !product.is_published)} onEdit={setEditing} onArchive={onArchive} onReload={onReload} />
              {products.length === 0 && (
                <p className="mt-3 text-sm text-muted-foreground">No products are in the catalog yet. Use Add product to create the first one.</p>
              )}
              {editing ? (
                <ProductForm
                  key={editing}
                  productId={editing === "new" ? undefined : editing}
                  onSaved={(id) => { onReload(); if (editing === "new" && id) setEditing(id); }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <Button size="sm" className="mt-3" onClick={() => setEditing("new")}>Add product</Button>
              )}
              <CategoriesPanel />
            </section>
            <section className="mt-8">
              <h2 className="font-display text-lg font-medium">Low stock</h2>
              {lowStock.length ? (
                <ul className="mt-2 divide-y divide-border text-sm">
                  {lowStock.map((v) => (
                    <li key={v.sku} className="flex flex-col gap-2 py-2 sm:flex-row sm:justify-between">
                      <span>{v.product}, {v.name} <span className="text-xs text-muted-foreground">({v.sku})</span></span>
                      <span>{v.stock_quantity === null ? "Marked low" : `${v.stock_quantity} left`}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">No options are low on stock or marked low.</p>
              )}
            </section>
 </>;
}
