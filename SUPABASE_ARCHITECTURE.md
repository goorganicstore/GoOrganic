# GoOrganic — Supabase Backend & Database Architecture

This document defines the production **Supabase (PostgreSQL + Auth + Row-Level Security + Storage + RPC)** architecture for GoOrganic. It replaces browser-only `localStorage` persistence and ephemeral `server/site-config.json` files with an ACID-compliant database and strict server-side pricing/stock invariants.

---

## 1. System Topology & Trust Boundaries

```mermaid
flowchart LR
  Browser["Browser (index.html / home.html / admin.html)"]
  SupaAuth["Supabase Auth (JWT)"]
  SupaDB["Supabase Postgres + RLS + RPC"]
  SupaStorage["Supabase Storage (product-images, site-assets)"]
  NodeAPI["Node API (/api/* on Vercel / Render)"]
  Razorpay["Razorpay Gateway & Webhooks"]
  Porter["Porter Logistics API"]

  Browser -->|Publishable Key + User JWT| SupaAuth
  Browser -->|Read catalogue / Manage own cart, wishlist, addresses| SupaDB
  Browser -->|Public read / Admin upload| SupaStorage
  Browser -->|Checkout, Porter Quote/Dispatch| NodeAPI
  NodeAPI -->|Secret Key| SupaDB
  NodeAPI -->|Server Secrets| Razorpay
  NodeAPI -->|Server API Key| Porter
  Razorpay -->|HMAC-SHA256 Webhook| NodeAPI
```

### Key Trust Boundaries
1. **Browser (`SUPABASE_PUBLISHABLE_KEY` + user JWT)**
   - Reads active `categories`, `products`, and `site_config`.
   - Manages own `profiles`, `addresses`, `notification_preferences`, `cart_items`, `wishlist_items`, and `support_tickets` under **RLS**.
   - Can never alter `profiles.role`, product prices, or payment status.
2. **Database RPCs (`SECURITY DEFINER`)**
   - `public.create_order_atomic(...)`: Locks product rows (`FOR UPDATE`), verifies active status & `stock_qty`, reads authoritative `products.price_inr`, applies `delivery_fee_inr()` (free ≥ ₹500 else ₹50), writes `orders` + `order_items` + `payments` + `deliveries` + `inventory_movements`, enforces `idempotency_key`, and clears the user's cart in one transaction.
   - `public.cancel_order_and_restore_stock(...)` & `public.admin_adjust_stock(...)`: Maintain inventory consistency and audit logs.
3. **Node API (`SUPABASE_SECRET_KEY` — server-only)**
   - [`api/checkout/create-order.js`](api/checkout/create-order.js): Validates request shape via `server/validate.js`, calls `create_order_atomic`, creates the Razorpay order using `amount_paise` from Postgres, and stores `gateway_order_id` in `public.payments`.
   - [`api/checkout/verify-webhook.js`](api/checkout/verify-webhook.js): Verifies `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET`, deduplicates via `payments.webhook_event_id`, marks `payments.status = 'captured'` and `orders.payment_status = 'paid'`.
   - [`api/porter/get-quote.js`](api/porter/get-quote.js) & [`api/porter/create-order.js`](api/porter/create-order.js): Calls Porter with `PORTER_API_KEY` and persists quote/tracking updates into `public.deliveries`.
   - [`api/site-config.js`](api/site-config.js): Reads/writes `public.site_config` (`key = 'default'`) instead of ephemeral disk JSON.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
  auth_users ||--|| profiles : "provisioned by trigger"
  profiles ||--o{ addresses : "has"
  profiles ||--o| notification_preferences : "has"
  profiles ||--o{ cart_items : "holds"
  profiles ||--o{ wishlist_items : "saves"
  profiles ||--o{ orders : "places"
  profiles ||--o{ support_tickets : "submits"

  categories ||--o{ products : "contains"
  products ||--o{ cart_items : "referenced in"
  products ||--o{ wishlist_items : "referenced in"
  products ||--o{ order_items : "snapshot in"
  products ||--o{ inventory_movements : "audited in"

  orders ||--|{ order_items : "contains"
  orders ||--o{ payments : "paid via"
  orders ||--|| deliveries : "fulfilled via"
  orders ||--o{ support_tickets : "about"
```

---

## 3. Schema Inventory

All migrations live in `supabase/migrations/`:
- [`0001_core_schema.sql`](supabase/migrations/0001_core_schema.sql) — Tables, constraints, indexes, and `auth.users` → `profiles` provisioning trigger.
- [`0002_rls_and_storage.sql`](supabase/migrations/0002_rls_and_storage.sql) — `public.is_admin()`, role-escalation guard trigger, RLS policies on all 15 tables, and Storage buckets (`product-images`, `site-assets`).
- [`0003_order_rpc_and_functions.sql`](supabase/migrations/0003_order_rpc_and_functions.sql) — Atomic checkout (`create_order_atomic`), cancellation/stock restoration (`cancel_order_and_restore_stock`), and stock adjustment (`admin_adjust_stock`).

### Tables Summary

| Table | Purpose | Replaces |
| --- | --- | --- |
| `profiles` | Customer & admin identities (`role`: `customer` \| `admin`) | `localStorage['goorganic-user']` |
| `addresses` | Saved delivery addresses with 6-digit Indian pincode validation | `localStorage['goo-addresses']` |
| `notification_preferences` | Per-user order, offer, and newsletter toggles | `localStorage['goo-notif-prefs']` |
| `categories` | Storefront category taxonomy & display order | Hardcoded category lists |
| `products` | Authoritative SKUs, INR pricing, flags, & `stock_qty` | `server/catalog.js` & `localStorage['goorganic-admin-products']` |
| `inventory_movements` | Immutable audit log of restocks, deductions, cancellations | Unlogged `localStorage` inventory |
| `cart_items` | Server-persisted cart (`quantity` 1–20, per-item note) | `localStorage['goorganic-cart']` |
| `wishlist_items` | Server-persisted saved products | `localStorage['goorganic-wishlist']` |
| `orders` | Immutable financial snapshot (`subtotal_inr`, `delivery_fee_inr`, `total_inr`, `amount_paise`) & `idempotency_key` | `localStorage['goorganic-orders']` |
| `order_items` | Line-item price & product snapshot at checkout time | Embedded JSON arrays |
| `payments` | Razorpay/COD state & `webhook_event_id` deduplication | None (new) |
| `deliveries` | Porter quote ID, tracking ID, fare, ETA, & drop address | Order-embedded `porter` object |
| `site_config` | Storefront theme & CMS settings (`key = 'default'`) | Ephemeral `server/site-config.json` |
| `support_tickets` | Customer help requests linked to optional `order_id` | Toast-only form |
| `newsletter_subscribers` | Email subscriptions with validation | Toast-only form |

---

## 4. Row-Level Security (RLS) Matrix

| Table | Anon (`public`) | Authenticated (`customer`) | Admin (`profiles.role = 'admin'`) |
| --- | --- | --- | --- |
| `categories`, `products` | `SELECT` where `is_active = true` | `SELECT` where `is_active = true` | Full `SELECT / INSERT / UPDATE / DELETE` |
| `site_config` | `SELECT` | `SELECT` | Full `SELECT / INSERT / UPDATE / DELETE` |
| `profiles` | — | `SELECT / UPDATE` own row (`role` locked) | `SELECT / UPDATE` all |
| `addresses`, `notification_preferences` | — | `ALL` where `user_id = auth.uid()` | `ALL` |
| `cart_items`, `wishlist_items` | — | `ALL` where `user_id = auth.uid()` | `ALL` (via service role if needed) |
| `orders`, `order_items`, `payments`, `deliveries` | — | `SELECT` own orders only (writes via `create_order_atomic` RPC) | `SELECT` all; `UPDATE` `orders` & `deliveries` |
| `inventory_movements` | — | — | `SELECT` only (writes via RPC) |
| `support_tickets` | — | `INSERT` & `SELECT` own | `SELECT / UPDATE` all |
| `newsletter_subscribers` | `INSERT` | `INSERT` | `SELECT / UPDATE` |

---

## 5. Order, Payment & Delivery Lifecycle

```mermaid
flowchart LR
  C["Cart / Items"] -->|RPC: create_order_atomic| OP["Order: Pending (payment: pending)"]
  C -->|COD| OProc["Order: Processing (payment: cod)"]
  OP -->|Razorpay webhook: payment.captured| OPaid["Order: Processing (payment: paid)"]
  OPaid -->|Admin: /api/porter/get-quote| DQ["Delivery: quoted"]
  OProc -->|Admin: /api/porter/get-quote| DQ
  DQ -->|Admin: /api/porter/create-order| DA["Order: Out for Delivery / Delivery: assigned"]
  DA -->|Porter delivered| DD["Order: Delivered / Delivery: delivered"]
  OP -->|Cancel RPC| OC["Order: Cancelled + Stock Restored"]
```

---

## 6. Setup & Migration Guide

1. **Create a Supabase project** and copy its credentials into `.env` from `.env.example`:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY` *(server-only — never expose in browser JS or `src/`)*
2. **Apply migrations** in order (`0001` → `0002` → `0003`) via the Supabase SQL Editor or Supabase CLI:
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
3. **Provision the first admin user**:
   - Sign up a user via Supabase Auth, then promote them once in the Supabase SQL Editor (`service_role` context):
     ```sql
     update public.profiles
     set role = 'admin'
     where email = 'your-admin@goorganic.in';
     ```
4. **Next backend wiring steps**:
   - Install `@supabase/supabase-js` on the Node API side (`api/`).
   - Update `api/checkout/create-order.js`, `api/checkout/verify-webhook.js`, `api/porter/*.js`, and `api/site-config.js` to read/write Supabase using `SUPABASE_SECRET_KEY`.
   - Replace `localStorage` catalogue/cart/order reads in `src/storefront/*` and `src/admin/*` with Supabase Auth + REST/RPC calls using `SUPABASE_PUBLISHABLE_KEY`.
