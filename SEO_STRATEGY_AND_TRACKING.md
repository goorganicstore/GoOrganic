# GoOrganic Store — SEO, Local Search & GEO Growth Playbook

This document covers what is already implemented in the codebase and the exact operational steps for **Google Search Console**, **GA4**, **Google Business Profile**, **90-Day Content Execution**, and **AI Search / GEO**.

---

## 1. Implemented Technical & On-Page Foundation

| Component | Implementation | Purpose |
|---|---|---|
| `robots.txt` | Root static file copied to `dist/` by `scripts/build.mjs` | Allows public storefront/category/product/legal routes; blocks `/admin`, `/api/`, `/checkout`, `/delivery`, `/login`, `/signup` |
| Dynamic `sitemap.xml` | `api/sitemap.js` mapped at `/sitemap.xml` (`vercel.json` + `scripts/dev-server.mjs`) | Automatically lists `/`, `/shop`, legal pages, plus every active `/category/<slug>` and `/product/<slug>` from Supabase |
| Crawlable SSR Storefront Routes | `api/catalog-page.js` + `server/seo.js` for `/shop`, `/category/<slug>`, `/product/<slug>` | Serves fast, unauthenticated crawlable HTML with unique `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph, Twitter cards, breadcrumbs, AEO FAQ blocks, and `404` `noindex` handling |
| Structured Data (JSON-LD) | `GroceryStore`, `WebSite` (`SearchAction`), `FAQPage`, `CollectionPage`, `Product` (`Offer` + `OfferShippingDetails`), `BreadcrumbList` | Supports Google Rich Results, merchant/local entity recognition, and AI search extraction |
| On-Page & Heading Hygiene | `index.html`, `home.html`, `privacy.html`, `terms.html`, `cookies.html`, `refunds.html`, `checkout.html`, `delivery.html` | Enforced single `<h1>` per page, semantic internal footer links, `noindex, nofollow` on checkout/delivery/admin, hero LCP preload, lazy decoding, and `/media/*` caching |
| Optional GA4 Hook | `GA4_MEASUREMENT_ID` in `.env` surfaced via `/api/public-config` & `src/shared/lib/seo-meta.js` | Loads Google Analytics 4 automatically once a `G-...` measurement ID is configured; CSP updated cleanly |

---

## 2. Launch Checklist (Production Cutover)

1. **Set Canonical Production Origin**:
   - Ensure `SITE_URL=https://goorganic.co.in` (or your custom domain) and `FRONTEND_URL=https://goorganic.co.in` are configured in `.env` / Vercel Environment Variables.
2. **Google Search Console (GSC)**:
   - Verify domain property (`sc-domain:goorganic.co.in`) via DNS TXT record.
   - Submit `https://goorganic.co.in/sitemap.xml` under **Indexing → Sitemaps**.
   - Use **URL Inspection** on `/`, `/shop`, `/category/rice`, `/product/go-0001` to confirm `200` + valid Schema.
3. **Google Analytics 4 (GA4)**:
   - Create a GA4 web data stream and add `GA4_MEASUREMENT_ID=G-XXXXXXXXXX` to Vercel environment variables.
   - Mark `purchase` / `add_to_cart` / `begin_checkout` events as key conversions.
4. **Google Business Profile (Anna Nagar, Chennai)**:
   - Maintain exact NAP consistency matching footer & `GroceryStore` schema:
     - **Name**: `GoOrganic Store`
     - **Address**: `No. GA/580, School Road, Anna Nagar West Extension, Opp. SBOA School, Chennai – 600101`
     - **Phone**: `+91 91760 28198` / `044 615 0609`
     - **Hours**: Daily `9:30 AM – 9:00 PM`
     - **Primary Category**: `Organic food store` / `Grocery store`
     - **Website**: `https://goorganic.co.in/` (and add appointment/catalogue link to `https://goorganic.co.in/shop`).

---

## 3. 90-Day Topic Clusters & Content Calendar

> Note: Research live search volumes and difficulty in Google Keyword Planner or Google Search Console before finalizing headline phrasing. Never target unverified vanity volume over buyer intent.

### Month 1 — Foundation & Category Copy
- Enrich Supabase `categories.description` via **Admin → Categories** (`#categories`) for all 33 collections so each `/category/<slug>` page contains unique 100–200 word buying guidance (how it is processed, storage tips, ideal Tamil/South Indian dishes).
- Enrich top 50 bestselling product descriptions via **Admin → Products** (`#products`) with local Tamil names, sourcing region, and culinary uses.

### Month 2 — Core Pillar Guides & Buying Comparisons
1. **Heirloom Tamil Rice Guide**: *Karuppu Kavuni vs Mapillai Samba vs Poongar — Nutrition, Soaking Times & Traditional Recipes* → internal links to `/category/rice`.
2. **Native Millets Everyday Guide**: *Siruthaniyam (Millets) Starter Guide for Chennai Families* → internal links to `/category/millets`.
3. **Cold-Pressed Wood-Chekku Oils vs Refined Oils**: *Marachekku Gingelly, Groundnut & Coconut Oil Explained* → internal links to `/category/oils`.
4. **Unrefined Sweeteners**: *Palm Karupatti vs Cane Jaggery vs Wild Forest Honey* → internal links to `/category/sweeteners`.

### Month 3 — Local Authority, GEO/AEO & Ethical Link Acquisition
- **Chennai Locality Coverage**: Highlight delivery hubs & same-day/scheduled delivery coverage across Anna Nagar, Mogappair, Kilpauk, Aminjikarai, Koyambedu, and wider Chennai.
- **GEO / AI Search Optimization**: Keep concise, scannable specification lists (pack sizes, price in ₹, shelf life, origin, local Tamil names) and verifiable Q&A sections on collection/product pages so search engines and AI answer engines can accurately extract factual store details.
- **Ethical Link Acquisition**: Regional Chennai food/nutrition bloggers, Tamil culinary YouTube recipe collaborations (linking to specific `/product/<id>` ingredients), Chamber/local Chennai business listings, and original seasonal harvest notes.

---

## 4. Weekly & Monthly Reporting Cadence

- **Weekly Check (15 mins)**: GSC Coverage errors (`404` / `5xx`), new indexed `/product/*` & `/category/*` count, top non-branded queries, Core Web Vitals status.
- **Monthly Review**:
  - **Traffic**: Organic clicks, impressions, average CTR, and non-branded landing page sessions (GA4).
  - **Rankings & Visibility**: Top 20 Chennai + pan-TN organic grocery terms (GSC Average Position).
  - **Revenue**: Organic-attributed orders, conversion rate, average order value (₹), and top-converting `/category/*` and `/product/*` pages.
