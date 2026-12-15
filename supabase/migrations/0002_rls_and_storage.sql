-- ============================================================================
-- GoOrganic — Row Level Security (RLS) & Storage Policies
-- Migration: 0002_rls_and_storage.sql
--
-- Security Principles:
--   1. Public (anon) can read active categories, active products, and site_config.
--   2. Customers can only read/mutate their own profile, addresses, cart,
--      wishlist, preferences, and support tickets.
--   3. Customers can NEVER self-escalate profiles.role to 'admin'.
--   4. Orders, order_items, payments, and deliveries cannot be inserted or
--      price-tampered directly from client tables; checkout runs through
--      server-side RPC / service-role API handlers.
-- ============================================================================

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
  );
$$;

-- Prevent non-admin users from altering their own role column
create or replace function public.guard_profile_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role then
    if current_setting('role', true) <> 'service_role' and not public.is_admin() then
      raise exception 'Only service_role or an existing admin can change profile roles';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_role on public.profiles;
create trigger trg_guard_profile_role
  before update on public.profiles
  for each row execute function public.guard_profile_role_change();

-- ============================================================================
-- Enable RLS on all tables
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.addresses enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.cart_items enable row level security;
alter table public.wishlist_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.deliveries enable row level security;
alter table public.site_config enable row level security;
alter table public.support_tickets enable row level security;
alter table public.newsletter_subscribers enable row level security;

-- ============================================================================
-- Profiles
-- ============================================================================
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (id = auth.uid() or public.is_admin());

create policy "profiles_update_own_or_admin"
  on public.profiles for update
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- ============================================================================
-- Addresses & Notification Preferences
-- ============================================================================
create policy "addresses_all_own"
  on public.addresses for all
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

create policy "notif_prefs_all_own"
  on public.notification_preferences for all
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- ============================================================================
-- Categories & Products
-- ============================================================================
create policy "categories_public_read_active"
  on public.categories for select
  using (is_active = true or public.is_admin());

create policy "categories_admin_write"
  on public.categories for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "products_public_read_active"
  on public.products for select
  using (is_active = true or public.is_admin());

create policy "products_admin_write"
  on public.products for all
  using (public.is_admin())
  with check (public.is_admin());

-- Inventory movements are admin-only readable (written via RPC / service role)
create policy "inventory_movements_admin_select"
  on public.inventory_movements for select
  using (public.is_admin());

-- ============================================================================
-- Cart & Wishlist
-- ============================================================================
create policy "cart_items_all_own"
  on public.cart_items for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "wishlist_items_all_own"
  on public.wishlist_items for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ============================================================================
-- Orders, Order Items, Payments, Deliveries
-- Direct browser INSERT/DELETE is blocked; orders are created atomically via
-- create_order_atomic() RPC or the Node /api/checkout/create-order endpoint.
-- ============================================================================
create policy "orders_select_own_or_admin"
  on public.orders for select
  using (user_id = auth.uid() or public.is_admin());

create policy "orders_admin_update"
  on public.orders for update
  using (public.is_admin())
  with check (public.is_admin());

create policy "order_items_select_own_or_admin"
  on public.order_items for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_items.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

create policy "payments_select_own_or_admin"
  on public.payments for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = payments.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

create policy "deliveries_select_own_or_admin"
  on public.deliveries for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = deliveries.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

create policy "deliveries_admin_write"
  on public.deliveries for all
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- Site Config, Support Tickets & Newsletter
-- ============================================================================
create policy "site_config_public_read"
  on public.site_config for select
  using (true);

create policy "site_config_admin_write"
  on public.site_config for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "support_tickets_select_own_or_admin"
  on public.support_tickets for select
  using (user_id = auth.uid() or public.is_admin());

create policy "support_tickets_insert_authenticated"
  on public.support_tickets for insert
  with check (
    auth.uid() is not null
    and (user_id is null or user_id = auth.uid())
  );

create policy "support_tickets_admin_update"
  on public.support_tickets for update
  using (public.is_admin())
  with check (public.is_admin());

create policy "newsletter_public_subscribe"
  on public.newsletter_subscribers for insert
  with check (true);

create policy "newsletter_admin_read_update"
  on public.newsletter_subscribers for select
  using (public.is_admin());

create policy "newsletter_admin_manage"
  on public.newsletter_subscribers for update
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- Supabase Storage Buckets (Product Images & Site Assets)
-- ============================================================================
insert into storage.buckets (id, name, public)
values
  ('product-images', 'product-images', true),
  ('site-assets', 'site-assets', true)
on conflict (id) do nothing;

create policy "storage_public_read_store_assets"
  on storage.objects for select
  using (bucket_id in ('product-images', 'site-assets'));

create policy "storage_admin_insert_store_assets"
  on storage.objects for insert
  with check (bucket_id in ('product-images', 'site-assets') and public.is_admin());

create policy "storage_admin_update_store_assets"
  on storage.objects for update
  using (bucket_id in ('product-images', 'site-assets') and public.is_admin());

create policy "storage_admin_delete_store_assets"
  on storage.objects for delete
  using (bucket_id in ('product-images', 'site-assets') and public.is_admin());
