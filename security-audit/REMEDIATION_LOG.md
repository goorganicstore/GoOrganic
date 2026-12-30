# Security Remediation Log

| ID | Vulnerability | Code Changes Made | Verification Command | Result |
|---|---|---|---|---|
| SEC-01 | Unauthenticated `POST /api/porter/get-quote` & `deliveries` IDOR | Added `await requireAdmin(req)` when `cfg.hasAdmin` is configured in `server/routes/porter/get-quote.js` | `node scripts/security-test.mjs` (`POST /api/porter/get-quote => 401`) | **FIXED AND VERIFIED** |
| SEC-02 | Reflected arbitrary `Origin` CORS in `/api/site-config` | Added strict `ALLOWED_ORIGINS` + `FRONTEND_URL` + localhost-dev-only check in `server/routes/site-config.js` | `node scripts/security-test.mjs` (`evil.example` receives no `ACAO`; `https://goorganic.co.in` allowed) | **FIXED AND VERIFIED** |
| SEC-03 | Static file exposure of `server/`, `.git/`, `supabase/`, `package.json` in `scripts/dev-server.mjs` | Hardened `safeFile()` to reject dotfiles (`/(^|[\\/])\./`), internal directories, `.md/.sql/.log`, and malformed URL encodings | `node scripts/security-test.mjs` (all probed internal paths return `400`) | **FIXED AND VERIFIED** |
| SEC-04 | Missing rate limiting on login, register, admin 2FA OTP, newsletter, and support endpoints | Created `server/rate-limit.js` (`enforceRateLimit`) and applied sliding-window limits with `Retry-After` / `429` responses | `node scripts/security-test.mjs` (unit assertion verifies `429` + `Retry-After`) | **FIXED AND VERIFIED** |
| SEC-05 | Unbounded JSON / raw body buffering in `server/http.js` | Added `maxBytes` enforcement (`1 MB` default, `8 MB` for `admin/upload`) returning `413 Payload Too Large` | `node scripts/security-test.mjs` (unit assertion verifies `status === 413`) | **FIXED AND VERIFIED** |
| SEC-06 | Missing binary signature validation on image upload (`server/routes/admin/upload.js`) | Added JPEG, PNG, GIF, and WebP magic-byte verification on decoded base64 buffer | `npm run typecheck && node scripts/security-test.mjs` | **FIXED AND VERIFIED** |
| SEC-07 | Missing HSTS header in `vercel.json` | Added `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` to global `vercel.json` headers | `npm run build` + `vercel.json` inspection | **FIXED AND VERIFIED** |
