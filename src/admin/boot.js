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

async function boot() {
  const decision = await guardAdminRoute();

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
            <input type="text" inputmode="email" id="adminEmailInput" name="email" placeholder="${localDevAllowed ? 'admin@goorganic.co.in (or type dev)' : 'admin@goorganic.co.in'}" required maxlength="120" autocomplete="email">
          </label>
          <label class="admin-field" id="adminPasswordField">
            <span>Password</span>
            <input type="password" id="adminPasswordInput" name="password" placeholder="Enter your password" required minlength="6" autocomplete="current-password">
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
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      errEl.textContent = err.message || 'Could not start Google sign-in';
      gBtn.disabled = false;
    }
  });
}

boot();
