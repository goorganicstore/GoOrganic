import {
  guardAdminRoute,
  isAdminSubdomain,
  isLocalDevHost,
  getStorefrontOrigin,
  signInAdmin,
  signInAdminWithGoogle,
  signOutAdmin
} from './admin-route-guard.js';

const root = document.getElementById('app');

function showAdminAuthLoader(title, subtitle) {
  let ov = document.getElementById('adminAuthLoaderOverlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'adminAuthLoaderOverlay';
    ov.setAttribute('role', 'status');
    ov.setAttribute('aria-live', 'polite');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,29,20,0.58);backdrop-filter:blur(4px);display:grid;place-items:center;padding:20px;';
    ov.innerHTML =
      '<div style="width:min(360px,100%);background:#fff;border:1px solid #dce8df;border-radius:18px;padding:28px 24px;text-align:center;box-shadow:0 20px 48px rgba(7,92,53,0.22);">' +
        '<div style="width:40px;height:40px;margin:0 auto;border-radius:50%;border:3.5px solid #dce8df;border-top-color:#089048;animation:adminSpin 0.8s linear infinite;"></div>' +
        '<h3 id="adminAuthLoaderTitle" style="margin:14px 0 6px;font-family:\'Lobster Two\',Georgia,serif;font-size:1.35rem;color:#089048;"></h3>' +
        '<p id="adminAuthLoaderSub" style="margin:0;font-size:0.9rem;color:#5a665e;line-height:1.5;"></p>' +
      '</div>';
    if (!document.getElementById('adminAuthSpinStyle')) {
      const st = document.createElement('style');
      st.id = 'adminAuthSpinStyle';
      st.textContent = '@keyframes adminSpin { to { transform: rotate(360deg); } }';
      document.head.appendChild(st);
    }
    document.body.appendChild(ov);
  }
  const t = document.getElementById('adminAuthLoaderTitle');
  const s = document.getElementById('adminAuthLoaderSub');
  if (t) t.textContent = title || 'Signing in with Google…';
  if (s) s.textContent = subtitle || 'Please wait while we verify your admin account.';
  ov.hidden = false;
  ov.style.display = 'grid';
}

function hideAdminAuthLoader() {
  const ov = document.getElementById('adminAuthLoaderOverlay');
  if (ov) {
    ov.hidden = true;
    ov.style.display = 'none';
  }
}

async function boot() {
  const hasOAuthParams = /[?&]code=/.test(window.location.search) || /access_token=/.test(window.location.hash);
  if (hasOAuthParams) {
    showAdminAuthLoader('Signing you in with Google…', 'Verifying your admin access, please wait.');
  }
  let decision;
  try {
    decision = await guardAdminRoute();
  } finally {
    if (hasOAuthParams) hideAdminAuthLoader();
  }

  if (!decision.allowed) {
    renderAdminLogin(decision);
    return;
  }

  const { mountAdminDashboard } = await import('./admin-dashboard.js');
  await mountAdminDashboard(root, decision.user, {
    onSignOut: async () => {
      await signOutAdmin();
      boot();
    }
  });
}

function renderAdminLogin(decision) {
  const storefrontUrl = `${getStorefrontOrigin()}/home`;
  const hostLabel = window.location.host || 'admin.goorganic.co.in';
  const subdomainActive = isAdminSubdomain();
  const localDevAllowed = isLocalDevHost();

  root.innerHTML = `
    <div class="admin-auth-shell">
      <div class="admin-auth-card">
        <div class="admin-auth-top">
          <div class="brand">
            <img class="brand-logo-img" src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic" style="height:34px;width:auto;">
          </div>
          <span class="admin-host-pill ${subdomainActive ? 'is-subdomain' : ''}" id="hostPill"></span>
        </div>

        <h1>Operations &amp; Store Admin</h1>
        <p class="admin-auth-subtitle" id="authReason"></p>

        <form class="admin-auth-form" id="adminLoginForm" novalidate>
          <label class="admin-field">
            <span>Work Email</span>
            <input type="text" inputmode="email" id="adminEmailInput" name="email" placeholder="${localDevAllowed ? 'Enter admin email (or dev)' : 'Enter admin email'}" required maxlength="120" autocomplete="email">
          </label>
          <label class="admin-field" id="adminPasswordField">
            <span>Password</span>
            <div class="admin-pw-wrap">
              <input type="password" id="adminPasswordInput" name="password" placeholder="Enter your password" required minlength="6" autocomplete="current-password">
              <button type="button" class="admin-pw-toggle" id="adminPasswordToggle" aria-label="Show password" aria-pressed="false" title="Show password">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
            </div>
          </label>
          <p class="admin-subtext" id="adminLoginError" style="color:#b42318; min-height:18px; margin:0;"></p>
          <button type="submit" class="admin-btn admin-btn-primary admin-btn-full" id="adminLoginBtn">
            Sign in to Admin Dashboard
          </button>
        </form>

        <div class="admin-auth-divider"><span>or</span></div>

        <button type="button" class="admin-btn admin-btn-secondary admin-btn-full" id="googleAdminBtn">
          <b>G</b>&nbsp; Continue with Google
        </button>

        <div class="admin-auth-footer">
          <a id="storefrontLink" rel="noopener">← Back to GoOrganic Storefront</a>
          <span class="admin-auth-note">
            ${localDevAllowed
              ? 'Localhost dev login: type <b>dev</b> in Work Email to sign in without an account.'
              : (subdomainActive
                  ? 'Subdomain origin detected. Session is scoped to this admin host.'
                  : 'Tip: Access via admin.localhost:3000 (dev) or admin.goorganic.co.in (prod).')}
          </span>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#hostPill').textContent = subdomainActive ? `Subdomain · ${hostLabel}` : `Path · ${hostLabel}`;
  root.querySelector('#authReason').textContent = decision.reason;
  root.querySelector('#storefrontLink').href = storefrontUrl;

  const emailInput = root.querySelector('#adminEmailInput');
  const passwordField = root.querySelector('#adminPasswordField');
  const passwordInput = root.querySelector('#adminPasswordInput');
  const loginBtn = root.querySelector('#adminLoginBtn');
  const errEl = root.querySelector('#adminLoginError');

  function syncDevAdminFields() {
    const isDevTyped = localDevAllowed && emailInput.value.trim().toLowerCase() === 'dev';
    if (passwordField) passwordField.hidden = isDevTyped;
    if (passwordInput) {
      if (isDevTyped) passwordInput.removeAttribute('required');
      else passwordInput.setAttribute('required', 'required');
    }
    if (loginBtn) {
      loginBtn.textContent = isDevTyped ? 'Enter as Dev Admin' : 'Sign in to Admin Dashboard';
    }
    if (errEl && isDevTyped) {
      errEl.style.color = '#2c6e49';
      errEl.textContent = 'Localhost dev admin mode — no password needed.';
    } else if (errEl && errEl.textContent === 'Localhost dev admin mode — no password needed.') {
      errEl.style.color = '#b42318';
      errEl.textContent = '';
    }
  }

  emailInput.addEventListener('input', syncDevAdminFields);

  const passwordToggle = document.getElementById('adminPasswordToggle');
  if (passwordToggle && passwordInput) {
    passwordToggle.addEventListener('click', () => {
      const show = passwordInput.type === 'password';
      passwordInput.type = show ? 'text' : 'password';
      passwordToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
      passwordToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      passwordToggle.title = show ? 'Hide password' : 'Show password';
      passwordToggle.innerHTML = show
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    });
  }

  root.querySelector('#adminLoginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = String(emailInput.value || '').trim();
    const password = String(passwordInput.value || '');
    const isDevLogin = email.toLowerCase() === 'dev';

    if (isDevLogin) {
      if (!localDevAllowed) {
        errEl.style.color = '#b42318';
        errEl.textContent = 'Dev login is only available on localhost.';
        return;
      }
      errEl.textContent = '';
      loginBtn.disabled = true;
      loginBtn.textContent = 'Entering Dev Admin…';
      try {
        await signInAdmin({ email: 'dev' });
        await boot();
      } catch (err) {
        errEl.style.color = '#b42318';
        errEl.textContent = err.message || 'Dev login failed';
      } finally {
        loginBtn.disabled = false;
        syncDevAdminFields();
      }
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errEl.style.color = '#b42318';
      errEl.textContent = 'Please enter a valid work email address (or type "dev" on localhost).';
      emailInput.focus();
      return;
    }

    if (password.length < 6) {
      errEl.style.color = '#b42318';
      errEl.textContent = 'Password must be at least 6 characters.';
      passwordInput.focus();
      return;
    }

    errEl.style.color = '#b42318';
    errEl.textContent = '';
    loginBtn.disabled = true;
    loginBtn.textContent = 'Signing in…';
    try {
      await signInAdmin({ email, password });
      await boot();
    } catch (err) {
      errEl.textContent = err.message || 'Sign in failed';
    } finally {
      loginBtn.disabled = false;
      syncDevAdminFields();
    }
  });

  root.querySelector('#googleAdminBtn').addEventListener('click', async () => {
    const gBtn = root.querySelector('#googleAdminBtn');
    errEl.style.color = '#b42318';
    errEl.textContent = '';
    gBtn.disabled = true;
    showAdminAuthLoader('Connecting to Google…', 'Redirecting you securely to Google Sign-In.');
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      hideAdminAuthLoader();
      errEl.textContent = err.message || 'Could not start Google sign-in';
      gBtn.disabled = false;
    }
  });
}

boot();
