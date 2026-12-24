# GoOrganic — E-Commerce Storefront & Backend

Production-ready organic grocery storefront and operations suite for **GoOrganic Store — Anna Nagar, Chennai** (`https://goorganic.co.in`).

Built with zero-dependency vanilla HTML5, CSS3, ES Modules, and Node.js serverless handlers backed by **Supabase** (PostgreSQL, Auth, Storage, RLS), **Razorpay** payments, SSR SEO catalog pages, and **Vercel** deployment support.

---

## Run commands

Requires **Node.js >= 20** (run from `GoOrganic-main/`):

```powershell
# Start local development server (http://127.0.0.1:3000)
npm run dev

# Validate syntax across all JS modules, check client bundle for leaked secrets, and verify server pricing rules
npm run typecheck

# Run checks and build deployable static output into dist/
npm run build

# Serve the production build from dist/ (requires NODE_ENV=production and prior npm run build)
npm start
```

> **Windows PowerShell note:** Use `;` instead of `&&` when chaining commands in PowerShell 5.1, or run each command separately.

---

## Quick start

1. Configure your environment variables in `.env` (use `.env.example` as reference).
2. Run the database schema & seed script (`supabase/run_in_supabase.sql` or `supabase/migrations/0001`–`0004`) in your Supabase SQL Editor.
3. Start the server:
   ```powershell
   npm run dev
   ```
4. Open [http://127.0.0.1:3000](http://127.0.0.1:3000):
   - **Customer storefront & intro:** `/` or `/home`
   - **Catalog / Category / Product SSR pages:** `/shop`, `/category/:slug`, `/product/:slug`
   - **Checkout & delivery:** `/checkout`, `/delivery`
   - **Admin portal:** `/admin` (or `admin.*` subdomain)

> In local development (`NODE_ENV !== 'production'` on localhost), entering `dev` in the login/admin email field enables local developer sign-in. Production deployments on Vercel disable local dev bypass automatically.

---

## Project structure

```text
GoOrganic-main/
├── index.html                  # Landing intro + Supabase Auth (/ , /login, /signup)
├── home.html                   # Storefront SPA (sliders, collections, search, cart, history, help)
├── checkout.html               # Dedicated checkout & Razorpay payment page (/checkout)
├── delivery.html               # Order & Porter delivery tracking (/delivery)
├── admin.html                  # Admin portal: overview, orders, products, categories, inventory, dispatch, customizer
├── privacy.html                # Privacy Policy (/privacy, /privacy-policy)
├── terms.html                  # Terms & Conditions (/terms, /terms-and-conditions)
├── cookies.html                # Cookie Policy (/cookies, /cookie-policy)
├── refunds.html                # Refund & Shipping Policy (/refunds, /refund-policy, /shipping-policy)
├── robots.txt                  # Search engine crawler directives
├── vercel.json                 # Vercel preset ("framework": null), rewrites, and cache/security headers
├── api/                        # 4 Vercel Serverless Function entrypoints (within Hobby 12-function cap)
│   ├── router.js               # Unified API dispatcher for routes in server/routes/
│   ├── catalog-page.js         # SSR HTML + SEO metadata for /shop, /category/:slug, /product/:slug
│   ├── sitemap.js              # Dynamic XML sitemap (/sitemap.xml)
│   └── checkout/
│       └── verify-webhook.js   # Raw-body Razorpay webhook verifier (bodyParser: false)
├── server/                     # Shared server logic and route handlers
│   ├── catalog.js              # Delivery fee rules & pricing helpers (free >= ₹500, else ₹50)
│   ├── http.js                 # JSON & raw-body request/response utilities
│   ├── razorpay.js             # Razorpay REST & HMAC signature helpers
│   ├── seo.js                  # Canonical origin resolution & Schema.org JSON-LD builders
│   ├── supabase.js             # Supabase REST/RPC/Storage/Auth helpers & env loader
│   ├── validate.js             # Request payload validation
│   └── routes/                 # Individual API route modules dispatched by api/router.js
├── supabase/
│   ├── run_in_supabase.sql     # Combined SQL setup script
│   └── migrations/             # Ordered schema, RLS, order RPCs, and catalog seed migrations
├── scripts/
│   ├── dev-server.mjs          # Local HTTP server with Vercel-compatible rewrites
│   ├── typecheck.mjs           # Node syntax check, client secret scan, and pricing rule assertions
│   └── build.mjs               # Prepares production static bundle in dist/
├── assets/images/              # Store banners, hero slides, editorial visuals
├── media/                      # Logos, favicon, and catalog workbook
└── src/
    ├── intro/                  # Landing controller
    ├── auth/                   # Auth styling
    ├── storefront/             # Storefront UI, responsive layouts, catalog browser, search
    ├── shared/                 # Design tokens, UI components, icons, Supabase client, SEO helpers
    ├── cart/                   # Cart state & persistence
    ├── checkout-payment/       # Payment flow & order status handling
    ├── delivery-porter/        # Delivery tracker & Porter client
    └── admin/                  # Admin dashboard, customizer, inventory, orders, category tools
```

---

## API endpoints

Vercel maps all `/api/*` requests through 4 serverless functions ([vercel.json](vercel.json)):

| Entrypoint | Endpoints served | Purpose |
| --- | --- | --- |
| `api/router.js` | `/api/public-config`, `/api/catalog`, `/api/site-config`, `/api/location/reverse`, `/api/newsletter/subscribe`, `/api/orders/my-orders`, `/api/support/tickets` | Public config, live Supabase catalog, storefront CMS config, reverse-geocode GPS lookup, newsletter, orders, support |
| `api/router.js` | `/api/admin/products`, `/api/admin/categories`, `/api/admin/inventory`, `/api/admin/orders`, `/api/admin/upload` | Admin CRUD, stock adjustments, order dispatch, Supabase Storage image uploads |
| `api/router.js` | `/api/checkout/create-order`, `/api/checkout/verify-payment`, `/api/checkout/cancel-payment`, `/api/checkout/order-status` | Atomic server-priced Razorpay & COD order creation, verification, cancellation, status polling |
| `api/router.js` | `/api/porter/get-quote`, `/api/porter/create-order` | Porter delivery quotes & dispatch |
| `api/checkout/verify-webhook.js` | `/api/checkout/verify-webhook` | Razorpay signed webhook handler (`bodyParser: false`) |
| `api/catalog-page.js` | `/shop`, `/category/:slug`, `/product/:slug`, `/api/catalog-page` | Server-rendered SEO catalog, category, and product pages |
| `api/sitemap.js` | `/sitemap.xml`, `/api/sitemap` | Live XML sitemap backed by Supabase categories & products |

All product pricing is authoritative on the server via Supabase `public.products.price_inr` and `public.create_order_atomic` (free delivery from ₹500, otherwise ₹50); client-supplied prices are rejected.

---

## Environment variables

See `.env.example` for the full template. `.gitignore` excludes `.env`, `.env.*`, `node_modules/`, `dist/`, and `.vercel/`.

| Variable | Required | Where used |
| --- | --- | --- |
| `FRONTEND_URL` | Yes | Public site origin (`https://goorganic.co.in` in production) |
| `SITE_URL` | Production | Canonical URL & `/sitemap.xml` origin (`https://goorganic.co.in`) |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Client/server Supabase publishable key |
| `SUPABASE_SECRET_KEY` | Yes | Server-only Supabase secret key |
| `RAZORPAY_KEY_ID` | Yes | Razorpay checkout key ID (`rzp_test_...` / `rzp_live_...`) |
| `RAZORPAY_KEY_SECRET` | Yes | Server-only Razorpay secret |
| `RAZORPAY_WEBHOOK_SECRET` | Optional / Live | HMAC verification in `api/checkout/verify-webhook.js` |
| `GA4_MEASUREMENT_ID` | Optional | Google Analytics 4 ID exposed by `/api/public-config` |
| `PORTER_API_KEY`, `PORTER_API_BASE_URL` | Optional | Live Porter quote & dispatch integration |

---

## Deploy on Vercel

This repository is configured for **Vercel Hobby or Pro** via [vercel.json](vercel.json) (`4` serverless functions total — within Vercel Hobby's 12-function limit).

1. Import `goorganicstore/GoOrganic` on Vercel (`main` branch):
   - **Framework Preset:** `Other`
   - **Root Directory:** `./`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Node.js Version:** `20.x`
2. Under **Project Settings → Environment Variables**, import or paste your production variables (e.g. from local git-ignored `.env.vercel`), ensuring:
   - `NODE_ENV=production`
   - `FRONTEND_URL=https://goorganic.co.in`
   - `SITE_URL=https://goorganic.co.in`
3. Attach custom domains (`goorganic.co.in`, `www.goorganic.co.in`, and optionally `admin.goorganic.co.in`) in Vercel and configure matching **Site URL** / **Redirect URLs** in Supabase Authentication settings.
4. Set Razorpay's webhook target to `https://goorganic.co.in/api/checkout/verify-webhook`.

---

## Design system & additional docs

CSS variables in [src/shared/styles/base.css](src/shared/styles/base.css):

- `--forest: #173f2b` · `--deep: #102f20` · `--leaf: #6c8c53`
- `--sage: #dce5d3` · `--cream: #f7f5ed` · `--paper: #fcfbf7`
- `--ink: #1c2c22` · `--muted: #788076` · `--line: #e5e7df` · `--gold: #c89b4b`

Typography: **Playfair Display** (headlines), **DM Sans** (UI), **Outfit** (CTAs).

Related project documentation:
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [SUPABASE_ARCHITECTURE.md](SUPABASE_ARCHITECTURE.md)
- [AUTH_SETUP_NEXT_STEPS.md](AUTH_SETUP_NEXT_STEPS.md)
- [LEGAL_COMPLIANCE_CHECKLIST.md](LEGAL_COMPLIANCE_CHECKLIST.md)
- [SEO_STRATEGY_AND_TRACKING.md](SEO_STRATEGY_AND_TRACKING.md)

---

## Store contact

**GoOrganic**  
No. GA/580, School Road, Anna Nagar West Extension, Opp. SBOA School, Chennai 600101.

Phone: +91 91760 28198 · Landline: 044 615 0609  
Email: goorganic101@gmail.com  
Hours: Daily, 9:30 AM – 9:00 PM
