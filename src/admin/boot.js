import {
  guardAdminRoute,
  isAdminSubdomain,
  getStorefrontOrigin,
  signInAdmin,
  signOutAdmin
} from './admin-route-guard.js';

const root = document.getElementById('app');

async function boot() {
  const decision = guardAdminRoute();

  if (!decision.allowed) {
    renderAdminLogin(decision);
    return;
  }

  const { mountAdminDashboard } = await import('./admin-dashboard.js');
  mountAdminDashboard(root, decision.user, {
    onSignOut: () => {
      signOutAdmin();
      boot();
    }
  });
}

function renderAdminLogin(decision) {
  const storefrontUrl = `${getStorefrontOrigin()}/home`;
  const hostLabel = window.location.host || 'admin.goorganic.in';
  const subdomainActive = isAdminSubdomain();

  root.innerHTML = `
    <div class="admin-auth-shell">
      <div class="admin-auth-card">
        <div class="admin-auth-top">
          <div class="brand">
            <span class="brand-mark">g<span>o</span></span>
            <span class="brand-name">goorganic<small>ADMIN PORTAL</small></span>
          </div>
          <span class="admin-host-pill ${subdomainActive ? 'is-subdomain' : ''}" id="hostPill"></span>
        </div>

        <h1>Operations &amp; Store Admin</h1>
        <p class="admin-auth-subtitle" id="authReason"></p>

        <form class="admin-auth-form" id="adminLoginForm">
          <label class="admin-field">
            <span>Admin Name</span>
            <input type="text" name="name" placeholder="e.g. Store Manager" maxlength="80" autocomplete="name">
          </label>
          <label class="admin-field">
            <span>Work Email</span>
            <input type="email" name="email" placeholder="admin@goorganic.in" required maxlength="120" autocomplete="email">
          </label>
          <button type="submit" class="admin-btn admin-btn-primary admin-btn-full">
            Sign in to Admin Dashboard
          </button>
        </form>

        <div class="admin-auth-divider"><span>or</span></div>

        <button type="button" class="admin-btn admin-btn-secondary admin-btn-full" id="demoAdminBtn">
          Continue as Demo Admin (admin@goorganic.in)
        </button>

        <div class="admin-auth-footer">
          <a id="storefrontLink" rel="noopener">← Back to GoOrganic Storefront</a>
          <span class="admin-auth-note">
            ${subdomainActive
              ? 'Subdomain origin detected. Session is scoped to this admin host.'
              : 'Tip: Access via admin.localhost:3000 (dev) or admin.goorganic.in (prod).'}
          </span>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#hostPill').textContent = subdomainActive ? `Subdomain · ${hostLabel}` : `Path · ${hostLabel}`;
  root.querySelector('#authReason').textContent = decision.reason;
  root.querySelector('#storefrontLink').href = storefrontUrl;

  root.querySelector('#adminLoginForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const email = String(formData.get('email') || '').trim();
    const name = String(formData.get('name') || '').trim();
    if (!email) return;
    signInAdmin({ name, email });
    boot();
  });

  root.querySelector('#demoAdminBtn').addEventListener('click', () => {
    signInAdmin({ name: 'GoOrganic Admin', email: 'admin@goorganic.in' });
    boot();
  });
}

boot();
