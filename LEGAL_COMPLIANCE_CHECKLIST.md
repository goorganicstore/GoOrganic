# GoOrganic — Legal & Regulatory Compliance Overview

This document outlines the legal policies now built into the storefront and the remaining business/regulatory registrations required before accepting live payments in India.

---

## 1. Published Legal & Policy Pages

All four pages are live, mobile-responsive, included in `npm run build` (`dist/`), and routed cleanly via both [`scripts/dev-server.mjs`](scripts/dev-server.mjs) and [`vercel.json`](vercel.json):

| Document | URL Routes | Scope Covered |
| --- | --- | --- |
| [`privacy.html`](privacy.html) | `/privacy`, `/privacy-policy` | DPDPA 2023 & IT Act 2000 compliance, Data Fiduciary identity, Supabase/Google/Razorpay PA-PG (PCI-DSS, TokenHQ/AFA, DCC, Razorpay DPO & Nodal Officer)/Porter disclosures, retention, Data Principal rights, named Grievance Officer (`E. Harish`, 5-business-day SLA) |
| [`terms.html`](terms.html) | `/terms`, `/terms-and-conditions` | Indian Contract Act eligibility (18+), IT Rules 2021 electronic record notice, server-verified INR pricing, Razorpay zero-MDR RuPay/UPI & card network rules, RBI/NPCI fraud & chargeback cooperation, delivery fees, food/natural variation & allergen disclaimers, Chennai jurisdiction, 5-business-day Grievance Redressal |
| [`cookies.html`](cookies.html) | `/cookies`, `/cookie-policy` | Exact audit of `localStorage` & `sessionStorage` keys (`goorganic-supabase-session`, `goorganic-pkce-verifier`, cart, wishlist, site config) + Google/Razorpay Checkout fraud-prevention & 3DS/AFA redirect cookies |
| [`refunds.html`](refunds.html) | `/refunds`, `/refund-policy`, `/shipping-policy` | Chennai delivery & ₹500 free shipping rule, 5-minute customer cancellation window (no cancellation/refund permitted after 5 minutes), 48-hour damaged/wrong item reporting window, Razorpay original-method refund routing, 5-day late-authorized auto-refund, chargeback handling, named Grievance contact (`E. Harish`, 5-business-day SLA) |

Links to these policies are wired across:
- [`index.html`](index.html) (Sign-in/Sign-up consent notice + footer Links & bottom bar)
- [`home.html`](home.html) (Checkout modal notice + footer Links & bottom bar)
- [`src/storefront/shop-app.js`](src/storefront/shop-app.js) (*Profile → Privacy & Account*)
- [`src/checkout-payment/checkout-page.js`](src/checkout-payment/checkout-page.js) (`/checkout` page)

---

## 2. Store-Owner Action Items Before Production Launch

Review and fill in the following business-specific disclosures (these cannot be auto-generated without your official registration documents):

1. **FSSAI License / Registration Number (Mandatory for Food E-Commerce in India)**
   - Under the **Food Safety and Standards (Licensing and Registration of Food Businesses) Regulations**, any website selling food products (grains, honey, oils, spices, pulses, beverages) must display its valid **14-digit FSSAI License/Registration Number** clearly on the storefront/footer and invoices.
   - Add your FSSAI number to the footer (`index.html`, `home.html`) and [`terms.html`](terms.html).
2. **Legal Entity Name & GSTIN**
   - Update [`terms.html`](terms.html) and [`privacy.html`](privacy.html) with your registered legal business name (e.g., sole proprietorship / partnership / Pvt. Ltd. name) and **GSTIN** (if GST-registered) for tax invoices.
3. **Named Grievance Officer (Consumer Protection E-Commerce Rules, 2020, DPDPA 2023 & Razorpay PA Guidelines)** — *Populated*
   - Published across [`privacy.html`](privacy.html), [`terms.html`](terms.html), and [`refunds.html`](refunds.html): **E. Harish** (Authorised Signatory & Grievance Officer, `organicstorego@gmail.com` / `goorganic101@gmail.com`, `+91 73587 07173` / `+91 91760 28198`), with a 5-business-day complaint acknowledgement and resolution SLA per Razorpay PA/PG merchant obligations.
4. **Product-Level Regulatory Metadata**
   - Under **Legal Metrology (Packaged Commodities) Rules, 2011** and **Consumer Protection (E-Commerce) Rules, 2020**, each packaged food listing should show net weight/quantity (`unit`), **Country of Origin** (`India`), and **Best Before / Shelf Life** details in the product description.
5. **Google OAuth Branding URLs (For Publishing Google Sign-In)**
   - Once deployed on HTTPS (`https://yourdomain.com`), enter:
     - **Application home page**: `https://yourdomain.com`
     - **Application privacy policy link**: `https://yourdomain.com/privacy`
6. **Razorpay Live KYC Submission & Merchant Acceptance (`U8IeMwUCqYGZP1`)** — *Terms & Privacy Accepted*
   - Signed Razorpay Merchant Terms & Conditions and Privacy Policy accepted on `2026-12-05 14:39:51 IST` by `GO ORGANIC` (`Owner Id: U8IeMwUCqYGZP1`, Signatory: `E. Harish`, `organicstorego@gmail.com`, `+91 73587 07173` / `+91 91760 28198`).
   - Live storefront URLs (`/privacy`, `/terms`, `/refunds`, `/cookies`, effective December 30, 2026) now include PCI-DSS/TokenHQ/AFA, original-method & 5-day late-auth refunds, RBI/NPCI chargeback cooperation, Razorpay DPO/Nodal Officer contacts, mandatory phone registration & real-time order/cancellation notifications, and the 5-business-day grievance SLA. Complete final domain & live KYC verification in the Razorpay dashboard prior to switching live keys.
7. **Self-Service Account Deletion (Recommended)**
   - Currently [`privacy.html`](privacy.html) and *Profile → Privacy & Account* direct users to email `organicstorego@gmail.com` or `goorganic101@gmail.com` for permanent account erasure. If you later publish a mobile wrapper (Play Store / App Store), add a server endpoint using `SUPABASE_SECRET_KEY` (`DELETE /auth/v1/admin/users/:id`) to execute instant account deletion after re-authentication.
