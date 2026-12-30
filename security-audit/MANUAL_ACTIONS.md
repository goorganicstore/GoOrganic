# Manual Actions & Recommendations

1. **Change Default / Temporary Admin Password Immediately (`organicstorego@gmail.com`)**
   - **Action:** Sign in to `/admin` and use **Subdomain & Settings → Change Admin Password** (two-step verification) to replace the temporary password with a unique high-entropy passphrase.
   - **Approval Required:** Admin user action.

2. **Verify `RESEND_API_KEY` & `JWT_ACCESS_SECRET` in Production (Vercel)**
   - **Action:** Confirm `RESEND_API_KEY` (for admin 2FA OTP emails, newsletter campaigns, and order/refund notifications) and a strong 64+ hex char `JWT_ACCESS_SECRET` are set in Vercel Environment Variables.
   - **Post-fix check:** Trigger a test 2FA OTP request on `/admin` and verify email delivery.

3. **Optional: Generate `package-lock.json` & Run `npm audit` / Install Scanners**
   - **Action:** Even though `package.json` currently has zero dependencies, running `npm i --package-lock-only` enables `npm audit`. Optionally install `gitleaks`, `trivy`, or `semgrep` for CI/local scanning.

4. **Optional: Add Full `Content-Security-Policy` Header in `vercel.json`**
   - **Action:** `vercel.json` currently sets `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`. Because `home.html` and `admin.html` use inline `<script>` / Google Fonts / Razorpay Checkout, test a full HTTP `Content-Security-Policy` header in a Vercel Preview deployment before enabling it globally.

5. **Review & Commit Security Changes**
   - **Action:** Review `git diff` and commit/push when ready to deploy these security fixes to Vercel.
