# GoOrganic Local Security Audit Report

**Audit Date:** 2026-12-30  
**Target Workspace:** `c:\Users\HARSHAVARDHAN\Desktop\GoOrganic-main\GoOrganic-main`  
**Stack:** Vanilla HTML/CSS/ES Modules frontend, Node.js (`v24.16.0`) serverless API handlers (`api/`, `server/`), Supabase (PostgreSQL + RLS + Auth + Storage), Razorpay Checkout & Webhooks, Porter Express, Resend Email API.

---

## 1. Executive Summary

A full static, configuration, secret, dependency, and safe localhost dynamic security audit was conducted on the GoOrganic repository.
- **Confirmed Vulnerabilities Discovered:** 7 (1 High, 5 Medium, 1 Low)
- **Fixed & Verified:** 7 of 7 confirmed findings were safely remediated and verified via `scripts/security-test.mjs`, `npm run typecheck`, and `npm run build`.
- **Exposed Secrets in Tracked Files:** 0 (all `.env` and `.env.vercel` files are gitignored; tracked files contain only regex patterns and placeholder examples).
- **Remaining Operational / Hardening Actions:** Detailed in `MANUAL_ACTIONS.md` and `REMAINING_RISKS.md` (notably `npm audit` lockfile absence, HTTP-level CSP on Vercel responses, and distributed Redis rate-limiting for serverless multi-instance scaling).

---

## 2. Audit Scope & Architecture

- **Frontend:** `index.html`, `home.html`, `admin.html`, `checkout.html`, `delivery.html`, `privacy.html`, `terms.html`, `cookies.html`, `refunds.html`, `src/**`
- **Backend / API:** `api/router.js`, `api/catalog-page.js`, `api/sitemap.js`, `api/checkout/verify-webhook.js`, `server/**`, `scripts/dev-server.mjs`
- **Database & Security Rules:** `supabase/migrations/0001` through `0011`
- **Deployment & Web Config:** `vercel.json`, `nginx-security.conf`, `.gitignore`, `.env.example`

---

## 3. Tools Used

| Tool / Check | Status | Notes |
|---|---|---|
| `node -v` (`v24.16.0`), `npm -v` (`11.17.0`) | Completed | Runtime verification |
| `npm run typecheck` (`scripts/typecheck.mjs`) | Completed | Syntax check across 61 JS files, client secret scan, server pricing & validation assertions |
| `npm run build` (`scripts/build.mjs`) | Completed | Clean `dist/` build check |
| `npm audit` | Failed (`ENOLOCK`) | Project has zero npm dependencies and no `package-lock.json` |
| `git ls-files` + PowerShell `Select-String` | Completed | Secret & dangerous sink scan across all tracked files |
| `scripts/security-test.mjs` | Completed | Automated unit + localhost HTTP regression suite (`ALL_SECURITY_REGRESSION_TESTS_PASSED`) |
| `gitleaks`, `semgrep`, `trivy`, `eslint` | Unavailable | Not installed in local environment (see `MANUAL_ACTIONS.md`) |

---

## 4. Vulnerabilities Discovered & Remediated

| ID | Severity | Confidence | Finding | Affected File(s) | Status |
|---|---|---|---|---|---|
| SEC-01 | High | Confirmed | Unauthenticated `POST /api/porter/get-quote` allowed paid Porter API abuse and arbitrary `deliveries` updates (`orderId` IDOR) | `server/routes/porter/get-quote.js` | **FIXED AND VERIFIED** |
| SEC-02 | Medium | Confirmed | Permissive reflected-origin / wildcard CORS on `/api/site-config` (`Access-Control-Allow-Origin` reflected arbitrary `Origin` with `Authorization` allowed) | `server/routes/site-config.js` | **FIXED AND VERIFIED** |
| SEC-03 | Medium | Confirmed | `scripts/dev-server.mjs` `safeFile()` exposed internal server source (`server/`, `api/`, `scripts/`, `supabase/`, `package.json`, `.git/`) | `scripts/dev-server.mjs` | **FIXED AND VERIFIED** |
| SEC-04 | Medium | Confirmed | Missing rate limiting on auth login/register, admin 2FA 6-digit OTP verification, and public newsletter/support forms | `server/rate-limit.js`, `server/routes/auth/login.js`, `server/routes/auth/register.js`, `server/routes/admin/change-password.js`, `server/routes/newsletter/subscribe.js`, `server/routes/support/tickets.js` | **FIXED AND VERIFIED** |
| SEC-05 | Medium | Confirmed | Unbounded request body buffering in `readRawBody` / `readJson` (memory exhaustion / DoS risk) | `server/http.js`, `server/routes/admin/upload.js` | **FIXED AND VERIFIED** |
| SEC-06 | Low | Confirmed | `POST /api/admin/upload` trusted client `contentType` without verifying binary magic bytes | `server/routes/admin/upload.js` | **FIXED AND VERIFIED** |
| SEC-07 | Low | Confirmed | `vercel.json` omitted `Strict-Transport-Security` header present in `nginx-security.conf` | `vercel.json` | **FIXED AND VERIFIED** |

---

## 5. Assessment Limitations

- No live destructive penetration testing was executed against production (`goorganic.co.in`), Razorpay live payments, or Resend email delivery.
- `npm audit` could not run offline or online due to the absence of `package-lock.json` (and `package.json` declares zero third-party `dependencies`/`devDependencies`).
- Static scanners `semgrep`, `trivy`, and `gitleaks` are not installed locally.
