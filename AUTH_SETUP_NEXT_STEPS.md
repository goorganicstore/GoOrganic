# GoOrganic — Authentication & Backend Completion Checklist

This guide documents what is already implemented in the codebase and the exact remaining dashboard steps needed to finish **Supabase Email + Google Authentication** and activate the database.

---

## 1. What Is Already Implemented in Code

- **Environment Config**: [`.env`](.env) has `SUPABASE_URL` (`https://uqugjsenvecynswrdxxw.supabase.co`), `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`.
- **Frontend Auth Client**: [`src/shared/lib/supabase-client.js`](src/shared/lib/supabase-client.js)
  - Email/password sign-in (`signInWithPassword`) and sign-up (`signUpWithEmail`).
  - Password recovery (`requestPasswordRecovery`).
  - Google OAuth PKCE flow (`signInWithGoogle`, `handleOAuthCallback`) with pre-flight provider check (`/auth/v1/settings`).
  - Automatic JWT refresh (`getValidAccessToken`) and profile loading (`fetchOwnProfile`).
- **Storefront & Admin Wiring**:
  - [`index.html`](index.html) & [`src/intro/app.js`](src/intro/app.js): Customer sign-in, sign-up, **Forgot password?**, and **Continue with Google**.
  - [`src/storefront/shop-app.js`](src/storefront/shop-app.js): Session guard, OAuth callback handling, and Supabase cart/wishlist/profile sync.
  - [`src/admin/boot.js`](src/admin/boot.js) & [`src/admin/admin-route-guard.js`](src/admin/admin-route-guard.js): Admin email/password + **Continue with Google** login, strictly enforcing `profiles.role === 'admin'`.
- **Server Auth Verification**: [`server/supabase.js`](server/supabase.js) validates Bearer tokens via `/auth/v1/user` and checks `public.profiles.role` on all `/api/admin/*` endpoints.
- **SQL Migrations Ready**: [`supabase/migrations/`](supabase/migrations/) contains `0001_core_schema.sql`, `0002_rls_and_storage.sql`, and `0003_order_rpc_and_functions.sql` (including the `auth.users` → `public.profiles` auto-provisioning trigger).

---

## 2. Remaining Steps to Complete Authentication

### Step 1 — Run the SQL Migrations in Supabase (Required First)
Currently, the Supabase database tables do not exist yet (`PGRST205` on `public.categories`), so profiles cannot be created on sign-up until migrations are applied.

1. Open **Supabase Dashboard** → **SQL Editor**.
2. Run each migration file in order:
   1. [`supabase/migrations/0001_core_schema.sql`](supabase/migrations/0001_core_schema.sql)
   2. [`supabase/migrations/0002_rls_and_storage.sql`](supabase/migrations/0002_rls_and_storage.sql)
   3. [`supabase/migrations/0003_order_rpc_and_functions.sql`](supabase/migrations/0003_order_rpc_and_functions.sql)
3. Verify in **Table Editor** that `profiles`, `categories`, `products`, `orders`, etc., are created and **Storage** has `product-images` and `site-assets` buckets.

---

### Step 2 — Configure Supabase Auth URLs
1. Go to **Supabase Dashboard → Authentication → URL Configuration**.
2. Set **Site URL** to:
   ```text
   http://127.0.0.1:3000
   ```
   *(Update to your live `https://...` domain when deploying.)*
3. Add these under **Redirect URLs**:
   - `http://127.0.0.1:3000/**`
   - `http://localhost:3000/**`
   - `https://<your-production-domain>/**` *(when deployed)*
4. Click **Save**.

---

### Step 3 — Finish Google Cloud OAuth Setup
1. Open [Google Cloud Console](https://console.cloud.google.com/) and select your `GoOrganic` project.
2. Go to **Google Auth platform → Audience**:
   - **For local testing right now (fastest)**: Keep **Publishing status** as **Testing**, scroll down to **Test users**, click **+ Add users**, and add your Gmail address.
   - **For public launch later**: Go to **Google Auth platform → Branding**, fill in **App name**, **User support email**, **Authorized domains** (`supabase.co` + your domain), **Application home page** (`https://...`), and **Application privacy policy link** (`https://...`), save, then return to **Audience** and click **Publish app**.
3. Go to **Google Auth platform → Clients → + Create Client**:
   - **Application type**: `Web application`
   - **Name**: `GoOrganic Web`
   - **Authorized JavaScript origins**:
     - `http://127.0.0.1:3000`
     - `http://localhost:3000`
   - **Authorized redirect URIs**:
     - `https://uqugjsenvecynswrdxxw.supabase.co/auth/v1/callback`
4. Copy the generated **Client ID** and **Client Secret**.

---

### Step 4 — Enable Google Provider in Supabase
1. Go to **Supabase Dashboard → Authentication → Sign In / Providers → Google**.
2. Toggle **Enable Sign in with Google** **ON**.
3. Paste your Google **Client ID** and **Client Secret**.
4. Click **Save**.

---

### Step 5 — Email Auth Check (Already Enabled)
- Supabase Email auth (`email: true`) is already active.
- Optional settings in **Supabase Dashboard → Authentication → Sign In / Providers → Email**:
  - **Confirm email**: Keep ON for production (users verify email before logging in), or temporarily toggle OFF while testing locally without checking inbox.
  - Configure **Custom SMTP** under **Project Settings → Authentication → SMTP Settings** before going live (Supabase's built-in emailer has low hourly rate limits).

---

### Step 6 — Promote Your Admin Account
1. Start the local server:
   ```bash
   npm run dev
   ```
2. Sign up or sign in with Google once at `http://127.0.0.1:3000/#login` (this triggers `handle_new_user()` and creates your row in `public.profiles` with `role = 'customer'`).
3. In **Supabase Dashboard → SQL Editor**, promote your email to admin:
   ```sql
   update public.profiles
   set role = 'admin'
   where email = 'your-email@gmail.com';
   ```

---

## 3. Verification Checklist (When Ready to Test)

- [ ] **Email Sign-Up & Sign-In**: Create an account at `http://127.0.0.1:3000/#signup` and sign in → redirects to `/home`.
- [ ] **Password Reset**: Click **Forgot password?** on `#login` → receive reset email from Supabase.
- [ ] **Google Sign-In (Customer)**: Click **Continue with Google** at `/#login` → completes Google consent and lands on `/home`.
- [ ] **Admin Guard (Negative Test)**: Sign in to `/admin` with a regular `customer` account → access must be denied.
- [ ] **Admin Sign-In (Positive Test)**: Sign in to `/admin` with the promoted `admin` account (email/password or Google) → loads the Admin Dashboard and allows creating categories/products and uploading images to Supabase Storage.
