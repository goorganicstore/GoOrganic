import {
  getValidAccessToken,
  fetchOwnProfile,
  signInWithPassword,
  signInWithGoogle,
  handleOAuthCallback,
  signOutSession,
  isLocalDevHost,
  isDevAdminActive,
  signInDevAdmin
} from '../shared/lib/supabase-client.js';

const USER_KEY = 'goorganic-user';
const ADMIN_SESSION_KEY = 'goorganic-admin-session';

export { isLocalDevHost };

export function isAdminSubdomain() {
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'admin.localhost' || host.startsWith('admin.');
}

export function getStorefrontOrigin() {
  const { protocol, host, hostname, port } = window.location;
  const stripped = hostname.replace(/^(?:admin|shop|store|delivery|www)\./i, '');
  if (stripped && stripped !== hostname) {
    const portSuffix = port ? `:${port}` : '';
    return `${protocol}//${stripped}${portSuffix}`;
  }
  return `${protocol}//${host}`;
}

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
 * Authenticates admin against Supabase Auth and enforces profiles.role === 'admin',
 * or activates localhost-only dev admin login when email is "dev".
 * @param {{ email: string, password?: string }} credentials
 */
export async function signInAdmin({ email, password }) {
  const cleanEmail = String(email || '').trim();
  if (cleanEmail.toLowerCase() === 'dev') {
    return signInDevAdmin();
  }
  const profile = await signInWithPassword({ email: cleanEmail, password });
  if (!profile || profile.role !== 'admin') {
    await signOutSession();
    throw new Error('This account does not have admin privileges (profiles.role must be "admin").');
  }
  return profile;
}

export async function signInAdminWithGoogle() {
  await signInWithGoogle({
    redirectTo: `${window.location.origin}${window.location.pathname}`
  });
}

export async function signOutAdmin() {
  await signOutSession();
}

/**
 * Verifies live Supabase JWT (or localhost dev admin session) and confirms role === 'admin'.
 */
export async function guardAdminRoute() {
  try {
    await handleOAuthCallback();
  } catch (err) {
    return {
      allowed: false,
      reason: err.message || 'Google sign-in failed. Please try again.'
    };
  }

  const token = await getValidAccessToken().catch(() => null);
  if (!token) {
    if (isDevAdminActive()) {
      const devAdmin = readSessionUser() || {
        id: 'dev-local-admin',
        name: 'Dev Admin',
        fullName: 'Dev Admin',
        email: 'dev@localhost',
        role: 'admin',
        isDev: true
      };
      return { allowed: true, user: devAdmin };
    }
    return {
      allowed: false,
      reason: isAdminSubdomain()
        ? 'Sign in with your GoOrganic admin account to access operations.'
        : 'Sign in with an admin account to access the dashboard.'
    };
  }

  const profile = await fetchOwnProfile().catch(() => null);
  if (!profile || !profile.email) {
    return {
      allowed: false,
      reason: 'Could not verify your Supabase profile. Please sign in again.'
    };
  }

  if (profile.role !== 'admin') {
    return {
      allowed: false,
      isCustomerSession: true,
      reason: `Signed in as ${profile.email} (customer). Switch to an account with role "admin" to continue.`
    };
  }

  return { allowed: true, user: profile };
}
