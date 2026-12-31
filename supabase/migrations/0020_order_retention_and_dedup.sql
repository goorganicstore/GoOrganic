-- Order storage retention & reorder deduplication:
-- 1. Delete orders older than 2 months (cascades to order_items, payments, deliveries;
--    support_tickets.order_id is set null automatically).
-- 2. When a customer places the exact same order again (same product_id + quantity pairs),
--    delete their older identical order(s) to save DB storage.

create or replace function public.cleanup_order_history(
  p_user_id uuid default null,
  p_new_order_id text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer := 0;
  v_dedup_deleted integer := 0;
begin
  -- 1. Prune all orders older than 2 months
  delete from public.orders
  where created_at < now() - interval '2 months';
  get diagnostics v_deleted = row_count;

  -- 2. Remove past identical order(s) for the same customer when reordered
  if p_user_id is not null and p_new_order_id is not null then
    with new_sig as (
      select string_agg(oi.product_id || ':' || oi.quantity, ',' order by oi.product_id, oi.quantity) as sig
      from public.order_items oi
      where oi.order_id = p_new_order_id
    ),
    old_sigs as (
      select
        o.id,
        string_agg(oi.product_id || ':' || oi.quantity, ',' order by oi.product_id, oi.quantity) as sig
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.user_id = p_user_id
        and o.id <> p_new_order_id
        and (o.status in ('Delivered', 'Cancelled') or o.created_at < now() - interval '5 minutes')
      group by o.id
    )
    delete from public.orders o
    using old_sigs os, new_sig ns
    where o.id = os.id
      and ns.sig is not null
      and os.sig = ns.sig;
    get diagnostics v_dedup_deleted = row_count;
  end if;

  return v_deleted + v_dedup_deleted;
end;
$$;

revoke all on function public.cleanup_order_history(uuid, text) from public, anon, authenticated;
grant execute on function public.cleanup_order_history(uuid, text) to service_role;

-- Optional daily pg_cron schedule if pg_cron is enabled on the Supabase project
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'prune-old-orders-daily',
      '15 3 * * *',
      'select public.cleanup_order_history(null, null);'
    );
  end if;
exception
  when others then null;
end
$$;
