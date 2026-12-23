-- Add market journey and Nepal gift recipient columns to public.orders.
-- Additive and idempotent: existing rows default to 'nepal_domestic' without rewriting historical data.

alter table public.orders
  add column if not exists market_journey text not null default 'nepal_domestic',
  add column if not exists recipient_name text null,
  add column if not exists recipient_contact text null,
  add column if not exists gift_note text null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_market_journey_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_market_journey_check
      check (market_journey in ('nepal_domestic', 'australia_domestic', 'au_to_np_gift'));
  end if;
end
$$;

create index if not exists idx_orders_market_journey
  on public.orders (market_journey, created_at desc);
