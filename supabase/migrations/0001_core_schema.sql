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

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Automatically provision a customer profile when a user signs up via Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, phone, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    new.email,
    coalesce(new.phone, new.raw_user_meta_data ->> 'phone', ''),
    'customer'
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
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

create trigger trg_addresses_updated_at
  before update on public.addresses
  for each row execute function public.set_updated_at();

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  order_updates boolean not null default true,
  offers boolean not null default true,
  newsletter boolean not null default false,
  updated_at timestamptz not null default now()
);

create trigger trg_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. CATEGORIES, PRODUCTS & INVENTORY
-- ============================================================================

create table if not exists public.categories (
  id text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  name text not null check (char_length(trim(name)) >= 1 and char_length(name) <= 80),
  description text not null default '' check (char_length(description) <= 300),
  image_url text not null default '',
  accent_color text not null default '#6c8c53',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_categories_updated_at
  before update on public.categories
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

create trigger trg_products_updated_at
  before update on public.products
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

create trigger trg_cart_items_updated_at
  before update on public.cart_items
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

create trigger trg_orders_updated_at
  before update on public.orders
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

create trigger trg_payments_updated_at
  before update on public.payments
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

create trigger trg_deliveries_updated_at
  before update on public.deliveries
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

create trigger trg_site_config_updated_at
  before update on public.site_config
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

create trigger trg_support_tickets_updated_at
  before update on public.support_tickets
  for each row execute function public.set_updated_at();

create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_newsletter_subscribers_updated_at
  before update on public.newsletter_subscribers
  for each row execute function public.set_updated_at();
