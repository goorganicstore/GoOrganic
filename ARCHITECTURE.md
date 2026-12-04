# GoOrganic architecture

Vanilla HTML, CSS, and JavaScript. There is no React or Next.js app to rewrite. Feature folders keep the finished intro, login, and storefront stable while payments, Porter, and admin land in their own files.

## Who owns what

| Folder | Owner | What lives here |
| --- | --- | --- |
| `index.html`, `src/intro/` | Intro | Brand page, hero, section routing on `/` |
| `src/auth/` | Auth | Login screen styles. Session handlers still run from `src/intro/app.js` because they share `index.html`. |
| `home.html`, `src/storefront/` | Storefront | Post-login shop: hero, categories, products, reviews, cart modal |
| `src/shared/styles/base.css` | Shared | Design tokens (`--forest`, `--gold`, type). Do not restyle these for new modules. |
| `src/shared/components/ui/` | Shared | Buttons, badges, drawers, modal primitives (`components.css`) |
| `src/shared/components/layout/` | Shared | Footer and newsletter styles |
| `src/shared/lib/` | Shared | `apiRequest`, `formatINR`, `formatDateIN`, `escapeHtml` |
| `src/shared/types/domain.js` | Shared | `User`, `Product`, `CartItem`, `DeliveryAddress`, `PorterDeliveryInfo`, `Order` |
| `src/cart/` | Shared cart | Reads and writes `localStorage['goorganic-cart']` |
| `src/checkout-payment/` | Payments teammate | `/checkout` page and `createPaymentOrder()` |
| `src/delivery-porter/` | Porter teammate | `/delivery` tracker and quote/dispatch client |
| `src/admin/` | Admin teammate | `/admin`, loaded only after `role === 'admin'` |
| `api/`, `server/` | Backend | Node API handlers and the price book |

`/admin` and `/checkout` are separate documents. Their scripts are loaded with dynamic `import()`, so the landing page does not download them.

## How the contracts connect

The shopper's cart is a map of `{ [productId]: quantity }` under `goorganic-cart`. `CartItem` is that pair. It does not include a price.

Checkout posts only `productId` and `quantity` to `POST /api/checkout/create-order`. `server/catalog.js` looks up the rupee price, adds delivery (free from ₹500, otherwise ₹50), and returns `total` plus `amountPaise` for the gateway. Client `price` or `amount` fields are rejected.

An `Order` is that priced cart plus `deliveryAddress`, `paymentStatus`, and an optional `porter` block (`PorterDeliveryInfo`). Admin dispatch should read the order id and call `POST /api/porter/create-order` after payment is confirmed. The storefront's existing cart modal is unchanged and still demos checkout in the browser.

`User` is `localStorage['goorganic-user']` (`name`, `email`, `phone`). Admin additionally requires `role: "admin"`. Customer login does not grant that role.

## Deployment environment variables

Set server-side integration variables in the Render service's Environment settings (or the equivalent serverless deployment settings). Leave secrets out of the browser bundle. This repo has no `VITE_*` or `NEXT_PUBLIC_*` keys.

| Name | Where it is used |
| --- | --- |
| `RAZORPAY_KEY_ID` | Server, when creating a gateway order |
| `RAZORPAY_KEY_SECRET` | Server only |
| `RAZORPAY_WEBHOOK_SECRET` | `POST /api/checkout/verify-webhook` HMAC |
| `PORTER_API_KEY` | `POST /api/porter/get-quote` and `create-order` |
| `PORTER_API_BASE_URL` | Porter host from their dashboard |
| `DATABASE_URL` | Future order and catalogue store |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Future session signing |
| `FRONTEND_URL` | Allowed origin for callbacks |

Copy `.env.example` for the full list. `.gitignore` ignores `.env` and `.env.*` except `.env.example`.

Point Razorpay's webhook at `https://<your-domain>/api/checkout/verify-webhook`. Fulfill orders from that signed request, not from the browser redirect.

## Local commands

```bash
npm run dev        # http://127.0.0.1:3000  (/login, /checkout, /admin rewrite like Vercel)
npm run build      # checks scripts and server pricing, then creates dist/ for deployment
```

## Deploy on Render

Create a **New Web Service** in Render and connect this repository. Set the branch to `main`, leave Root Directory blank, select Node and the Free instance type, and use Oregon if desired. Set Build Command to `npm run build` and Start Command to `npm start`. Add `NODE_ENV=production`, then enable **Auto-Deploy: On Commit** for `main` in the service settings. This web-service workflow is configured in the Render dashboard; there is no Blueprint file for it in this repository.

Add any required Razorpay or Porter values from the table above in the Render dashboard. Do not expose secret keys to the browser. Confirm `/`, `/login`, `/home`, `/checkout`, and `/admin` load after refresh. `/assets/*` is cached as immutable; use a new filename when replacing an image.

Free services can spin down while idle, and their local filesystem is ephemeral. `server/site-config.json` edits are not durable across restarts or redeploys; use external persistent storage for production data.

## Deploy on Vercel

Set the framework preset to Other, build command to `npm run build`, and output directory to `dist`. Vercel serves the static output and deploys the `/api` functions from the project root. Add any required environment variables above as server-side values, then confirm the routes listed in the Render checklist load correctly.

Keep intro and storefront edits inside `src/intro`, `src/auth`, and `src/storefront`. Payments, Porter, and admin stay in their own folders.
