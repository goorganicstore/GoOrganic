import { sanitizeLine } from '../shared/lib/sanitize.js';

const USER_KEY = 'goorganic-user';
const ADMIN_SESSION_KEY = 'goorganic-admin-session';

/**
 * Returns true when the dashboard is served from an `admin.*` subdomain
 * (e.g. `admin.goorganic.in`, `admin.localhost`, `admin.127.0.0.1.nip.io`).
 */
export function isAdminSubdomain() {
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'admin.localhost' || host.startsWith('admin.');
}

/**
 * Computes the main storefront origin from the current location.
 * Strips the leading `admin.` label when running on the admin subdomain.
 */
export function getStorefrontOrigin() {
  const { protocol, host, hostname, port } = window.location;
  if (isAdminSubdomain()) {
    const baseHostname = hostname.replace(/^admin\./i, '');
    const portSuffix = port ? `:${port}` : '';
    return `${protocol}//${baseHostname}${portSuffix}`;
  }
  return `${protocol}//${host}`;
}

/** @returns {import('../shared/types/domain.js').User | null} */
export function readSessionUser() {
  for (const key of [ADMIN_SESSION_KEY, USER_KEY]) {
    try {
      const user = JSON.parse(localStorage.getItem(key) || 'null');
      if (user && typeof user === 'object' && user.email) {
        return user;
      }
    } catch {
      // Ignore malformed storage entry
    }
  }
  return null;
}

/**
 * Stores an admin session on the current origin (important for `admin.*` subdomain,
 * since `localStorage` is not shared across subdomains).
 * @param {{ name?: string, email: string }} credentials
 * @returns {import('../shared/types/domain.js').User}
 */
export function signInAdmin({ name, email }) {
  const cleanEmail = sanitizeLine(email, 120).toLowerCase();
  const fallbackName = cleanEmail.split('@')[0] || 'Admin';
  const cleanName = sanitizeLine(name, 80) || fallbackName;

  /** @type {import('../shared/types/domain.js').User} */
  const adminUser = {
    name: cleanName,
    email: cleanEmail,
    role: 'admin'
  };

  localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(adminUser));
  localStorage.setItem(USER_KEY, JSON.stringify(adminUser));
  return adminUser;
}

/** Clears admin session from the current origin. */
export function signOutAdmin() {
  localStorage.removeItem(ADMIN_SESSION_KEY);
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
    if (user && user.role === 'admin') {
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    localStorage.removeItem(USER_KEY);
  }
}

/**
 * Admin pages render only when the stored session has role === 'admin'.
 * Customer sessions from the intro login stay role-less and are refused.
 */
export function guardAdminRoute() {
  const user = readSessionUser();
  if (!user || !user.email) {
    return {
      allowed: false,
      reason: isAdminSubdomain()
        ? 'Sign in with your GoOrganic admin account to access operations.'
        : 'Sign in with an admin account to access the dashboard.'
    };
  }
  if (user.role !== 'admin') {
    return {
      allowed: false,
      isCustomerSession: true,
      reason: `Signed in as ${user.email} (customer). Switch to an account with role "admin" to continue.`
    };
  }
  return { allowed: true, user };
}
