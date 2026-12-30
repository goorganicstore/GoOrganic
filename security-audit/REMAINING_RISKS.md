# Remaining Risks & Limitations

1. **In-Memory Rate Limiter Across Serverless Cold Starts:**
   - `server/rate-limit.js` uses an in-memory `Map`. It protects each warm Node/Vercel function instance effectively, but distributed bursts across multiple concurrent serverless instances can bypass per-instance counts unless backed by `REDIS_URL` (Upstash / Redis) or Vercel WAF rate limiting.
2. **Inline Scripts in CSP (`'unsafe-inline'`):**
   - `index.html` and `nginx-security.conf` include `'unsafe-inline'` in `script-src` / `style-src` for existing inline scripts. Migrating remaining inline scripts to external ES modules with hashes/nonces would further reduce XSS blast radius.
3. **HTML `innerHTML` Rendering Discipline:**
   - Dynamic views in `src/storefront/shop-app.js`, `src/admin/admin-dashboard.js`, `src/intro/app.js`, and `api/catalog-page.js` build HTML strings via template literals and escape untrusted fields with `escapeHtml` / `esc` / `escHtml`. Future contributors must continue escaping all user-controlled and DB-sourced strings.
4. **Admin 2FA Requires Configured `RESEND_API_KEY`:**
   - If `RESEND_API_KEY` is not set in `.env` / Vercel, `POST /api/admin/change-password` safely refuses (`503`) rather than bypassing email verification.
