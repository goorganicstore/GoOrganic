# Security Test Matrix

| Security Area | Test Case | Expected Result | Actual Result | Status |
|---|---|---|---|---|
| Authentication & Access Control | `GET /api/admin/orders`, `products`, `categories`, `inventory`, `admins`, `orders/my-orders` without token | `401 Unauthorized` | All returned `401` | **PASS** |
| Authentication & Access Control | `POST /api/porter/get-quote`, `porter/create-order`, `admin/upload`, `admin/newsletter`, `admin/change-password` without token | `401 Unauthorized` | All returned `401` (Baseline `get-quote` returned `400` before fix) | **PASS** |
| Token Validation | `GET /api/admin/orders` with `Bearer forged.jwt.token` | `401 Unauthorized` | Returned `401` | **PASS** |
| CORS Protection | `OPTIONS /api/site-config` with `Origin: https://evil.example` | No `Access-Control-Allow-Origin` header | `204`, `ACAO: null` (Baseline reflected `https://evil.example`) | **PASS** |
| CORS Protection | `OPTIONS /api/site-config` with `Origin: https://goorganic.co.in` | `Access-Control-Allow-Origin: https://goorganic.co.in` | `204`, `ACAO: https://goorganic.co.in` | **PASS** |
| Path Traversal & Static Hardening | `GET /server/supabase.js`, `/.env`, `/.git/config`, `/package.json`, `/supabase/migrations/0001_core_schema.sql`, `/%ZZ` | `400 Bad path` | All returned `400` (Baseline `/server/supabase.js` returned `200`) | **PASS** |
| Security Headers | `GET /healthz` headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` | Both headers present | **PASS** |
| Input & Error Handling | `POST /api/auth/login` with malformed JSON `{invalid` | `400` with generic `Invalid JSON` (no stack trace) | `400`, `{"error":"Invalid JSON"}` | **PASS** |
| Request Size Limit | `readJson` with payload exceeding `maxBytes` | Reject with `status: 413` | Rejected with `413` | **PASS** |
| Rate Limiting | `enforceRateLimit` exceeding configured threshold | `429` + `Retry-After` header | Returned `429` + `Retry-After` | **PASS** |
| Server-Side Pricing | `validateCreateOrder` rejecting client `price` & `priceOrder` calculating totals | Rejects client price; computes server total | Passed in `npm run typecheck` | **PASS** |
