-- ============================================================================
-- GoOrganic — Complete All-in-One Supabase Setup Script (Idempotent)
-- Target: Supabase SQL Editor (https://uqugjsenvecynswrdxxw.supabase.co)
--
-- Includes (in order):
--   1. Core schema, extensions, sequences, and triggers (0001_core_schema.sql)
--   2. Existing auth.users -> public.profiles backfill
--   3. Row-Level Security (RLS) policies & Storage buckets (0002_rls_and_storage.sql)
--   4. Atomic checkout, inventory & cancellation RPCs (0003_order_rpc_and_functions.sql)
--   5. Full Storefront Catalogue: 33 categories & 400 products (0004_seed_catalogue.sql)
--
-- Safe to run once on a fresh project or re-run safely (idempotent drops/upserts).
-- ============================================================================


-- ============================================================================
-- GoOrganic — Supabase Core Database Schema
-- Migration: 0001_core_schema.sql
--
-- Covers:
--   1. Auth profiles, saved addresses & notification preferences
--   2. Storefront categories, products & inventory audit log
--   3. Persistent customer cart & wishlist
--   4. Orders, order line items, Razorpay payments & Porter deliveries
--   5. CMS site configuration, support tickets & newsletter subscribers
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared trigger function to maintain updated_at timestamps
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- 1. USERS, PROFILES, ADDRESSES & PREFERENCES
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text unique,
  phone text not null default '',
  role text not null default 'customer' check (role in ('customer', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_profiles_phone_unique
  on public.profiles (phone)
  where phone <> '';

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Automatically provision customer profile + default notification preferences on Supabase Auth signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
  v_phone text;
begin
  v_full_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    ''
  );
  v_phone := coalesce(
    nullif(new.phone, ''),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    ''
  );

  insert into public.profiles (id, full_name, email, phone, role)
  values (
    new.id,
    v_full_name,
    new.email,
    v_phone,
    'customer'
  )
  on conflict (id) do update
    set
      email = coalesce(excluded.email, public.profiles.email),
      full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
      phone = coalesce(nullif(public.profiles.phone, ''), excluded.phone);

  insert into public.notification_preferences (user_id, order_updates, offers, newsletter)
  values (new.id, true, true, false)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table if not exists public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null default 'Home' check (char_length(label) between 1 and 40),
  recipient_name text not null default '',
  phone text not null default '',
  line1 text not null check (char_length(trim(line1)) >= 3 and char_length(line1) <= 160),
  line2 text not null default '' check (char_length(line2) <= 160),
  city text not null default 'Chennai' check (char_length(city) <= 60),
  state text not null default 'Tamil Nadu' check (char_length(state) <= 60),
  pincode text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_addresses_user_id on public.addresses(user_id);

drop trigger if exists trg_addresses_updated_at on public.addresses;
create trigger trg_addresses_updated_at before update on public.addresses
  for each row execute function public.set_updated_at();

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  order_updates boolean not null default true,
  offers boolean not null default true,
  newsletter boolean not null default false,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_notification_preferences_updated_at on public.notification_preferences;
create trigger trg_notification_preferences_updated_at before update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. CATEGORIES, PRODUCTS & INVENTORY
-- ============================================================================

create table if not exists public.categories (
  id text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  name text not null check (char_length(trim(name)) >= 1 and char_length(name) <= 80),
  description text not null default '' check (char_length(description) <= 300),
  image_url text not null default '',
  accent_color text not null default '#36A968',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  parent_id text references public.categories(id) on update cascade on delete set null check (parent_id is null or parent_id <> id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.categories
  add column if not exists parent_id text references public.categories(id) on update cascade on delete set null;

create index if not exists idx_categories_parent_id on public.categories(parent_id);

drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

create table if not exists public.products (
  id text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  category_id text not null references public.categories(id) on update cascade on delete restrict,
  name text not null check (char_length(trim(name)) >= 1 and char_length(name) <= 100),
  description text not null default '' check (char_length(description) <= 1000),
  unit text not null default '' check (char_length(unit) <= 30),
  price_inr integer not null check (price_inr > 0),
  original_price_inr integer check (original_price_inr is null or original_price_inr > price_inr),
  stock_qty integer not null default 0 check (stock_qty >= 0),
  low_stock_threshold integer not null default 10 check (low_stock_threshold >= 0),
  in_stock boolean not null default true,
  tag text not null default '' check (char_length(tag) <= 30),
  image_url text not null default '',
  is_featured boolean not null default false,
  is_bestseller boolean not null default false,
  is_new boolean not null default false,
  is_traditional boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_category_id on public.products(category_id);
create index if not exists idx_products_active_flags on public.products(is_active, is_featured, is_bestseller);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id text not null references public.products(id) on update cascade on delete cascade,
  delta_qty integer not null,
  previous_qty integer not null,
  new_qty integer not null check (new_qty >= 0),
  reason text not null check (reason in ('initial_stock', 'restock', 'manual_adjustment', 'order_reserved', 'order_cancelled')),
  reference_order_id text,
  actor_user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_movements_product on public.inventory_movements(product_id, created_at desc);

-- ============================================================================
-- 3. PERSISTENT CART & WISHLIST
-- ============================================================================

create table if not exists public.cart_items (
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_id text not null references public.products(id) on update cascade on delete cascade,
  quantity integer not null check (quantity between 1 and 20),
  note text not null default '' check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

drop trigger if exists trg_cart_items_updated_at on public.cart_items;
create trigger trg_cart_items_updated_at before update on public.cart_items
  for each row execute function public.set_updated_at();

create table if not exists public.wishlist_items (
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_id text not null references public.products(id) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

-- ============================================================================
-- 4. ORDERS, ORDER ITEMS, PAYMENTS & DELIVERIES
-- ============================================================================

create sequence if not exists public.order_number_seq start 10001;

create table if not exists public.orders (
  id text primary key,
  user_id uuid references public.profiles(id) on delete set null,
  idempotency_key text unique check (idempotency_key is null or char_length(idempotency_key) <= 80),
  status text not null default 'Pending'
    check (status in ('Pending', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled')),
  payment_method text not null default 'razorpay'
    check (payment_method in ('razorpay', 'upi', 'cod', 'card', 'netbanking')),
  payment_status text not null default 'pending'
    check (payment_status in ('pending', 'paid', 'failed', 'refunded', 'cod')),
  currency text not null default 'INR' check (currency = 'INR'),
  subtotal_inr integer not null check (subtotal_inr >= 0),
  delivery_fee_inr integer not null check (delivery_fee_inr >= 0),
  total_inr integer not null check (total_inr = subtotal_inr + delivery_fee_inr),
  amount_paise integer not null check (amount_paise = total_inr * 100),
  customer_name text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  delivery_address jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_user_created on public.orders(user_id, created_at desc);
create index if not exists idx_orders_status_created on public.orders(status, created_at desc);

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id) on delete cascade,
  product_id text not null references public.products(id) on update cascade on delete restrict,
  product_name text not null,
  unit text not null default '',
  unit_price_inr integer not null check (unit_price_inr > 0),
  quantity integer not null check (quantity between 1 and 20),
  line_total_inr integer not null check (line_total_inr = unit_price_inr * quantity),
  note text not null default ''
);

create index if not exists idx_order_items_order_id on public.order_items(order_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id) on delete cascade,
  provider text not null default 'razorpay' check (provider in ('razorpay', 'cod')),
  gateway_order_id text unique,
  gateway_payment_id text unique,
  amount_paise integer not null check (amount_paise >= 0),
  currency text not null default 'INR',
  status text not null default 'created'
    check (status in ('created', 'authorized', 'captured', 'failed', 'refunded')),
  webhook_event_id text unique,
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_order_id on public.payments(order_id);

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique references public.orders(id) on delete cascade,
  provider text not null default 'porter' check (provider in ('porter', 'store_pickup', 'self')),
  quote_id text,
  partner_order_id text,
  tracking_id text,
  tracking_url text,
  status text not null default 'awaiting_quote'
    check (status in ('awaiting_quote', 'quoted', 'assigned', 'picked_up', 'in_transit', 'delivered', 'cancelled')),
  fare_inr integer check (fare_inr is null or fare_inr >= 0),
  eta text,
  pickup_address jsonb,
  drop_address jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_deliveries_updated_at on public.deliveries;
create trigger trg_deliveries_updated_at before update on public.deliveries
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. SITE CONFIG, SUPPORT TICKETS & NEWSLETTER
-- ============================================================================

create table if not exists public.site_config (
  key text primary key default 'default',
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_site_config_updated_at on public.site_config;
create trigger trg_site_config_updated_at before update on public.site_config
  for each row execute function public.set_updated_at();

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  order_id text references public.orders(id) on delete set null,
  category text not null check (char_length(trim(category)) >= 1 and char_length(category) <= 60),
  subject text not null check (char_length(trim(subject)) >= 1 and char_length(subject) <= 160),
  message text not null check (char_length(trim(message)) >= 1 and char_length(message) <= 3000),
  contact_email text not null default '',
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_support_tickets_user on public.support_tickets(user_id, created_at desc);

drop trigger if exists trg_support_tickets_updated_at on public.support_tickets;
create trigger trg_support_tickets_updated_at before update on public.support_tickets
  for each row execute function public.set_updated_at();

create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_newsletter_subscribers_updated_at on public.newsletter_subscribers;
create trigger trg_newsletter_subscribers_updated_at before update on public.newsletter_subscribers
  for each row execute function public.set_updated_at();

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
create trigger trg_guard_profile_role before update on public.profiles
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
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles for select
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin" on public.profiles for update
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- ============================================================================
-- Addresses & Notification Preferences
-- ============================================================================
drop policy if exists "addresses_all_own" on public.addresses;
create policy "addresses_all_own" on public.addresses for all
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists "notif_prefs_all_own" on public.notification_preferences;
create policy "notif_prefs_all_own" on public.notification_preferences for all
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- ============================================================================
-- Categories & Products
-- ============================================================================
drop policy if exists "categories_public_read_active" on public.categories;
create policy "categories_public_read_active" on public.categories for select
  using (is_active = true or public.is_admin());

drop policy if exists "categories_admin_write" on public.categories;
create policy "categories_admin_write" on public.categories for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "products_public_read_active" on public.products;
create policy "products_public_read_active" on public.products for select
  using (is_active = true or public.is_admin());

drop policy if exists "products_admin_write" on public.products;
create policy "products_admin_write" on public.products for all
  using (public.is_admin())
  with check (public.is_admin());

-- Inventory movements are admin-only readable (written via RPC / service role)
drop policy if exists "inventory_movements_admin_select" on public.inventory_movements;
create policy "inventory_movements_admin_select" on public.inventory_movements for select
  using (public.is_admin());

-- ============================================================================
-- Cart & Wishlist
-- ============================================================================
drop policy if exists "cart_items_all_own" on public.cart_items;
create policy "cart_items_all_own" on public.cart_items for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "wishlist_items_all_own" on public.wishlist_items;
create policy "wishlist_items_all_own" on public.wishlist_items for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ============================================================================
-- Orders, Order Items, Payments, Deliveries
-- Direct browser INSERT/DELETE is blocked; orders are created atomically via
-- create_order_atomic() RPC or the Node /api/checkout/create-order endpoint.
-- ============================================================================
drop policy if exists "orders_select_own_or_admin" on public.orders;
create policy "orders_select_own_or_admin" on public.orders for select
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "orders_admin_update" on public.orders;
create policy "orders_admin_update" on public.orders for update
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "order_items_select_own_or_admin" on public.order_items;
create policy "order_items_select_own_or_admin" on public.order_items for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_items.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

drop policy if exists "payments_select_own_or_admin" on public.payments;
create policy "payments_select_own_or_admin" on public.payments for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = payments.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

drop policy if exists "deliveries_select_own_or_admin" on public.deliveries;
create policy "deliveries_select_own_or_admin" on public.deliveries for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = deliveries.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

drop policy if exists "deliveries_admin_write" on public.deliveries;
create policy "deliveries_admin_write" on public.deliveries for all
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- Site Config, Support Tickets & Newsletter
-- ============================================================================
drop policy if exists "site_config_public_read" on public.site_config;
create policy "site_config_public_read" on public.site_config for select
  using (true);

drop policy if exists "site_config_admin_write" on public.site_config;
create policy "site_config_admin_write" on public.site_config for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "support_tickets_select_own_or_admin" on public.support_tickets;
create policy "support_tickets_select_own_or_admin" on public.support_tickets for select
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "support_tickets_insert_authenticated" on public.support_tickets;
create policy "support_tickets_insert_authenticated" on public.support_tickets for insert
  with check (
    auth.uid() is not null
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists "support_tickets_admin_update" on public.support_tickets;
create policy "support_tickets_admin_update" on public.support_tickets for update
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "newsletter_public_subscribe" on public.newsletter_subscribers;
create policy "newsletter_public_subscribe" on public.newsletter_subscribers for insert
  with check (true);

drop policy if exists "newsletter_admin_read_update" on public.newsletter_subscribers;
create policy "newsletter_admin_read_update" on public.newsletter_subscribers for select
  using (public.is_admin());

drop policy if exists "newsletter_admin_manage" on public.newsletter_subscribers;
create policy "newsletter_admin_manage" on public.newsletter_subscribers for update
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

drop policy if exists "storage_public_read_store_assets" on storage.objects;
create policy "storage_public_read_store_assets" on storage.objects for select
  using (bucket_id in ('product-images', 'site-assets'));

drop policy if exists "storage_admin_insert_store_assets" on storage.objects;
create policy "storage_admin_insert_store_assets" on storage.objects for insert
  with check (bucket_id in ('product-images', 'site-assets') and public.is_admin());

drop policy if exists "storage_admin_update_store_assets" on storage.objects;
create policy "storage_admin_update_store_assets" on storage.objects for update
  using (bucket_id in ('product-images', 'site-assets') and public.is_admin());

drop policy if exists "storage_admin_delete_store_assets" on storage.objects;
create policy "storage_admin_delete_store_assets" on storage.objects for delete
  using (bucket_id in ('product-images', 'site-assets') and public.is_admin());

-- ============================================================================
-- GoOrganic — Atomic Server-Side RPC Functions
-- Migration: 0003_order_rpc_and_functions.sql
--
-- Keeps all money, delivery fee, stock deduction, and webhook verification
-- authoritative inside PostgreSQL (never trusting client prices or totals).
-- ============================================================================

-- Storefront rule: free delivery from ₹500, otherwise ₹50.
create or replace function public.delivery_fee_inr(p_subtotal integer)
returns integer
language sql
immutable
as $$
  select case
    when p_subtotal <= 0 then 0
    when p_subtotal >= 500 then 0
    else 50
  end;
$$;

-- Generate readable GoOrganic order IDs: GO-YYYYMMDD-10001
create or replace function public.next_order_id()
returns text
language plpgsql
as $$
declare
  seq_val bigint;
begin
  seq_val := nextval('public.order_number_seq');
  return 'GO-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || seq_val::text;
end;
$$;

-- ============================================================================
-- Atomic Order Creation
--   p_items: jsonb array of { "productId": "...", "quantity": 1, "note": "" }
--   Returns: jsonb order summary { orderId, currency, subtotal, deliveryFee, total, amountPaise }
-- ============================================================================
create or replace function public.create_order_atomic(
  p_user_id uuid,
  p_items jsonb,
  p_delivery_address jsonb,
  p_payment_method text default 'razorpay',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.orders%rowtype;
  v_order_id text;
  v_item jsonb;
  v_product_id text;
  v_qty integer;
  v_note text;
  v_product public.products%rowtype;
  v_subtotal integer := 0;
  v_delivery_fee integer := 0;
  v_total integer := 0;
  v_amount_paise integer := 0;
  v_payment_status text;
begin
  -- Ensure authenticated caller matches p_user_id unless invoked via service_role
  if current_setting('role', true) <> 'service_role' then
    if auth.uid() is null or (p_user_id is not null and p_user_id <> auth.uid()) then
      raise exception 'Unauthorized order creation';
    end if;
    p_user_id := auth.uid();
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 40 then
    raise exception 'items must be a non-empty array of at most 40 entries';
  end if;

  if p_payment_method not in ('razorpay', 'upi', 'cod', 'card', 'netbanking') then
    raise exception 'Unsupported payment method: %', p_payment_method;
  end if;

  -- Idempotency guard: return existing order instead of double-charging/double-deducting
  if p_idempotency_key is not null and trim(p_idempotency_key) <> '' then
    select * into v_existing from public.orders where idempotency_key = p_idempotency_key;
    if found then
      return jsonb_build_object(
        'orderId', v_existing.id,
        'currency', v_existing.currency,
        'subtotal', v_existing.subtotal_inr,
        'deliveryFee', v_existing.delivery_fee_inr,
        'total', v_existing.total_inr,
        'amountPaise', v_existing.amount_paise,
        'status', v_existing.status,
        'paymentStatus', v_existing.payment_status,
        'idempotentReplay', true
      );
    end if;
  end if;

  v_order_id := public.next_order_id();
  v_payment_status := case when p_payment_method = 'cod' then 'cod' else 'pending' end;

  -- Create order shell with placeholder totals first (updated after locking items)
  insert into public.orders (
    id, user_id, idempotency_key, status, payment_method, payment_status,
    subtotal_inr, delivery_fee_inr, total_inr, amount_paise,
    customer_name, customer_email, customer_phone, delivery_address
  )
  values (
    v_order_id,
    p_user_id,
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    case when p_payment_method = 'cod' then 'Processing' else 'Pending' end,
    p_payment_method,
    v_payment_status,
    0, 0, 0, 0,
    coalesce(p_delivery_address ->> 'name', ''),
    coalesce(p_delivery_address ->> 'email', ''),
    coalesce(p_delivery_address ->> 'phone', ''),
    coalesce(p_delivery_address, '{}'::jsonb)
  );

  -- Price and lock each requested product row in deterministic order
  for v_item in
    select value
    from jsonb_array_elements(p_items) as t(value)
    order by value ->> 'productId'
  loop
    v_product_id := v_item ->> 'productId';
    v_qty := coalesce((v_item ->> 'quantity')::integer, 0);
    v_note := left(coalesce(v_item ->> 'note', ''), 300);

    if v_product_id is null or v_qty < 1 or v_qty > 20 then
      raise exception 'Invalid item entry for productId %', coalesce(v_product_id, '<null>');
    end if;

    select * into v_product
    from public.products
    where id = v_product_id
    for update;

    if not found or not v_product.is_active or not v_product.in_stock then
      raise exception 'Product unavailable: %', v_product_id;
    end if;

    if v_product.stock_qty < v_qty then
      raise exception 'Insufficient stock for % (available: %, requested: %)', v_product.name, v_product.stock_qty, v_qty;
    end if;

    update public.products
    set stock_qty = stock_qty - v_qty,
        in_stock = (stock_qty - v_qty) > 0
    where id = v_product.id;

    insert into public.inventory_movements (
      product_id, delta_qty, previous_qty, new_qty, reason, reference_order_id, actor_user_id
    ) values (
      v_product.id, -v_qty, v_product.stock_qty, v_product.stock_qty - v_qty,
      'order_reserved', v_order_id, p_user_id
    );

    insert into public.order_items (
      order_id, product_id, product_name, unit, unit_price_inr, quantity, line_total_inr, note
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.unit,
      v_product.price_inr, v_qty, v_product.price_inr * v_qty, v_note
    );

    v_subtotal := v_subtotal + (v_product.price_inr * v_qty);
  end loop;

  v_delivery_fee := public.delivery_fee_inr(v_subtotal);
  v_total := v_subtotal + v_delivery_fee;
  v_amount_paise := v_total * 100;

  update public.orders
  set subtotal_inr = v_subtotal,
      delivery_fee_inr = v_delivery_fee,
      total_inr = v_total,
      amount_paise = v_amount_paise
  where id = v_order_id;

  insert into public.payments (order_id, provider, amount_paise, status)
  values (
    v_order_id,
    case when p_payment_method = 'cod' then 'cod' else 'razorpay' end,
    v_amount_paise,
    'created'
  );

  insert into public.deliveries (order_id, provider, status, drop_address)
  values (v_order_id, 'porter', 'awaiting_quote', coalesce(p_delivery_address, '{}'::jsonb));

  -- Clear user cart when ordering from an authenticated session
  if p_user_id is not null then
    delete from public.cart_items where user_id = p_user_id;
  end if;

  return jsonb_build_object(
    'orderId', v_order_id,
    'currency', 'INR',
    'subtotal', v_subtotal,
    'deliveryFee', v_delivery_fee,
    'total', v_total,
    'amountPaise', v_amount_paise,
    'status', case when p_payment_method = 'cod' then 'Processing' else 'Pending' end,
    'paymentStatus', v_payment_status,
    'idempotentReplay', false
  );
end;
$$;

-- ============================================================================
-- Cancel Order & Restore Stock (Admin or Service Role)
-- ============================================================================
create or replace function public.cancel_order_and_restore_stock(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_item public.order_items%rowtype;
  v_prod public.products%rowtype;
begin
  if current_setting('role', true) <> 'service_role' and not public.is_admin() then
    raise exception 'Only service_role or admin can cancel and restore stock';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found: %', p_order_id;
  end if;
  if v_order.status = 'Cancelled' then
    return;
  end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    select * into v_prod from public.products where id = v_item.product_id for update;
    if found then
      update public.products
      set stock_qty = stock_qty + v_item.quantity,
          in_stock = true
      where id = v_prod.id;

      insert into public.inventory_movements (
        product_id, delta_qty, previous_qty, new_qty, reason, reference_order_id, actor_user_id
      ) values (
        v_prod.id, v_item.quantity, v_prod.stock_qty, v_prod.stock_qty + v_item.quantity,
        'order_cancelled', p_order_id, auth.uid()
      );
    end if;
  end loop;

  update public.orders
  set status = 'Cancelled',
      payment_status = case when payment_status = 'paid' then 'refunded' else payment_status end
  where id = p_order_id;

  update public.deliveries
  set status = 'cancelled'
  where order_id = p_order_id and status <> 'delivered';
end;
$$;

-- ============================================================================
-- Admin Stock Adjustment Helper (logs movement row automatically)
-- ============================================================================
create or replace function public.admin_adjust_stock(
  p_product_id text,
  p_new_qty integer,
  p_reason text default 'manual_adjustment'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prod public.products%rowtype;
  v_delta integer;
begin
  if current_setting('role', true) <> 'service_role' and not public.is_admin() then
    raise exception 'Admin privileges required';
  end if;
  if p_new_qty < 0 then
    raise exception 'Stock quantity cannot be negative';
  end if;

  select * into v_prod from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found: %', p_product_id;
  end if;

  v_delta := p_new_qty - v_prod.stock_qty;

  update public.products
  set stock_qty = p_new_qty,
      in_stock = (p_new_qty > 0)
  where id = p_product_id;

  insert into public.inventory_movements (
    product_id, delta_qty, previous_qty, new_qty, reason, actor_user_id
  ) values (
    p_product_id, v_delta, v_prod.stock_qty, p_new_qty, p_reason, auth.uid()
  );

  return p_new_qty;
end;
$$;

-- ============================================================================
-- GoOrganic — Seed Catalogue Imported from GO_Organic_Complete_Product_Catalogue.xlsx
-- Migration: 0004_seed_catalogue.sql
-- ============================================================================

insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active)
values
  ('rice', 'Rice', 'Traditional rice; Regular rice; Aromatic rice; Idli rice', 'assets/images/placeholders/rice.svg', '#6c8c53', 1, true),
  ('millets', 'Millets', 'Curated millets from GoOrganic Anna Nagar.', 'assets/images/placeholders/millets.svg', '#c89b4b', 2, true),
  ('millets-other-grains', 'Millets & Other Grains', 'Millets; Sorghum; Maize; Other grains', 'assets/images/placeholders/millets-other-grains.svg', '#9e472a', 3, true),
  ('millet-grain-products', 'Millet & Grain Products', 'Flakes; Puffed grains; Rava; Flour; Malt', 'assets/images/placeholders/millet-grain-products.svg', '#c89b4b', 4, true),
  ('rava-flour', 'Rava & Flour', 'Rava; Atta; Flour; Meal', 'assets/images/placeholders/rava-flour.svg', '#173f2b', 5, true),
  ('ready-to-cook-flour', 'Ready to Cook & Flour', 'Curated ready to cook & flour from GoOrganic Anna Nagar.', 'assets/images/placeholders/ready-to-cook-flour.svg', '#6c8c53', 6, true),
  ('spices-seasonings', 'Spices & Seasonings', 'Whole spices; Spice powders; Chilli varieties', 'assets/images/placeholders/spices-seasonings.svg', '#c89b4b', 7, true),
  ('traditional-herbs', 'Traditional Herbs', 'Dried roots; Botanicals; Herbal powders', 'assets/images/placeholders/traditional-herbs.svg', '#9e472a', 8, true),
  ('sweeteners', 'Sweeteners', 'Palm products; Jaggery; Cane sugars; Honey', 'assets/images/placeholders/sweeteners.svg', '#c89b4b', 9, true),
  ('oils', 'Oils', 'Edible oils; External-use oils; Essential oils', 'assets/images/placeholders/oils.svg', '#173f2b', 10, true),
  ('nuts-dry-fruits', 'Nuts & Dry Fruits', 'Nuts; Kernels; Dried fruits; Raisins', 'assets/images/placeholders/nuts-dry-fruits.svg', '#6c8c53', 11, true),
  ('seeds', 'Seeds', 'Edible seeds; Garden cress; Superfood seeds', 'assets/images/placeholders/seeds.svg', '#c89b4b', 12, true),
  ('pulses-legumes', 'Pulses & Legumes', 'Whole pulses; Split dals; Dehusked pulses; Soya', 'assets/images/placeholders/pulses-legumes.svg', '#9e472a', 13, true),
  ('dry-fruits', 'Dry Fruits', 'Curated dry fruits from GoOrganic Anna Nagar.', 'assets/images/placeholders/dry-fruits.svg', '#c89b4b', 14, true),
  ('pickles-condiments', 'Pickles & Condiments', 'Fruit pickles; Vegetable pickles; Tamarind; Vinegar', 'assets/images/placeholders/pickles-condiments.svg', '#173f2b', 15, true),
  ('ready-to-eat', 'Ready to Eat', 'Puffed grains; Aval/poha; Traditional snacks', 'assets/images/placeholders/ready-to-eat.svg', '#6c8c53', 16, true),
  ('vathal-vadagam-appalam', 'Vathal, Vadagam & Appalam', 'Vegetable vathal; Fruit vathal; Vadagam; Appalam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', '#c89b4b', 17, true),
  ('cooking-essentials', 'Cooking Essentials', 'Curated cooking essentials from GoOrganic Anna Nagar.', 'assets/images/placeholders/cooking-essentials.svg', '#9e472a', 18, true),
  ('salt', 'Salt', 'Sea salt; Rock salt; Crystal salt; Fine salt', 'assets/images/placeholders/salt.svg', '#c89b4b', 19, true),
  ('vinegars', 'Vinegars', 'Curated vinegars from GoOrganic Anna Nagar.', 'assets/images/placeholders/vinegars.svg', '#173f2b', 20, true),
  ('tea-coffee-herbal-drinks', 'Tea, Coffee & Herbal Drinks', 'Tea; Green tea; Black tea; Herbal infusion; Coffee; Drink mixes', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', '#6c8c53', 21, true),
  ('herbal-wellness', 'Herbal & Wellness', 'Herbal extracts; Dietary fibre; Functional powders', 'assets/images/placeholders/herbal-wellness.svg', '#c89b4b', 22, true),
  ('personal-home-care', 'Personal & Home Care', 'Bath soaps; Body wash; Hair care; Hair wash; Hair colour; Dishwashing; Laundry; Cleaning', 'assets/images/placeholders/personal-home-care.svg', '#9e472a', 23, true),
  ('pooja-ritual-products', 'Pooja & Ritual Products', 'Incense; Dhoop; Sambrani; Cow-dung products; Pooja accessories', 'assets/images/placeholders/pooja-ritual-products.svg', '#c89b4b', 24, true),
  ('flowers-natural-botanicals', 'Flowers & Natural Botanicals', 'Fresh flowers; Dried flowers; Herbal flowers', 'assets/images/placeholders/flowers-natural-botanicals.svg', '#173f2b', 25, true),
  ('masala-spice-blends', 'Masala & Spice Blends', 'Curry masala; Biryani masala; Regional blends', 'assets/images/placeholders/masala-spice-blends.svg', '#6c8c53', 26, true),
  ('chilled-fresh-products', 'Chilled & Fresh Products', 'Milk; Curd; Ghee; Butter; Eggs; Batter', 'assets/images/placeholders/chilled-fresh-products.svg', '#c89b4b', 27, true),
  ('probiotic-foods-drinks', 'Probiotic Foods & Drinks', 'Cultured dairy; Fermented drinks; Starter cultures', 'assets/images/placeholders/probiotic-foods-drinks.svg', '#9e472a', 28, true),
  ('branded-pantry-products', 'Branded Pantry Products', 'Curated branded pantry products from GoOrganic Anna Nagar.', 'assets/images/placeholders/branded-pantry-products.svg', '#c89b4b', 29, true),
  ('other-pantry-specialty', 'Other Pantry & Specialty', 'Curated other pantry & specialty from GoOrganic Anna Nagar.', 'assets/images/placeholders/other-pantry-specialty.svg', '#173f2b', 30, true),
  ('home-kitchen', 'Home & Kitchen', 'Water vessels; Brassware; Earthenware', 'assets/images/placeholders/home-kitchen.svg', '#6c8c53', 31, true),
  ('manure-gardening', 'Manure & Gardening', 'Organic manure; Cow dung; Garden inputs', 'assets/images/placeholders/manure-gardening.svg', '#c89b4b', 32, true),
  ('fresh-vegetables', 'Fresh Vegetables', 'Leafy greens; Roots & tubers; Fruit vegetables; Cruciferous; Other', 'assets/images/placeholders/fresh-vegetables.svg', '#9e472a', 33, true)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active;

insert into public.products (id, category_id, name, description, unit, price_inr, original_price_inr, stock_qty, low_stock_threshold, in_stock, tag, image_url, is_featured, is_bestseller, is_new, is_traditional, is_active)
values
  ('go-0001', 'rice', 'Mapillai Samba Rice', 'Local name: Maappillai Samba arisi. Traditional Rice. Form: Whole grain. Traditional red rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 115, 135, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', true, false, false, true, true),
  ('go-0002', 'rice', 'Poongar Rice', 'Local name: Poongar arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 195, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, true, false, true, true),
  ('go-0003', 'rice', 'Navara Rice', 'Local name: Navara arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 185, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, true, true, true),
  ('go-0004', 'rice', 'Kerala Matta Rice', 'Local name: Kerala Matta arisi. Traditional Rice. Form: Whole grain. Traditional parboiled rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 175, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0005', 'rice', 'Karunguruvai Rice', 'Local name: Karunguruvai arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 165, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0006', 'rice', 'Sivan Samba Rice', 'Local name: Sivan Samba arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 155, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0007', 'rice', 'Rajamudi Rice', 'Local name: Rajamudi arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 145, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0008', 'rice', 'Kichili Samba Rice', 'Local name: Kichili Samba arisi. Traditional Rice. Form: Whole grain. Traditional rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 135, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0009', 'rice', 'Ponni Rice – Hand-pounded', 'Local name: Kai kuthal Ponni arisi. Regular Rice. Form: Hand-pounded. Ponni. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 125, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0010', 'rice', 'Ponni Rice – Regular', 'Local name: Ponni arisi. Regular Rice. Form: Milled / polished. Ponni. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 115, 135, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0011', 'rice', 'Boiled Ponni Rice', 'Local name: Puzhungal Ponni arisi. Regular Rice. Form: Parboiled. Ponni. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 195, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0012', 'rice', 'Raw Ponni Rice', 'Local name: Pachai Ponni arisi. Regular Rice. Form: Raw rice. Ponni. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 185, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0013', 'rice', 'Boiled Thungamalli Rice', 'Local name: Puzhungal Thungamalli arisi. Regular Rice. Form: Parboiled. Thungamalli. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 175, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0014', 'rice', 'Sona Masoori Brown Rice', 'Local name: Sona Masoori brown arisi. Regular Rice. Form: Brown rice. Sona Masoori. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 165, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0015', 'rice', 'Sona Masoori – Lightly Polished', 'Local name: Sona Masoori arisi. Regular Rice. Form: Lightly polished. Sona Masoori. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 155, null, 25, 5, true, 'Regular Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0016', 'rice', 'Ponmani Gundu Idli Rice', 'Local name: Ponmani gundu idli arisi. Idli Rice. Form: Whole rice. Idli rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 145, null, 25, 5, true, 'Idli Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0017', 'rice', 'Ponmani Broken Idli Rice', 'Local name: Ponmani udaitha idli arisi. Idli Rice. Form: Broken rice. Idli rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 135, null, 25, 5, true, 'Idli Rice', 'assets/images/placeholders/rice.svg', false, false, true, false, true),
  ('go-0018', 'rice', 'Poongar Idli Rice', 'Local name: Poongar idli arisi. Idli Rice. Form: Whole rice. Idli rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 125, null, 25, 5, true, 'Idli Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0019', 'rice', 'Basmati Rice', 'Local name: Basmati arisi. Aromatic Rice. Form: Long-grain aromatic rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 115, 135, 25, 5, true, 'Aromatic Rice', 'assets/images/placeholders/rice.svg', false, false, false, false, true),
  ('go-0020', 'rice', 'Vasanai Seeraga Samba Rice', 'Local name: Vaasana Seeraga Samba arisi. Aromatic Rice. Form: Aromatic rice. Seeraga Samba. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 195, null, 25, 5, true, 'Aromatic Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0021', 'rice', 'Kaatuyanam Rice', 'Local name: Kaatuyanam arisi. Traditional Rice. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 185, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0022', 'rice', 'Thooyamalli Rice', 'Local name: Thooyamalli arisi. Traditional Rice. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 175, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0023', 'rice', 'Seeraga Samba Rice', 'Local name: Seeraga Samba arisi. Traditional Rice. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 165, null, 25, 5, true, 'Traditional Rice', 'assets/images/placeholders/rice.svg', false, false, false, true, true),
  ('go-0024', 'millets', 'Brown Top Millet', 'Local name: Brown top millet. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', true, false, false, false, true),
  ('go-0025', 'millets', 'Barnyard Millet', 'Local name: Kuthiraivali. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, true, false, false, true),
  ('go-0026', 'millets', 'Little Millet', 'Local name: Saamai. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0027', 'millets', 'Kodo Millet', 'Local name: Varagu. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0028', 'millets', 'Foxtail Millet', 'Local name: Thinai. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, 85, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0029', 'millets', 'Finger Millet', 'Local name: Ragi / Kezhvaragu. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0030', 'millets', 'Pearl Millet – Naatu Gundu', 'Local name: Naatu gundu kambu. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0031', 'millets', 'Pearl Millet – Naatu Pattai', 'Local name: Naatu pattai kambu. Whole Millets. Form: Whole grain. 500 g pack noted in source. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Whole Millets', 'assets/images/placeholders/millets.svg', false, false, true, false, true),
  ('go-0032', 'millets-other-grains', 'White Cholam', 'Local name: Vellai cholam. Sorghum / Maize. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 110, null, 25, 5, true, 'Sorghum / Maize', 'assets/images/placeholders/millets-other-grains.svg', true, false, false, false, true),
  ('go-0033', 'millets-other-grains', 'Red Cholam', 'Local name: Sivappu cholam. Sorghum / Maize. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 100, null, 25, 5, true, 'Sorghum / Maize', 'assets/images/placeholders/millets-other-grains.svg', false, true, false, false, true),
  ('go-0034', 'millets-other-grains', 'Maize / Makkacholam', 'Local name: Makkacholam. Sorghum / Maize. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 90, null, 25, 5, true, 'Sorghum / Maize', 'assets/images/placeholders/millets-other-grains.svg', false, false, false, false, true),
  ('go-0035', 'millets', 'Arikalu / Kodo Millet', 'Local name: Arikalu. Branded Millet Products. Brand: Prakruthivanam. Form: Whole grain / powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0036', 'millets', 'Audu Korralu Millet – verify', 'Local name: Audu korralu. Branded Millet Products. Brand: Prakruthivanam. Form: Whole grain / powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0037', 'millets', 'Sprouted Ragi Malt Powder', 'Local name: Mulaikattiya ragi malt maavu. Branded Millet Products. Brand: Prakruthivanam. Form: Whole grain / powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, 85, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/millets.svg', false, false, false, false, true),
  ('go-0038', 'millet-grain-products', 'Samai Flakes', 'Local name: Saamai flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 165, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', true, false, false, false, true),
  ('go-0039', 'millet-grain-products', 'Kuthiraivali Flakes', 'Local name: Kuthiraivali flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 155, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, true, false, false, true),
  ('go-0040', 'millet-grain-products', 'Varagu Flakes', 'Local name: Varagu flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0041', 'millet-grain-products', 'Thinai Flakes', 'Local name: Thinai flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0042', 'millet-grain-products', 'Kambu Flakes', 'Local name: Kambu flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0043', 'millet-grain-products', 'Ragi Flakes', 'Local name: Ragi flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 115, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0044', 'millet-grain-products', 'Cholam Flakes', 'Local name: Cholam flakes. Flakes and puffed grains. Form: Flattened flakes. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0045', 'millet-grain-products', 'Nel Pori', 'Local name: Nel pori. Flakes and puffed grains. Form: Puffed grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, true, false, true),
  ('go-0046', 'millet-grain-products', 'Rolled Oats', 'Local name: Rolled oats. Flakes and puffed grains. Form: Rolled grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, 105, 25, 5, true, 'Flakes and puffed grains', 'assets/images/placeholders/millet-grain-products.svg', false, false, false, false, true),
  ('go-0047', 'rava-flour', 'Multimillet Rava', 'Local name: Multi-millet rava. Rava. Form: Coarse meal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Rava', 'assets/images/placeholders/rava-flour.svg', true, false, false, false, true),
  ('go-0048', 'rava-flour', 'Millet Rava – Assorted', 'Local name: Millet rava. Rava. Form: Coarse meal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Rava', 'assets/images/placeholders/rava-flour.svg', false, true, false, false, true),
  ('go-0049', 'rava-flour', 'Karuppu Kavuni Rava', 'Local name: Karuppu kavuni rava. Rava. Form: Coarse meal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Rava', 'assets/images/placeholders/rava-flour.svg', false, false, false, false, true),
  ('go-0050', 'ready-to-cook-flour', 'Soya Chunks', 'Local name: Soya chunks. Convenience foods / flour. Form: Dried chunks. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 130, null, 25, 5, true, 'Convenience foods / flour', 'assets/images/placeholders/ready-to-cook-flour.svg', true, false, false, false, true),
  ('go-0051', 'ready-to-cook-flour', 'Makhana / Fox Nuts', 'Local name: Makhana. Convenience foods / flour. Form: Puffed seed. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 120, null, 25, 5, true, 'Convenience foods / flour', 'assets/images/placeholders/ready-to-cook-flour.svg', false, true, false, false, true),
  ('go-0052', 'ready-to-cook-flour', 'Pasta', 'Local name: Pasta. Convenience foods / flour. Form: Dried pasta. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 110, null, 25, 5, true, 'Convenience foods / flour', 'assets/images/placeholders/ready-to-cook-flour.svg', false, false, false, false, true),
  ('go-0053', 'ready-to-cook-flour', 'Multigrain Atta', 'Local name: Pala thaaniya maavu. Convenience foods / flour. Form: Flour. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 100, null, 25, 5, true, 'Convenience foods / flour', 'assets/images/placeholders/ready-to-cook-flour.svg', false, false, false, false, true),
  ('go-0054', 'ready-to-cook-flour', 'Chickpea Flour – verify', 'Local name: Kondakadalai maavu. Convenience foods / flour. Form: Flour. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 90, null, 25, 5, true, 'Convenience foods / flour', 'assets/images/placeholders/ready-to-cook-flour.svg', false, false, false, false, true),
  ('go-0055', 'spices-seasonings', 'Chilli Powder', 'Local name: Milagai thool. Spice Powders. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 85, 105, 25, 5, true, 'Spice Powders', 'assets/images/placeholders/spices-seasonings.svg', true, false, false, false, true),
  ('go-0056', 'spices-seasonings', 'Kashmiri Chilli Powder', 'Local name: Kashmiri milagai thool. Spice Powders. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 165, null, 25, 5, true, 'Spice Powders', 'assets/images/placeholders/spices-seasonings.svg', false, true, false, false, true),
  ('go-0057', 'spices-seasonings', 'Turmeric Powder', 'Local name: Manjal thool. Spice Powders. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 155, null, 25, 5, true, 'Spice Powders', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0058', 'spices-seasonings', 'Gundu Chilli', 'Local name: Gundu milagai. Whole Spices. Form: Whole chilli. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 145, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0059', 'spices-seasonings', 'Small Red Chilli', 'Local name: Siru milagai. Whole Spices. Form: Whole chilli. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 135, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, true, false, true),
  ('go-0060', 'spices-seasonings', 'Round Red Chilli', 'Local name: Urundai milagai. Whole Spices. Form: Whole chilli. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 125, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0061', 'spices-seasonings', 'Kashmiri Chilli – Whole', 'Local name: Kashmiri milagai. Whole Spices. Form: Whole chilli. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 115, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0062', 'spices-seasonings', 'Coriander Seeds', 'Local name: Naatu thaniya / malli. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 105, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0063', 'spices-seasonings', 'Black Pepper', 'Local name: Milagu. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 95, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0064', 'spices-seasonings', 'White Pepper', 'Local name: Vellai milagu. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 85, 105, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0065', 'spices-seasonings', 'Cumin Seeds', 'Local name: Seeragam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 165, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0066', 'spices-seasonings', 'Fennel Seeds', 'Local name: Sombu. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 155, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0067', 'spices-seasonings', 'Black Cumin / Nigella Seeds', 'Local name: Karunjeeragam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 145, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0068', 'spices-seasonings', 'Ajwain / Carom Seeds', 'Local name: Omam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 135, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0069', 'spices-seasonings', 'Bay Leaf', 'Local name: Brinji ilai. Whole Spices. Form: Dried leaf. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 125, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0070', 'spices-seasonings', 'Stone Flower', 'Local name: Kalpasi. Whole Spices. Form: Dried lichen. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 115, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0071', 'spices-seasonings', 'Green Cardamom', 'Local name: Elakkai. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 105, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0072', 'spices-seasonings', 'Black Cardamom', 'Local name: Karuppu elakkai. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 95, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0073', 'spices-seasonings', 'Cinnamon', 'Local name: Pattai. Whole Spices. Form: Bark spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g bar', 65, 85, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, true, false, true),
  ('go-0074', 'spices-seasonings', 'Cinnamon Quills', 'Local name: Surul pattai. Whole Spices. Form: Bark spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g bar', 145, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0075', 'spices-seasonings', 'Wild Cumin', 'Local name: Kaatu seeragam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 155, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0076', 'spices-seasonings', 'Star Anise', 'Local name: Annasi poo. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 145, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0077', 'spices-seasonings', 'Mace', 'Local name: Jathipathri. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 135, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0078', 'spices-seasonings', 'Marathi Moggu', 'Local name: Marathi moggu. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 125, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0079', 'spices-seasonings', 'Fenugreek Seeds', 'Local name: Vendhayam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 115, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0080', 'spices-seasonings', 'Shahi Jeera', 'Local name: Sha jeeragam. Whole Spices. Form: Whole spice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 105, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0081', 'spices-seasonings', 'Dried Rosemary', 'Local name: Ularndha rosemary. Whole Spices. Form: Dried herb. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 95, null, 25, 5, true, 'Whole Spices', 'assets/images/placeholders/spices-seasonings.svg', false, false, false, false, true),
  ('go-0082', 'traditional-herbs', 'Licorice Root', 'Local name: Athimadhuram. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 90, 110, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', true, false, false, true, true),
  ('go-0083', 'traditional-herbs', 'Nannari Root', 'Local name: Nannari ver. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 170, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, true, false, true, true),
  ('go-0084', 'traditional-herbs', 'Lesser Galangal', 'Local name: Chitharathai. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 160, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0085', 'traditional-herbs', 'Sweet Flag / Vasambu', 'Local name: Vasambu. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 150, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0086', 'traditional-herbs', 'Nutmeg', 'Local name: Jathikkai. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 140, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0087', 'traditional-herbs', 'Gallnut', 'Local name: Maasikkai. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 130, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, true, true, true),
  ('go-0088', 'traditional-herbs', 'Vetiver Root', 'Local name: Vettiver ver. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 120, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0089', 'traditional-herbs', 'Dry Ginger', 'Local name: Sukku. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 110, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0090', 'traditional-herbs', 'Long Pepper', 'Local name: Thippili. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 100, null, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0091', 'traditional-herbs', 'Cubeb Pepper', 'Local name: Vaalaimilagu. Dried Roots & Herbs. Form: Dried whole / cut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 90, 110, 25, 5, true, 'Dried Roots & Herbs', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0092', 'traditional-herbs', 'Assorted Powdered Herbs', 'Local name: Mooligai podi. Herbal Powders. Brand: Annai Aravindh. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 170, null, 25, 5, true, 'Annai Aravindh', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0093', 'traditional-herbs', 'Kodaikanal Herbal Root Kit – Roots Only', 'Local name: Kodaikanal mooligai ver kalavai. Herbal Roots. Brand: Wild Ideas. Form: Dried roots. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 160, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/traditional-herbs.svg', false, false, false, true, true),
  ('go-0094', 'sweeteners', 'Palm Candy Crystals', 'Local name: Panangarkandu. Natural & Traditional Sweeteners. Form: Crystals. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 170, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', true, false, false, true, true),
  ('go-0095', 'sweeteners', 'Palm Sugar', 'Local name: Panai vellam. Natural & Traditional Sweeteners. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 160, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, true, false, true, true),
  ('go-0096', 'sweeteners', 'Country Sugar', 'Local name: Naatu sakkarai. Natural & Traditional Sweeteners. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 150, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0097', 'sweeteners', 'Brown Sugar', 'Local name: Brown sugar. Natural & Traditional Sweeteners. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 140, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0098', 'sweeteners', 'Khandsari Sugar', 'Local name: Khandsari sakkarai. Natural & Traditional Sweeteners. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 130, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0099', 'sweeteners', 'Coconut Sugar', 'Local name: Thengai sakkarai. Natural & Traditional Sweeteners. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 120, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0100', 'sweeteners', 'Crystallised Palm Jaggery', 'Local name: Padiga karupatti. Natural & Traditional Sweeteners. Form: Crystals. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 110, 130, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0101', 'sweeteners', 'Jaggery', 'Local name: Vellam. Natural & Traditional Sweeteners. Form: Block / powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 190, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, true, true, true),
  ('go-0102', 'sweeteners', 'Palm Jaggery', 'Local name: Karupatti. Natural & Traditional Sweeteners. Form: Block. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 180, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0103', 'sweeteners', 'Honey', 'Local name: Then. Natural & Traditional Sweeteners. Form: Liquid. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 170, null, 25, 5, true, 'Natural & Traditional Sweete', 'assets/images/placeholders/sweeteners.svg', false, false, false, true, true),
  ('go-0104', 'oils', 'Groundnut Oil', 'Local name: Kadalai ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 300, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', true, false, false, false, true),
  ('go-0105', 'oils', 'Gingelly / Sesame Oil', 'Local name: Nallennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 290, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, true, false, false, true),
  ('go-0106', 'oils', 'Coconut Oil', 'Local name: Thengai ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 280, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0107', 'oils', 'Virgin Coconut Oil', 'Local name: Virgin thengai ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 270, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0108', 'oils', 'Sunflower Oil', 'Local name: Suriyakanthi ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 260, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0109', 'oils', 'Extra Virgin Olive Oil', 'Local name: Olive ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 250, 285, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0110', 'oils', 'Mustard Oil', 'Local name: Kadugu ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 330, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0111', 'oils', 'Mahua / Illupai Oil', 'Local name: Illupai ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 320, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0112', 'oils', 'Castor Oil', 'Local name: Aamanakku ennai. External-use / Multipurpose Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 310, null, 25, 5, true, 'External-use / Multipurpose ', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0113', 'oils', 'Neem Oil', 'Local name: Veppennai. External-use / Multipurpose Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 300, null, 25, 5, true, 'External-use / Multipurpose ', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0114', 'oils', 'Black Seed Oil', 'Local name: Karunjeeraga ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 290, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0115', 'oils', 'Avocado Oil', 'Local name: Avocado ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 280, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, true, false, true),
  ('go-0116', 'oils', 'Flaxseed Oil', 'Local name: Aali vithai ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 270, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0117', 'oils', 'Almond Oil', 'Local name: Badam ennai. Edible Oils. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 260, null, 25, 5, true, 'Edible Oils', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0118', 'oils', 'Kodaikanal Herbal Coconut Oil Blend', 'Local name: Kodaikanal kalavai thengai ennai. Herbal / Blended Oils. Brand: Wild Ideas. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 250, 285, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/oils.svg', false, false, false, false, true),
  ('go-0119', 'nuts-dry-fruits', 'Pistachios – Shelled', 'Local name: Pista. Nuts & Kernels. Form: Shelled. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 310, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', true, false, false, false, true),
  ('go-0120', 'nuts-dry-fruits', 'Pistachios – In Shell', 'Local name: Pista with shell. Nuts & Kernels. Form: In shell. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 300, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, true, false, false, true),
  ('go-0121', 'nuts-dry-fruits', 'Cashew Nuts', 'Local name: Mundhiri paruppu. Nuts & Kernels. Form: Whole. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 290, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0122', 'nuts-dry-fruits', 'Walnuts', 'Local name: Akroot. Nuts & Kernels. Form: Whole. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 280, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0123', 'nuts-dry-fruits', 'Almonds', 'Local name: Badam. Nuts & Kernels. Form: Whole. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 270, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0124', 'nuts-dry-fruits', 'Roasted Groundnuts', 'Local name: Varutha verkadalai. Nuts & Kernels. Form: Roasted. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 260, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0125', 'nuts-dry-fruits', 'Raw Groundnuts', 'Local name: Pachai verkadalai. Nuts & Kernels. Form: Raw / dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 250, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0126', 'nuts-dry-fruits', 'Roasted Split Groundnuts', 'Local name: Udaitha varutha verkadalai. Nuts & Kernels. Form: Roasted split. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0127', 'nuts-dry-fruits', 'Roasted Gram', 'Local name: Pottukadalai. Nuts & Kernels. Form: Roasted. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 230, 265, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0128', 'nuts-dry-fruits', 'Dry Coconut', 'Local name: Kopparai. Nuts & Kernels. Form: Dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 310, null, 25, 5, true, 'Nuts & Kernels', 'assets/images/placeholders/nuts-dry-fruits.svg', false, false, false, false, true),
  ('go-0129', 'seeds', 'Garden Cress Seeds – verify', 'Local name: Aali vithai / halim. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 185, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', true, false, true, false, true),
  ('go-0130', 'seeds', 'Sunflower Seeds', 'Local name: Suriyakanthi vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 175, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, true, false, false, true),
  ('go-0131', 'seeds', 'Pumpkin Seeds', 'Local name: Poosani vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 165, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0132', 'seeds', 'Cucumber Seeds', 'Local name: Vellarikka vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 155, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0133', 'seeds', 'Watermelon Seeds', 'Local name: Tharbusani vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 145, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0134', 'seeds', 'Black Sesame Seeds', 'Local name: Karuppu ellu. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 135, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0135', 'seeds', 'White Sesame Seeds', 'Local name: Vellai ellu. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 125, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0136', 'seeds', 'Flaxseeds', 'Local name: Aali vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 115, 135, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0137', 'seeds', 'Basil Seeds', 'Local name: Sabja vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 195, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0138', 'seeds', 'Chia Seeds', 'Local name: Chia vithai. Edible Seeds. Form: Seeds. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 185, null, 25, 5, true, 'Edible Seeds', 'assets/images/placeholders/seeds.svg', false, false, false, false, true),
  ('go-0139', 'pulses-legumes', 'Rajma', 'Local name: Rajma. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0140', 'pulses-legumes', 'Green Peas – Dried', 'Local name: Pachai pattani. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0141', 'pulses-legumes', 'Brown Peas', 'Local name: Pazhuppu pattani. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0142', 'pulses-legumes', 'Black Urad – Whole', 'Local name: Karuppu ulundhu. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 115, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0143', 'pulses-legumes', 'Green Gram – Whole', 'Local name: Pachai payaru. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, true, false, true),
  ('go-0144', 'pulses-legumes', 'Naatu Green Gram', 'Local name: Naatu pachai payaru. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0145', 'pulses-legumes', 'White Chickpeas', 'Local name: Vellai kondakadalai. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, 105, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0146', 'pulses-legumes', 'Brown Cowpeas', 'Local name: Brown karamani. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 165, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0147', 'pulses-legumes', 'White Cowpeas', 'Local name: Vellai karamani. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 155, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0148', 'pulses-legumes', 'Field Beans', 'Local name: Mochai. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0149', 'pulses-legumes', 'Black Chickpeas', 'Local name: Karuppu kondakadalai. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0150', 'pulses-legumes', 'Soya Beans', 'Local name: Soya beans. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0151', 'pulses-legumes', 'Horse Gram – Brown', 'Local name: Kollu. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 115, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0152', 'pulses-legumes', 'Horse Gram – Black', 'Local name: Karuppu kollu. Whole Pulses. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Whole Pulses', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0153', 'pulses-legumes', 'Toor Dal', 'Local name: Thuvaram paruppu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0154', 'pulses-legumes', 'Bengal Gram / Chana Dal', 'Local name: Kadalai paruppu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, 105, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0155', 'pulses-legumes', 'Urad Dal – Broken', 'Local name: Ullundhu udaithathu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 165, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0156', 'pulses-legumes', 'Green Gram – Split', 'Local name: Paasi paruppu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 155, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0157', 'pulses-legumes', 'Black Gram – Split', 'Local name: Karuppu ulundhu udaithathu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 145, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, true, false, true),
  ('go-0158', 'pulses-legumes', 'Masoor Dal', 'Local name: Masoor paruppu. Split Dals & Lentils. Form: Split dal. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0159', 'pulses-legumes', 'Stone-ground Split Toor Dal', 'Local name: Aattukkal thuvaram paruppu. Split Dals & Lentils. Form: Stone-ground split. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Split Dals & Lentils', 'assets/images/placeholders/pulses-legumes.svg', false, false, false, false, true),
  ('go-0160', 'dry-fruits', 'Black Raisins', 'Local name: Karuppu ular thiratchai. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0161', 'dry-fruits', 'Brown Raisins', 'Local name: Pazhuppu ular thiratchai. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 230, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0162', 'dry-fruits', 'Dried Figs', 'Local name: Athipazham. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 220, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0163', 'dry-fruits', 'Dried Cherries', 'Local name: Cherry. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 210, 245, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0164', 'dry-fruits', 'Dried Blackberries', 'Local name: Blackberry. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 290, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0165', 'dry-fruits', 'Dried Blueberries', 'Local name: Blueberry. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 280, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0166', 'dry-fruits', 'Dried Kiwi', 'Local name: Kiwi. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 270, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0167', 'dry-fruits', 'Dried Apricots', 'Local name: Apricot. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 260, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0168', 'dry-fruits', 'Sweetened Amla', 'Local name: Inippu nellikkai. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 250, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0169', 'dry-fruits', 'Ber / Jujube Fruit', 'Local name: Ilandhai pazham. Dried Fruits. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Dried Fruits', 'assets/images/placeholders/dry-fruits.svg', false, false, false, false, true),
  ('go-0170', 'pickles-condiments', 'Mango Pickle', 'Local name: Maangai oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 135, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0171', 'pickles-condiments', 'Amla Pickle', 'Local name: Nellikai oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 125, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, true, false, true),
  ('go-0172', 'pickles-condiments', 'Gongura Pickle', 'Local name: Gongura oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 115, 135, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0173', 'pickles-condiments', 'Red Chilli Pickle', 'Local name: Sivappu milagai oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 195, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0174', 'pickles-condiments', 'Ginger Pickle', 'Local name: Inji oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 185, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0175', 'pickles-condiments', 'Lemon Pickle', 'Local name: Elumichai oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 175, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0176', 'pickles-condiments', 'Green Tamarind Pickle', 'Local name: Pachai puli oorugai. Pickles. Brand: Prakruthivanam. Form: Pickle. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 165, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/pickles-condiments.svg', false, false, false, false, true),
  ('go-0177', 'ready-to-eat', 'Puffed Rice', 'Local name: Pori. Puffed & Flattened Grains. Form: Puffed rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 105, null, 25, 5, true, 'Puffed & Flattened Grains', 'assets/images/placeholders/ready-to-eat.svg', false, false, false, false, true),
  ('go-0178', 'ready-to-eat', 'Karuppu Kavuni Aval', 'Local name: Karuppu kavuni aval. Puffed & Flattened Grains. Form: Flattened rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 95, null, 25, 5, true, 'Puffed & Flattened Grains', 'assets/images/placeholders/ready-to-eat.svg', false, false, false, false, true),
  ('go-0179', 'ready-to-eat', 'Mapillai Samba Aval', 'Local name: Maappillai samba aval. Puffed & Flattened Grains. Form: Flattened rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 85, null, 25, 5, true, 'Puffed & Flattened Grains', 'assets/images/placeholders/ready-to-eat.svg', false, false, false, true, true),
  ('go-0180', 'ready-to-eat', 'Medium Aval / Poha', 'Local name: Nadu thadiman aval. Puffed & Flattened Grains. Form: Flattened rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 75, null, 25, 5, true, 'Puffed & Flattened Grains', 'assets/images/placeholders/ready-to-eat.svg', false, false, false, false, true),
  ('go-0181', 'vathal-vadagam-appalam', 'Kothavarangai Vathal', 'Local name: Kothavarangai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 65, 85, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0182', 'vathal-vadagam-appalam', 'Manathakkali Vathal', 'Local name: Manathakkali vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 145, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0183', 'vathal-vadagam-appalam', 'Dried Curry Leaves', 'Local name: Ularndha karuveppilai. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 135, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0184', 'vathal-vadagam-appalam', 'Bitter Gourd Vathal', 'Local name: Pavakkai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 125, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0185', 'vathal-vadagam-appalam', 'Okra Vathal', 'Local name: Vendakkai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 115, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, true, true, true),
  ('go-0186', 'vathal-vadagam-appalam', 'Brinjal Vathal', 'Local name: Kathirikai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 105, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0187', 'vathal-vadagam-appalam', 'Sundakkai Vathal', 'Local name: Sundakkai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 95, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0188', 'vathal-vadagam-appalam', 'Salted Citron', 'Local name: Uppu narthangai. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 85, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0189', 'vathal-vadagam-appalam', 'Chilli Vathal', 'Local name: Milagai vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 75, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0190', 'vathal-vadagam-appalam', 'Dried Neem Flowers', 'Local name: Veppampoo. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 65, 85, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0191', 'vathal-vadagam-appalam', 'Rice Appalam', 'Local name: Arisi appalam. Appalam & Vadagam. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 145, null, 25, 5, true, 'Appalam & Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0192', 'vathal-vadagam-appalam', 'Special Appalam', 'Local name: Special appalam. Appalam & Vadagam. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 135, null, 25, 5, true, 'Appalam & Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0193', 'vathal-vadagam-appalam', 'Appalam Poo', 'Local name: Appalam poo. Appalam & Vadagam. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 125, null, 25, 5, true, 'Appalam & Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0194', 'vathal-vadagam-appalam', 'Rice Leaf Vadagam', 'Local name: Ilai vadagam – rice. Appalam & Vadagam. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 115, null, 25, 5, true, 'Appalam & Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0195', 'vathal-vadagam-appalam', 'Ragi Leaf Vadagam', 'Local name: Ilai vadagam – ragi. Appalam & Vadagam. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 105, null, 25, 5, true, 'Appalam & Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0196', 'vathal-vadagam-appalam', 'Neetu Vathal', 'Local name: Neetu vathal. Vathal / dried vegetables. Form: Dried / sun-dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 95, null, 25, 5, true, 'Vathal / dried vegetables', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0197', 'vathal-vadagam-appalam', 'House-made Vadagam', 'Local name: Veetu vadagam. Vadagam. Form: Seasoning ball / dried mix. House-made. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '200 g', 85, null, 25, 5, true, 'Vadagam', 'assets/images/placeholders/vathal-vadagam-appalam.svg', false, false, false, true, true),
  ('go-0198', 'cooking-essentials', 'Kodampuli / Malabar Tamarind', 'Local name: Kodampuli. Tamarind & Souring Agents. Form: Dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 90, null, 25, 5, true, 'Tamarind & Souring Agents', 'assets/images/placeholders/cooking-essentials.svg', false, false, false, false, true),
  ('go-0199', 'cooking-essentials', 'Regular Tamarind', 'Local name: Puli. Tamarind & Souring Agents. Form: Block / paste; confirm. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 80, 100, 25, 5, true, 'Tamarind & Souring Agents', 'assets/images/placeholders/cooking-essentials.svg', false, false, true, false, true),
  ('go-0200', 'salt', 'Brown Crystal Sea Salt', 'Local name: Pazhuppu kadal uppu. Sea Salt & Rock Salt. Form: Crystals. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 115, null, 25, 5, true, 'Sea Salt & Rock Salt', 'assets/images/placeholders/salt.svg', false, false, false, false, true),
  ('go-0201', 'salt', 'White Crystal Sea Salt', 'Local name: Vellai kadal uppu. Sea Salt & Rock Salt. Form: Crystals. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 105, null, 25, 5, true, 'Sea Salt & Rock Salt', 'assets/images/placeholders/salt.svg', false, false, false, false, true),
  ('go-0202', 'salt', 'Himalayan Pink Rock Salt – Crystals', 'Local name: Imayam pink kal uppu. Sea Salt & Rock Salt. Form: Crystals. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 95, null, 25, 5, true, 'Sea Salt & Rock Salt', 'assets/images/placeholders/salt.svg', false, false, false, false, true),
  ('go-0203', 'salt', 'Himalayan Pink Salt – Fine', 'Local name: Imayam pink uppu. Sea Salt & Rock Salt. Form: Fine salt. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 85, null, 25, 5, true, 'Sea Salt & Rock Salt', 'assets/images/placeholders/salt.svg', false, false, false, false, true),
  ('go-0204', 'vinegars', 'Apple Cider Vinegar', 'Local name: Apple cider vinegar. Fruit Vinegar. Brand: Bragg. Form: Vinegar. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 350, null, 25, 5, true, 'Bragg', 'assets/images/placeholders/vinegars.svg', false, false, false, false, true),
  ('go-0205', 'vinegars', 'CRF Honey – verify label', 'Local name: Then. Unclear / Verify. Brand: CRF. Form: Unclear. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 340, null, 25, 5, true, 'CRF', 'assets/images/placeholders/vinegars.svg', false, false, false, false, true),
  ('go-0206', 'tea-coffee-herbal-drinks', 'Sukku Coffee Mix', 'Local name: Sukku kaapi. Tea / Coffee / Herbal Infusions. Form: Coffee mix. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 200, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0207', 'tea-coffee-herbal-drinks', 'Chamomile Tea – Flowers', 'Local name: Chamomile poo tea. Tea / Coffee / Herbal Infusions. Form: Herbal infusion. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 190, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0208', 'tea-coffee-herbal-drinks', 'Chamomile Tea Bags', 'Local name: Chamomile tea bags. Tea / Coffee / Herbal Infusions. Form: Tea bags. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 180, 215, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0209', 'tea-coffee-herbal-drinks', 'Black Tea', 'Local name: Karuppu tea. Tea / Coffee / Herbal Infusions. Form: Tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 260, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0210', 'tea-coffee-herbal-drinks', 'Coffee', 'Local name: Kaapi. Tea / Coffee / Herbal Infusions. Form: Coffee. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 250, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0211', 'tea-coffee-herbal-drinks', 'Chocolate Tea', 'Local name: Chocolate tea. Tea / Coffee / Herbal Infusions. Form: Flavoured tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0212', 'tea-coffee-herbal-drinks', 'Chocolate Coffee', 'Local name: Chocolate coffee. Tea / Coffee / Herbal Infusions. Form: Flavoured coffee. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 230, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0213', 'tea-coffee-herbal-drinks', 'Avarampoo Herbal Infusion', 'Local name: Avarampoo drink. Tea / Coffee / Herbal Infusions. Form: Herbal infusion. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 220, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, true, true, true),
  ('go-0214', 'tea-coffee-herbal-drinks', 'Cardamom Tea', 'Local name: Elakkai tea. Tea / Coffee / Herbal Infusions. Form: Flavoured tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 210, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0215', 'tea-coffee-herbal-drinks', 'Chocolate Tea – Chamraj', 'Local name: Chamraj chocolate tea. Tea / Coffee / Herbal Infusions. Brand: Chamraj. Form: Tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 200, null, 25, 5, true, 'Chamraj', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0216', 'tea-coffee-herbal-drinks', 'Green Tea – Korakundah', 'Local name: Korakundah green tea. Tea / Coffee / Herbal Infusions. Brand: Korakundah. Form: Green tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 190, null, 25, 5, true, 'Korakundah', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0217', 'tea-coffee-herbal-drinks', 'Peppermint Infusion – Chamraj', 'Local name: Chamraj peppermint infusion. Tea / Coffee / Herbal Infusions. Brand: Chamraj. Form: Herbal infusion. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 180, 215, 25, 5, true, 'Chamraj', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0218', 'tea-coffee-herbal-drinks', 'Masala Chai – Chamraj', 'Local name: Chamraj masala chai. Tea / Coffee / Herbal Infusions. Brand: Chamraj. Form: Spiced tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 260, null, 25, 5, true, 'Chamraj', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0219', 'tea-coffee-herbal-drinks', 'Paruthi Paal Mix', 'Local name: Paruthi paal. Tea / Coffee / Herbal Infusions. Form: Drink mix. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 250, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0220', 'tea-coffee-herbal-drinks', 'Tulsi Detox Kahwa', 'Local name: Thulasi detox kahwa. Tea / Coffee / Herbal Infusions. Form: Herbal infusion. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0221', 'tea-coffee-herbal-drinks', 'Tulsi Green Tea – Honey Lemon', 'Local name: Thulasi green tea honey lemon. Tea / Coffee / Herbal Infusions. Form: Green tea blend. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 230, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0222', 'tea-coffee-herbal-drinks', 'Tulsi Green Tea – Jasmine', 'Local name: Thulasi jasmine green tea. Tea / Coffee / Herbal Infusions. Form: Green tea blend. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 220, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0223', 'tea-coffee-herbal-drinks', 'Tulsi Ginger Tea', 'Local name: Thulasi inji tea. Tea / Coffee / Herbal Infusions. Form: Herbal tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 210, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0224', 'tea-coffee-herbal-drinks', 'Moringa Hibiscus Tea', 'Local name: Murungai semparuthi tea. Tea / Coffee / Herbal Infusions. Form: Herbal infusion. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 200, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0225', 'tea-coffee-herbal-drinks', 'Tulsi Original Tea', 'Local name: Thulasi original tea. Tea / Coffee / Herbal Infusions. Form: Herbal tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 190, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0226', 'tea-coffee-herbal-drinks', 'Tulsi Masala Chai', 'Local name: Thulasi masala chai. Tea / Coffee / Herbal Infusions. Form: Spiced tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 180, 215, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0227', 'tea-coffee-herbal-drinks', 'Tulsi Honey Chamomile Tea', 'Local name: Thulasi then chamomile. Tea / Coffee / Herbal Infusions. Form: Herbal tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 260, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, true, true, true),
  ('go-0228', 'tea-coffee-herbal-drinks', 'Tulsi Green Tea – Ashwagandha', 'Local name: Thulasi ashwagandha green tea. Tea / Coffee / Herbal Infusions. Form: Green tea blend. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 250, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0229', 'tea-coffee-herbal-drinks', 'Tulsi Green Tea – Pomegranate', 'Local name: Thulasi maathulai green tea. Tea / Coffee / Herbal Infusions. Form: Green tea blend. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 240, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0230', 'tea-coffee-herbal-drinks', 'Tulsi Sweet Rose Tea', 'Local name: Thulasi rose tea. Tea / Coffee / Herbal Infusions. Form: Herbal tea. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 230, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0231', 'tea-coffee-herbal-drinks', 'Tulsi Green Tea – Classic', 'Local name: Thulasi classic green tea. Tea / Coffee / Herbal Infusions. Form: Green tea blend. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 220, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0232', 'tea-coffee-herbal-drinks', 'ABC Drink Mix', 'Local name: Apple beetroot carrot. Tea / Coffee / Herbal Infusions. Form: Drink mix. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 210, null, 25, 5, true, 'Tea / Coffee / Herbal Infusi', 'assets/images/placeholders/tea-coffee-herbal-drinks.svg', false, false, false, true, true),
  ('go-0233', 'herbal-wellness', 'Psyllium Husk / Isabgol', 'Local name: Isabgol. Digestive Fibre. Form: Whole husk. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 170, null, 25, 5, true, 'Digestive Fibre', 'assets/images/placeholders/herbal-wellness.svg', false, false, false, true, true),
  ('go-0234', 'herbal-wellness', 'Wheatgrass Powder', 'Local name: Godhumai pul thool. Functional Powders. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 160, null, 25, 5, true, 'Functional Powders', 'assets/images/placeholders/herbal-wellness.svg', false, false, false, true, true),
  ('go-0235', 'herbal-wellness', 'Tulsi Arka', 'Local name: Thulasi arka. Herbal Extracts. Form: Liquid extract. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 150, 185, 25, 5, true, 'Herbal Extracts', 'assets/images/placeholders/herbal-wellness.svg', false, false, false, true, true),
  ('go-0236', 'herbal-wellness', 'Goutheertha Arka', 'Local name: Gou theertha arka. Herbal Extracts. Form: Liquid extract. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 230, null, 25, 5, true, 'Herbal Extracts', 'assets/images/placeholders/herbal-wellness.svg', false, false, false, true, true),
  ('go-0237', 'personal-home-care', 'Neem & Tulsi Soap', 'Local name: Neem & Tulsi Soap. Bath Soaps. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 185, null, 25, 5, true, 'Bath Soaps', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0238', 'personal-home-care', 'Panchagavya Soap', 'Local name: Panchagavya Soap. Bath Soaps. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 175, null, 25, 5, true, 'Bath Soaps', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0239', 'personal-home-care', 'Neem & Aloe Vera Soap', 'Local name: Neem & Aloe Vera Soap. Bath Soaps. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 165, null, 25, 5, true, 'Bath Soaps', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0240', 'personal-home-care', 'Jasmine Soap', 'Local name: Jasmine Soap. Bath Soaps. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 155, null, 25, 5, true, 'Bath Soaps', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0241', 'personal-home-care', 'Cow Milk & Sandalwood Soap', 'Local name: Cow Milk & Sandalwood Soap. Bath Soaps. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 145, null, 25, 5, true, 'Bath Soaps', 'assets/images/placeholders/personal-home-care.svg', false, false, true, false, true),
  ('go-0242', 'personal-home-care', 'Vetiver Soap', 'Local name: Vetiver Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 135, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0243', 'personal-home-care', 'Eucalyptus Soap', 'Local name: Eucalyptus Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 125, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0244', 'personal-home-care', 'Citronella Soap', 'Local name: Citronella Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 115, 135, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0245', 'personal-home-care', 'Neem Soap', 'Local name: Neem Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 195, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0246', 'personal-home-care', 'Tulsi Soap', 'Local name: Tulsi Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 185, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0247', 'personal-home-care', 'Moringa Soap', 'Local name: Moringa Soap. Bath Soaps. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 175, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0248', 'personal-home-care', 'Neem Body Wash', 'Local name: Neem Body Wash. Body Wash. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 165, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0249', 'personal-home-care', 'Herbal Body Wash', 'Local name: Herbal Body Wash. Body Wash. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 155, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0250', 'personal-home-care', 'Handwash', 'Local name: Handwash. Hand Wash. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 145, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0251', 'personal-home-care', 'Handmade Dishwash Soap', 'Local name: Handmade Dishwash Soap. Dishwashing. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 135, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0252', 'personal-home-care', 'Dishwash Powder', 'Local name: Dishwash Powder. Dishwashing. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 125, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0253', 'personal-home-care', 'Handmade Laundry Soap', 'Local name: Handmade Laundry Soap. Laundry. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 115, 135, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0254', 'personal-home-care', 'Metal Cleaner & Polish', 'Local name: Metal Cleaner & Polish. Home Cleaning. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 195, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0255', 'personal-home-care', 'Herbal Floor Cleaner', 'Local name: Herbal Floor Cleaner. Home Cleaning. Brand: Gou Ganga. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 185, null, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/personal-home-care.svg', false, false, true, false, true),
  ('go-0256', 'personal-home-care', 'Rain Revitalising Hair Oil', 'Local name: Rain Revitalising Hair Oil. Hair Care. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 175, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0257', 'personal-home-care', 'Earth Strengthening Hair Oil', 'Local name: Earth Strengthening Hair Oil. Hair Care. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 165, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0258', 'personal-home-care', 'Herbal Hair Oil', 'Local name: Herbal Hair Oil. Hair Care. Brand: Wild Ideas. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 155, null, 25, 5, true, 'Wild Ideas', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0259', 'personal-home-care', 'Kasthuri Manjal', 'Local name: Kasthuri Manjal. Skin Care. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 145, null, 25, 5, true, 'Skin Care', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0260', 'personal-home-care', 'Indigo Leaf Hair Colour Powder', 'Local name: Indigo Leaf Hair Colour Powder. Hair Colour. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 135, null, 25, 5, true, 'Hair Colour', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0261', 'personal-home-care', 'Hibiscus Leaf Powder', 'Local name: Hibiscus Leaf Powder. Hair Care. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 125, null, 25, 5, true, 'Hair Care', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0262', 'personal-home-care', 'Herbal Hair Colour', 'Local name: Herbal Hair Colour. Hair Colour. Brand: Indus Valley. Form: Soap / liquid / powder / oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 115, 135, 25, 5, true, 'Indus Valley', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0263', 'personal-home-care', 'Soapnut', 'Local name: Poonthikottai. Herbal Hair Wash. Form: Whole dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g bar', 145, null, 25, 5, true, 'Herbal Hair Wash', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0264', 'personal-home-care', 'Shikakai – Whole', 'Local name: Shikakai. Herbal Hair Wash. Form: Whole pods. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 185, null, 25, 5, true, 'Herbal Hair Wash', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0265', 'personal-home-care', 'Shikakai Powder – 500 g', 'Local name: Shikakai podi. Herbal Hair Wash. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 175, null, 25, 5, true, 'Herbal Hair Wash', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0266', 'personal-home-care', 'Soapnut – 100 g', 'Local name: Poonthikottai. Herbal Hair Wash. Form: Whole dried fruit. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g bar', 115, null, 25, 5, true, 'Herbal Hair Wash', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0267', 'personal-home-care', 'Lavender Essential Oil', 'Local name: Lavender oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 155, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0268', 'personal-home-care', 'Tulsi / Basil Essential Oil', 'Local name: Thulasi tailam. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 145, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0269', 'personal-home-care', 'Rosemary Essential Oil', 'Local name: Rosemary oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 135, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, true, false, true),
  ('go-0270', 'personal-home-care', 'Tea Tree Essential Oil', 'Local name: Tea tree oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 125, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0271', 'personal-home-care', 'Clove Bud Essential Oil', 'Local name: Kirambu oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 115, 135, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0272', 'personal-home-care', 'Spearmint / Peppermint Essential Oil', 'Local name: Pudhina oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 195, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0273', 'personal-home-care', 'Lemongrass Essential Oil', 'Local name: Elumichai pull oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 185, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0274', 'personal-home-care', 'Eucalyptus Essential Oil', 'Local name: Yucalyptus oil. Essential Oils. Brand: Ancient Living. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 175, null, 25, 5, true, 'Ancient Living', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0275', 'personal-home-care', 'Organic Eucalyptus Oil', 'Local name: Yucalyptus ennai. Essential Oils. Brand: Korakundah. Form: Essential oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 165, null, 25, 5, true, 'Korakundah', 'assets/images/placeholders/personal-home-care.svg', false, false, false, false, true),
  ('go-0276', 'pooja-ritual-products', 'Premium Dhoop Cones', 'Local name: Premium Dhoop Cones. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 130, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0277', 'pooja-ritual-products', 'Kungiliyam Resin', 'Local name: Kungiliyam Resin. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 120, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0278', 'pooja-ritual-products', 'Cow Ghee Diya Lamp', 'Local name: Cow Ghee Diya Lamp. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 110, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0279', 'pooja-ritual-products', 'Dhoop Cups', 'Local name: Dhoop Cups. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 100, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0280', 'pooja-ritual-products', 'Cow Dung Incense – Champa', 'Local name: Cow Dung Incense – Champa. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 90, 110, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0281', 'pooja-ritual-products', 'Havan Sambrani Cups', 'Local name: Havan Sambrani Cups. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 170, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0282', 'pooja-ritual-products', 'Dasangam Dhoop Powder', 'Local name: Dasangam Dhoop Powder. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 160, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0283', 'pooja-ritual-products', 'Thalambu Kumkum', 'Local name: Thalambu Kumkum. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 150, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, true, false, true),
  ('go-0284', 'pooja-ritual-products', 'Gomaya Khanda', 'Local name: Gomaya Khanda. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 140, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0285', 'pooja-ritual-products', 'Cow Dung Mosquito Coil', 'Local name: Cow Dung Mosquito Coil. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 130, null, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0286', 'pooja-ritual-products', 'Cow Dung Incense – Rose', 'Local name: Cow Dung Incense – Rose. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 120, null, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0287', 'pooja-ritual-products', 'Premium Oud Dhoop Cones', 'Local name: Premium Oud Dhoop Cones. Incense, Dhoop & Pooja Items. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 110, null, 25, 5, true, 'Incense, Dhoop & Pooja Items', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0288', 'pooja-ritual-products', 'Cow Dung Incense – Sandalwood', 'Local name: Cow Dung Incense – Sandalwood. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 100, null, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0289', 'pooja-ritual-products', 'Cow Dung Incense – Jasmine', 'Local name: Cow Dung Incense – Jasmine. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 90, 110, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0290', 'pooja-ritual-products', 'Cow Dung Incense – Kewra', 'Local name: Cow Dung Incense – Kewra. Incense, Dhoop & Pooja Items. Brand: Gou Ganga. Form: Incense / ritual item. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 pack', 170, null, 25, 5, true, 'Gou Ganga', 'assets/images/placeholders/pooja-ritual-products.svg', false, false, false, false, true),
  ('go-0291', 'flowers-natural-botanicals', 'Avarampoo Flowers', 'Local name: Avarampoo. Flowers. Form: Fresh / dried; confirm. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Flowers', 'assets/images/placeholders/flowers-natural-botanicals.svg', false, false, false, false, true),
  ('go-0292', 'flowers-natural-botanicals', 'Rose Flowers', 'Local name: Roja. Flowers. Form: Fresh / dried; confirm. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Flowers', 'assets/images/placeholders/flowers-natural-botanicals.svg', false, false, false, false, true),
  ('go-0293', 'flowers-natural-botanicals', 'Hibiscus Flowers', 'Local name: Semparuthi poo. Flowers. Form: Fresh / dried; confirm. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 115, null, 25, 5, true, 'Flowers', 'assets/images/placeholders/flowers-natural-botanicals.svg', false, false, false, false, true),
  ('go-0294', 'flowers-natural-botanicals', 'Butterfly Pea Flowers', 'Local name: Sangu poo. Flowers. Form: Fresh / dried; confirm. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Flowers', 'assets/images/placeholders/flowers-natural-botanicals.svg', false, false, false, false, true),
  ('go-0295', 'masala-spice-blends', 'Fish Curry Masala', 'Local name: Meen kulambu masala. Curry & Biryani Masalas. Brand: Manvasanai. Form: Masala powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 110, null, 25, 5, true, 'Manvasanai', 'assets/images/placeholders/masala-spice-blends.svg', false, false, false, false, true),
  ('go-0296', 'masala-spice-blends', 'Chicken Curry Masala', 'Local name: Kozhi kulambu masala. Curry & Biryani Masalas. Brand: Manvasanai. Form: Masala powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 100, null, 25, 5, true, 'Manvasanai', 'assets/images/placeholders/masala-spice-blends.svg', false, false, false, false, true),
  ('go-0297', 'masala-spice-blends', 'Mutton Masala', 'Local name: Aatu kari masala. Curry & Biryani Masalas. Brand: Manvasanai. Form: Masala powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 90, null, 25, 5, true, 'Manvasanai', 'assets/images/placeholders/masala-spice-blends.svg', false, false, true, false, true),
  ('go-0298', 'masala-spice-blends', 'Biryani Masala', 'Local name: Biriyani masala. Curry & Biryani Masalas. Brand: Manvasanai. Form: Masala powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 80, 100, 25, 5, true, 'Manvasanai', 'assets/images/placeholders/masala-spice-blends.svg', false, false, false, false, true),
  ('go-0299', 'masala-spice-blends', 'Paneer Masala', 'Local name: Paneer masala. Curry & Biryani Masalas. Brand: Manvasanai. Form: Masala powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '100 g', 160, null, 25, 5, true, 'Manvasanai', 'assets/images/placeholders/masala-spice-blends.svg', false, false, false, false, true),
  ('go-0300', 'chilled-fresh-products', 'Karuppu Kavuni Dosa Batter', 'Local name: Karuppu kavuni dosai maavu. Milk, Dairy, Eggs & Batter. Form: Fresh batter. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 135, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0301', 'chilled-fresh-products', 'A2 Milk – 500 ml', 'Local name: A2 paal. Milk, Dairy, Eggs & Batter. Form: Fresh milk. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 125, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0302', 'chilled-fresh-products', 'Country Eggs', 'Local name: Naatu kozhi muttai. Milk, Dairy, Eggs & Batter. Form: Eggs. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 115, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0303', 'chilled-fresh-products', 'A2 Curd – 250 ml', 'Local name: A2 thayir 250 ml. Milk, Dairy, Eggs & Batter. Form: Fresh curd. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0304', 'chilled-fresh-products', 'A2 Curd – 500 ml', 'Local name: A2 thayir 500 ml. Milk, Dairy, Eggs & Batter. Form: Fresh curd. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0305', 'chilled-fresh-products', 'A2 Ghee', 'Local name: A2 nei. Milk, Dairy, Eggs & Batter. Form: Ghee. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 85, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0306', 'chilled-fresh-products', 'A2 Butter', 'Local name: A2 vennai. Milk, Dairy, Eggs & Batter. Form: Butter. Availability: Refrigerated; confirm stock and expiry. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 ml', 75, null, 25, 5, true, 'Milk, Dairy, Eggs & Batter', 'assets/images/placeholders/chilled-fresh-products.svg', false, false, false, false, true),
  ('go-0307', 'probiotic-foods-drinks', 'A2 Curd', 'Local name: A2 thayir. Fermented Foods & Drinks. Form: Fermented product. Availability: Chilled / confirm storage. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 90, 110, 25, 5, true, 'Fermented Foods & Drinks', 'assets/images/placeholders/probiotic-foods-drinks.svg', false, false, false, false, true),
  ('go-0308', 'probiotic-foods-drinks', 'Kefir Grains', 'Local name: Kefir grains. Fermented Foods & Drinks. Form: Fermented product. Availability: Chilled / confirm storage. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 170, null, 25, 5, true, 'Fermented Foods & Drinks', 'assets/images/placeholders/probiotic-foods-drinks.svg', false, false, false, false, true),
  ('go-0309', 'probiotic-foods-drinks', 'Kombucha', 'Local name: Kombucha. Fermented Foods & Drinks. Form: Fermented product. Availability: Chilled / confirm storage. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 160, null, 25, 5, true, 'Fermented Foods & Drinks', 'assets/images/placeholders/probiotic-foods-drinks.svg', false, false, false, false, true),
  ('go-0310', 'probiotic-foods-drinks', 'Orange Kombucha', 'Local name: Orange kombucha. Fermented Foods & Drinks. Form: Fermented product. Availability: Chilled / confirm storage. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 150, null, 25, 5, true, 'Fermented Foods & Drinks', 'assets/images/placeholders/probiotic-foods-drinks.svg', false, false, false, false, true),
  ('go-0311', 'probiotic-foods-drinks', 'Grape Kombucha', 'Local name: Thiratchai kombucha. Fermented Foods & Drinks. Form: Fermented product. Availability: Chilled / confirm storage. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 140, null, 25, 5, true, 'Fermented Foods & Drinks', 'assets/images/placeholders/probiotic-foods-drinks.svg', false, false, true, false, true),
  ('go-0312', 'branded-pantry-products', 'Mango Powder', 'Local name: Maangai podi. Prakruthivanam Products. Brand: Prakruthivanam. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 175, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0313', 'branded-pantry-products', 'Dry Dates Powder', 'Local name: Pericham pazham podi. Prakruthivanam Products. Brand: Prakruthivanam. Form: Powder. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 165, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0314', 'branded-pantry-products', 'Black Gram – Dehusked', 'Local name: Thol neekiya ulundhu. Prakruthivanam Products. Brand: Prakruthivanam. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 155, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0315', 'branded-pantry-products', 'Black Gram – Stone Crushed', 'Local name: Aattukkal karuppu ulundhu. Prakruthivanam Products. Brand: Prakruthivanam. Form: Stone-ground pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 145, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0316', 'branded-pantry-products', 'Red Gram', 'Local name: Thuvaram payaru. Prakruthivanam Products. Brand: Prakruthivanam. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 135, 155, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0317', 'branded-pantry-products', 'Fine Rice', 'Local name: Melliya arisi. Prakruthivanam Products. Brand: Prakruthivanam. Form: Rice. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 215, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0318', 'branded-pantry-products', 'Tamarind', 'Local name: Puli. Prakruthivanam Products. Brand: Prakruthivanam. Form: Souring ingredient. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 205, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0319', 'branded-pantry-products', 'Groundnuts', 'Local name: Verkadalai. Prakruthivanam Products. Brand: Prakruthivanam. Form: Whole pulse. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 195, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0320', 'branded-pantry-products', 'Dry Coconut', 'Local name: Kopparai. Prakruthivanam Products. Brand: Prakruthivanam. Form: Dried. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 185, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0321', 'branded-pantry-products', 'Honey', 'Local name: Then. Prakruthivanam Products. Brand: Prakruthivanam. Form: Liquid. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 175, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0322', 'branded-pantry-products', 'Khandsari Sugar', 'Local name: Khandsari sakkarai. Prakruthivanam Products. Brand: Prakruthivanam. Form: Granules. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 165, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0323', 'branded-pantry-products', 'Groundnut Oil', 'Local name: Kadalai ennai. Prakruthivanam Products. Brand: Prakruthivanam. Form: Oil. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 ml', 155, null, 25, 5, true, 'Prakruthivanam', 'assets/images/placeholders/branded-pantry-products.svg', false, false, false, false, true),
  ('go-0324', 'other-pantry-specialty', 'Barley', 'Local name: Barley. Specialty / Verify Identity. Form: Whole grain. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 130, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0325', 'other-pantry-specialty', 'Badam Pisin', 'Local name: Badam pisin. Specialty / Verify Identity. Form: Edible gum. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 120, 140, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, true, false, true),
  ('go-0326', 'other-pantry-specialty', 'Inji Marappan – verify', 'Local name: Inji marappan. Specialty / Verify Identity. Form: Unclear traditional product. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 200, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0327', 'other-pantry-specialty', 'Aal Pakoda – verify', 'Local name: Aal pakoda. Specialty / Verify Identity. Form: Snack; verify identity. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 190, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0328', 'other-pantry-specialty', 'Kamarcut', 'Local name: Kamarcut. Specialty / Verify Identity. Form: Traditional sweet. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 180, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0329', 'other-pantry-specialty', 'Gou Lime – verify', 'Local name: Gou lime. Specialty / Verify Identity. Form: Unclear lime product. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '250 g', 170, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0330', 'other-pantry-specialty', 'Tender Coconut', 'Local name: Ilaneer. Specialty / Verify Identity. Form: Fresh coconut. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 160, null, 25, 5, true, 'Specialty / Verify Identity', 'assets/images/placeholders/other-pantry-specialty.svg', false, false, false, false, true),
  ('go-0331', 'home-kitchen', 'Brass Water Jug – Small', 'Local name: Pithalai jug. Water Bottles & Vessels. Form: Brassware. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 unit', 195, null, 25, 5, true, 'Water Bottles & Vessels', 'assets/images/placeholders/home-kitchen.svg', false, false, false, false, true),
  ('go-0332', 'home-kitchen', 'Earthen Water Bottle – Standard', 'Local name: Man paanai bottle. Water Bottles & Vessels. Form: Earthenware. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 unit', 185, null, 25, 5, true, 'Water Bottles & Vessels', 'assets/images/placeholders/home-kitchen.svg', false, false, false, false, true),
  ('go-0333', 'home-kitchen', 'Earthen Water Bottle – Large', 'Local name: Periya man paanai bottle. Water Bottles & Vessels. Form: Earthenware. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 unit', 175, null, 25, 5, true, 'Water Bottles & Vessels', 'assets/images/placeholders/home-kitchen.svg', false, false, false, false, true),
  ('go-0334', 'home-kitchen', 'Brass Water Bottle', 'Local name: Pithalai water bottle. Water Bottles & Vessels. Form: Brassware. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 unit', 165, 200, 25, 5, true, 'Water Bottles & Vessels', 'assets/images/placeholders/home-kitchen.svg', false, false, false, false, true),
  ('go-0335', 'home-kitchen', 'Brass Water Jug – Large', 'Local name: Periya pithalai jug. Water Bottles & Vessels. Form: Brassware. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 unit', 245, null, 25, 5, true, 'Water Bottles & Vessels', 'assets/images/placeholders/home-kitchen.svg', false, false, false, false, true),
  ('go-0336', 'manure-gardening', 'Cow Dung Manure', 'Local name: Maattu saanam. Organic Manure. Form: Manure. Availability: Regular / confirm stock. Provisional catalog placeholder price — final pack MRP confirmed at store.', '1 kg', 125, null, 25, 5, true, 'Organic Manure', 'assets/images/placeholders/manure-gardening.svg', false, false, false, false, true),
  ('go-0337', 'fresh-vegetables', 'Amaranth Leaves', 'Local name: Arai keerai / mulai keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0338', 'fresh-vegetables', 'Spinach', 'Local name: Pasalai keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0339', 'fresh-vegetables', 'Moringa Leaves', 'Local name: Murungai keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, true, false, true),
  ('go-0340', 'fresh-vegetables', 'Fenugreek Leaves', 'Local name: Vendhaya keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0341', 'fresh-vegetables', 'Coriander Leaves', 'Local name: Kothamalli thazhai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0342', 'fresh-vegetables', 'Mint Leaves', 'Local name: Pudhina. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0343', 'fresh-vegetables', 'Curry Leaves', 'Local name: Karuveppilai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0344', 'fresh-vegetables', 'Gongura Leaves', 'Local name: Pulicha keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0345', 'fresh-vegetables', 'Manathakkali Leaves', 'Local name: Manathakkali keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0346', 'fresh-vegetables', 'Ponnanganni Leaves', 'Local name: Ponnanganni keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0347', 'fresh-vegetables', 'Agathi Leaves', 'Local name: Agathi keerai. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0348', 'fresh-vegetables', 'Lettuce', 'Local name: Lettuce. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0349', 'fresh-vegetables', 'Spring Onion Greens', 'Local name: Vengaya thaal. Leafy Greens. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Leafy Greens', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0350', 'fresh-vegetables', 'Potato', 'Local name: Urulaikizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0351', 'fresh-vegetables', 'Sweet Potato', 'Local name: Sakkaraivalli kizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0352', 'fresh-vegetables', 'Tapioca', 'Local name: Maravalli kizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0353', 'fresh-vegetables', 'Carrot', 'Local name: Carrot. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, true, false, true),
  ('go-0354', 'fresh-vegetables', 'Beetroot', 'Local name: Beetroot. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0355', 'fresh-vegetables', 'White Radish', 'Local name: Mullangi. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0356', 'fresh-vegetables', 'Turnip', 'Local name: Turnip. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0357', 'fresh-vegetables', 'Yam', 'Local name: Senaikizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0358', 'fresh-vegetables', 'Elephant Foot Yam', 'Local name: Karunai kizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0359', 'fresh-vegetables', 'Colocasia / Taro', 'Local name: Seppankizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0360', 'fresh-vegetables', 'Onion', 'Local name: Vengayam. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0361', 'fresh-vegetables', 'Shallots / Small Onion', 'Local name: Chinna vengayam. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0362', 'fresh-vegetables', 'Garlic', 'Local name: Poondu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0363', 'fresh-vegetables', 'Ginger', 'Local name: Inji. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0364', 'fresh-vegetables', 'Turmeric Root', 'Local name: Manjal kizhangu. Roots & Tubers. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Roots & Tubers', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0365', 'fresh-vegetables', 'Tomato', 'Local name: Thakkali. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0366', 'fresh-vegetables', 'Purple Brinjal', 'Local name: Kathirikai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0367', 'fresh-vegetables', 'Green Brinjal', 'Local name: Pachai kathirikai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, true, false, true),
  ('go-0368', 'fresh-vegetables', 'Okra / Ladies'' Finger', 'Local name: Vendakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0369', 'fresh-vegetables', 'Bitter Gourd', 'Local name: Pavakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0370', 'fresh-vegetables', 'Ridge Gourd', 'Local name: Peerkangai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0371', 'fresh-vegetables', 'Snake Gourd', 'Local name: Pudalangai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0372', 'fresh-vegetables', 'Bottle Gourd', 'Local name: Suraikkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0373', 'fresh-vegetables', 'Ash Gourd', 'Local name: Poosanikai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0374', 'fresh-vegetables', 'Pumpkin', 'Local name: Parangikkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0375', 'fresh-vegetables', 'Chow Chow / Chayote', 'Local name: Seemai kathirikai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0376', 'fresh-vegetables', 'Cucumber', 'Local name: Vellarikkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0377', 'fresh-vegetables', 'Country Cucumber', 'Local name: Naatu vellari. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0378', 'fresh-vegetables', 'Drumstick', 'Local name: Murungakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0379', 'fresh-vegetables', 'Raw Banana', 'Local name: Vazhakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0380', 'fresh-vegetables', 'Plantain Flower', 'Local name: Vazhaipoo. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0381', 'fresh-vegetables', 'Plantain Stem', 'Local name: Vazhaithandu. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, true, false, true),
  ('go-0382', 'fresh-vegetables', 'Green Capsicum', 'Local name: Kudaimilagai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0383', 'fresh-vegetables', 'Red Capsicum', 'Local name: Sivappu kudaimilagai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0384', 'fresh-vegetables', 'Yellow Capsicum', 'Local name: Manjal kudaimilagai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0385', 'fresh-vegetables', 'Green Chilli', 'Local name: Pachai milagai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0386', 'fresh-vegetables', 'Cluster Beans', 'Local name: Kothavarangai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0387', 'fresh-vegetables', 'Broad Beans', 'Local name: Avarakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0388', 'fresh-vegetables', 'French Beans', 'Local name: Beans. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0389', 'fresh-vegetables', 'Cowpea Pods', 'Local name: Karamani kai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0390', 'fresh-vegetables', 'Fresh Green Peas', 'Local name: Pachai pattani. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0391', 'fresh-vegetables', 'Sweet Corn', 'Local name: Makkacholam. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0392', 'fresh-vegetables', 'Ivy Gourd', 'Local name: Kovakkai. Fruit Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 75, null, 25, 5, true, 'Fruit Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0393', 'fresh-vegetables', 'Cabbage', 'Local name: Muttaikose. Cruciferous Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 65, null, 25, 5, true, 'Cruciferous Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0394', 'fresh-vegetables', 'Cauliflower', 'Local name: Cauliflower. Cruciferous Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 55, null, 25, 5, true, 'Cruciferous Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0395', 'fresh-vegetables', 'Broccoli', 'Local name: Broccoli. Cruciferous Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 45, null, 25, 5, true, 'Cruciferous Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, true, false, true),
  ('go-0396', 'fresh-vegetables', 'Knol Khol', 'Local name: Nookal. Cruciferous Vegetables. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, null, 25, 5, true, 'Cruciferous Vegetables', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0397', 'fresh-vegetables', 'Mushroom', 'Local name: Kaalan. Other Fresh Produce. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 35, 55, 25, 5, true, 'Other Fresh Produce', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0398', 'fresh-vegetables', 'Lemon', 'Local name: Elumichai. Other Fresh Produce. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 105, null, 25, 5, true, 'Other Fresh Produce', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0399', 'fresh-vegetables', 'Raw Mango', 'Local name: Maangai. Other Fresh Produce. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 95, null, 25, 5, true, 'Other Fresh Produce', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true),
  ('go-0400', 'fresh-vegetables', 'Tender Coconut', 'Local name: Ilaneer. Other Fresh Produce. Form: Fresh produce. Common vegetable item for catalogue completeness. Availability: Tuesday & Friday only – source says vegetables available on these days. Provisional catalog placeholder price — final pack MRP confirmed at store.', '500 g', 85, null, 25, 5, true, 'Other Fresh Produce', 'assets/images/placeholders/fresh-vegetables.svg', false, false, false, false, true)
on conflict (id) do update set
  category_id = excluded.category_id,
  name = excluded.name,
  description = excluded.description,
  unit = excluded.unit,
  price_inr = excluded.price_inr,
  original_price_inr = excluded.original_price_inr,
  stock_qty = excluded.stock_qty,
  in_stock = excluded.in_stock,
  tag = excluded.tag,
  image_url = excluded.image_url,
  is_featured = excluded.is_featured,
  is_bestseller = excluded.is_bestseller,
  is_new = excluded.is_new,
  is_traditional = excluded.is_traditional,
  is_active = excluded.is_active;
-- ============================================================================
-- Backfill profiles for any Auth users created before running this migration
-- ============================================================================
insert into public.profiles (id, full_name, email, phone, role)
select
  u.id,
  coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', ''),
  u.email,
  coalesce(u.phone, u.raw_user_meta_data ->> 'phone', ''),
  'customer'
from auth.users u
on conflict (id) do nothing;

-- ============================================================================
-- Explicit RPC permissions & final verification summary
-- ============================================================================
revoke execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text) from anon, public;
grant execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text) to authenticated, service_role;

revoke execute on function public.cancel_order_and_restore_stock(text) from anon, public;
grant execute on function public.cancel_order_and_restore_stock(text) to authenticated, service_role;

revoke execute on function public.admin_adjust_stock(text, integer, text) from anon, public;
grant execute on function public.admin_adjust_stock(text, integer, text) to authenticated, service_role;

-- Prakruthivanam parent + 10 granular subcategories (matches migrations 0005–0007)
insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values
  ('prakruthivanam', 'Prakruthivanam', 'Curated Prakruthivanam millets, sprouted malt, pickles, pulses, rice, natural powders, oils, honey, sweeteners, nuts, and tamarind.', 'assets/images/placeholders/branded-pantry-products.svg', '#089048', 34, true, null),
  ('prakruthivanam-millets', 'Millets', 'Traditional Prakruthivanam kodo millets and korra grains.', 'assets/images/placeholders/millets.svg', '#36A968', 1, true, 'prakruthivanam'),
  ('prakruthivanam-sprouted-malt', 'Sprouted Malt', 'Nutrient-rich sprouted ragi malt mix.', 'assets/images/placeholders/rava-flour.svg', '#089048', 2, true, 'prakruthivanam'),
  ('prakruthivanam-pickles', 'Pickles', 'Traditional Prakruthivanam mango, amla, gongura, chilli, ginger, lemon, and tamarind pickles.', 'assets/images/placeholders/pickles-condiments.svg', '#E88A3C', 3, true, 'prakruthivanam'),
  ('prakruthivanam-pulses-grams', 'Pulses & Grams', 'Dehusked and stone-crushed Prakruthivanam black gram and red gram.', 'assets/images/placeholders/pulses-legumes.svg', '#0B63B2', 4, true, 'prakruthivanam'),
  ('prakruthivanam-rice', 'Rice', 'Prakruthivanam traditional fine rice.', 'assets/images/placeholders/rice.svg', '#089048', 5, true, 'prakruthivanam'),
  ('prakruthivanam-natural-powders', 'Natural Powders', 'Sun-dried Prakruthivanam mango powder and dry dates powder.', 'assets/images/placeholders/spices-seasonings.svg', '#D95D24', 6, true, 'prakruthivanam'),
  ('prakruthivanam-oils', 'Cold-Pressed Oils', 'Pure Prakruthivanam cold-pressed groundnut oil.', 'assets/images/placeholders/oils.svg', '#E88A3C', 7, true, 'prakruthivanam'),
  ('prakruthivanam-honey-sweeteners', 'Honey & Sweeteners', 'Prakruthivanam raw forest honey and unrefined khandsari sugar.', 'assets/images/placeholders/sweeteners.svg', '#D95D24', 8, true, 'prakruthivanam'),
  ('prakruthivanam-nuts-coconut', 'Nuts & Dry Coconut', 'Prakruthivanam farm groundnuts and whole dry coconut.', 'assets/images/placeholders/nuts-dry-fruits.svg', '#36A968', 9, true, 'prakruthivanam'),
  ('prakruthivanam-tamarind', 'Tamarind', 'Sun-cured Prakruthivanam whole tamarind.', 'assets/images/placeholders/cooking-essentials.svg', '#075C35', 10, true, 'prakruthivanam'),
  ('a2-products', 'A2 Products', 'Farm-fresh indigenous A2 cow milk, cultured curd, bilona ghee, and pure A2 butter.', 'assets/images/placeholders/chilled-fresh-products.svg', '#E88A3C', 35, true, null)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

update public.products set category_id = 'prakruthivanam-millets' where id in ('go-0035', 'go-0036');
update public.products set category_id = 'prakruthivanam-sprouted-malt' where id in ('go-0037');
update public.products set category_id = 'prakruthivanam-pickles' where id in ('go-0170', 'go-0171', 'go-0172', 'go-0173', 'go-0174', 'go-0175', 'go-0176');
update public.products set category_id = 'prakruthivanam-pulses-grams' where id in ('go-0314', 'go-0315', 'go-0316');
update public.products set category_id = 'prakruthivanam-rice' where id in ('go-0317');
update public.products set category_id = 'prakruthivanam-natural-powders' where id in ('go-0312', 'go-0313');
update public.products set category_id = 'prakruthivanam-oils' where id in ('go-0323');
update public.products set category_id = 'prakruthivanam-honey-sweeteners' where id in ('go-0321', 'go-0322');
update public.products set category_id = 'prakruthivanam-nuts-coconut' where id in ('go-0319', 'go-0320');
update public.products set category_id = 'prakruthivanam-tamarind' where id in ('go-0318');
update public.products set category_id = 'a2-products' where id in ('go-0301', 'go-0303', 'go-0304', 'go-0305', 'go-0306', 'go-0307');

delete from public.categories
where id in ('prakruthivanam-millets-malt', 'prakruthivanam-powders', 'prakruthivanam-oils-sweeteners', 'prakruthivanam-pantry-staples');

-- Refresh PostgREST schema cache so /rest/v1/* sees all new tables & RPCs immediately
notify pgrst, 'reload schema';

select
  (select count(*) from public.categories) as categories_seeded,
  (select count(*) from public.products) as products_seeded,
  (select count(*) from storage.buckets where id in ('product-images', 'site-assets')) as storage_buckets_ready;
