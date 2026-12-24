export type ProductRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  is_published: boolean;
  currency?: string | null;
  product_variants: { sku: string; name: string; price_minor: number; stock_quantity: number | null; status: string; currency?: string | null }[] | null;
};
export type OrderRow = { id: string; order_number: string; status: string; currency?: string | null; market_journey?: string | null; total_minor: number; created_at: string };
export type TicketRow = { id: string; order_number: string | null; issue_type: string; status: string; created_at: string };
export type ReviewRow = { id: string; rating: number; body: string; created_at: string };

