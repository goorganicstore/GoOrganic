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
