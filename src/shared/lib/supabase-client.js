const SESSION_KEY = 'goorganic-supabase-session';
const USER_KEY = 'goorganic-user';
const ADMIN_SESSION_KEY = 'goorganic-admin-session';
const DEV_SESSION_KEY = 'goorganic-dev-session';
const ADMIN_DEV_SESSION_KEY = 'goorganic-admin-dev-session';
const PKCE_VERIFIER_KEY = 'goorganic-pkce-verifier';

export function isLocalDevHost() {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

export function resolveCanonicalAuthOrigin() {
  if (typeof window === 'undefined') return 'https://goorganic.co.in';
  const host = (window.location.hostname || '').toLowerCase();
  if (host === 'admin.goorganic.co.in') return 'https://admin.goorganic.co.in';
  if (
    host === 'goorganic.co.in' ||
    host === 'www.goorganic.co.in' ||
    host === 'shop.goorganic.co.in' ||
    host === 'store.goorganic.co.in' ||
    host === 'delivery.goorganic.co.in'
  ) {
    return 'https://goorganic.co.in';
  }
  return window.location.origin;
}

export function isDevUserActive() {
  if (!isLocalDevHost()) return false;
  try {
    if (localStorage.getItem(DEV_SESSION_KEY) !== '1') return false;
    const raw = localStorage.getItem(USER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Boolean(parsed && parsed.isDev === true);
  } catch {
    return false;
  }
}

export function isDevAdminActive() {
  if (!isLocalDevHost()) return false;
  try {
    if (localStorage.getItem(ADMIN_DEV_SESSION_KEY) !== '1') return false;
    const raw = localStorage.getItem(ADMIN_SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Boolean(parsed && parsed.isDev === true && parsed.role === 'admin');
  } catch {
    return false;
  }
}

export function signInDev({ name } = {}) {
  if (!isLocalDevHost()) {
    throw new Error('Dev login is only enabled on localhost.');
  }
  writeSession(null);
  const displayName = (name && String(name).trim()) || 'Dev User';
  const devUser = {
    id: 'dev-local-user',
    name: displayName,
    fullName: displayName,
    email: 'dev@localhost',
    phone: '+91 90000 00000',
    role: 'customer',
    isDev: true
  };
  localStorage.setItem(DEV_SESSION_KEY, '1');
  writeLocalUser(devUser);
  return devUser;
}

export function signInDevAdmin({ name } = {}) {
  if (!isLocalDevHost()) {
    throw new Error('Admin dev login is only enabled on localhost.');
  }
  writeSession(null);
  const displayName = (name && String(name).trim()) || 'Dev Admin';
  const devAdmin = {
    id: 'dev-local-admin',
    name: displayName,
    fullName: displayName,
    email: 'dev@localhost',
    phone: '',
    role: 'admin',
    isDev: true
  };
  localStorage.setItem(ADMIN_DEV_SESSION_KEY, '1');
  writeLocalUser(devAdmin);
  return devAdmin;
}

export async function getAdminAccessToken() {
  const token = await getValidAccessToken().catch(() => null);
  if (token) return token;
  if (isDevAdminActive()) return 'dev-local-admin';
  return null;
}

let _publicConfigPromise = null;
let _refreshPromise = null;

export async function getPublicConfig() {
  if (!_publicConfigPromise) {
    _publicConfigPromise = fetch('/api/public-config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { configured: false }))
      .catch(() => ({ configured: false }));
  }
  return _publicConfigPromise;
}

export function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function writeLocalUser(user) {
  if (!user) {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(DEV_SESSION_KEY);
    localStorage.removeItem(ADMIN_DEV_SESSION_KEY);
    return;
  }
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  if (user.role === 'admin') {
    localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(ADMIN_SESSION_KEY);
  }
}

function buildSessionPayload(authData) {
  const expiresIn = Number(authData.expires_in || 3600);
  return {
    access_token: authData.access_token,
    refresh_token: authData.refresh_token,
    expires_at: Date.now() + expiresIn * 1000,
    user: authData.user || null
  };
}

export async function getValidAccessToken() {
  const session = readSession();
  if (!session || !session.access_token) return null;

  // Refresh if token expires within 60 seconds
  if (session.expires_at && Date.now() > session.expires_at - 60_000 && session.refresh_token) {
    if (!_refreshPromise) {
      _refreshPromise = refreshSession(session.refresh_token).finally(() => {
        _refreshPromise = null;
      });
    }
    const refreshed = await _refreshPromise;
    return refreshed ? refreshed.access_token : null;
  }

  return session.access_token;
}

async function refreshSession(refreshToken) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) return null;
  try {
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refresh_token: refreshToken })
    });
    if (!res.ok) {
      writeSession(null);
      writeLocalUser(null);
      return null;
    }
    const data = await res.json();
    const next = buildSessionPayload(data);
    writeSession(next);
    return next;
  } catch {
    return null;
  }
}

export async function supaRest(tableOrPath, options = {}) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to .env.');
  }

  const { method = 'GET', query = {}, body, prefer, requireAuth = false } = options;
  const token = await getValidAccessToken();
  if (requireAuth && !token) {
    throw new Error('Please sign in to continue.');
  }

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const queryStr = qs.toString();
  const target = `${cfg.supabaseUrl}/rest/v1/${tableOrPath.replace(/^\/+/, '')}${queryStr ? `?${queryStr}` : ''}`;

  const headers = {
    apikey: cfg.supabasePublishableKey,
    Authorization: `Bearer ${token || cfg.supabasePublishableKey}`,
    Accept: 'application/json'
  };
  if (prefer) headers.Prefer = prefer;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(target, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.error || data.hint)) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function fetchOwnProfile() {
  const session = readSession();
  const token = await getValidAccessToken();
  if (!session || !session.user || !token) return null;

  let rows = null;
  let fetchFailed = false;
  try {
    rows = await supaRest('profiles', {
      query: { select: 'id,full_name,email,phone,role', id: `eq.${session.user.id}` },
      requireAuth: true
    });
  } catch {
    fetchFailed = true;
    rows = [];
  }

  let cachedUser = null;
  try {
    const rawCached = localStorage.getItem(USER_KEY);
    const parsedCached = rawCached ? JSON.parse(rawCached) : null;
    if (parsedCached && parsedCached.id === session.user.id) cachedUser = parsedCached;
  } catch { /* ignore */ }

  const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
  const userObj = {
    id: session.user.id,
    name: (row && row.full_name) || session.user.user_metadata?.full_name || (cachedUser && cachedUser.name) || session.user.email?.split('@')[0] || 'Member',
    email: (row && row.email) || session.user.email || (cachedUser && cachedUser.email) || '',
    phone: (row && row.phone) || session.user.user_metadata?.phone || (fetchFailed && cachedUser && cachedUser.phone) || '',
    role: (row && row.role) || (cachedUser && cachedUser.role) || 'customer'
  };
  writeLocalUser(userObj);
  return userObj;
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateCodeVerifier() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function computeCodeChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

export async function signInWithGoogle({ redirectTo } = {}) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.');
  }

  // Verify Google provider is enabled before navigating away from the app
  const settingsRes = await fetch(`${cfg.supabaseUrl}/auth/v1/settings`, {
    headers: { apikey: cfg.supabasePublishableKey }
  }).catch(() => null);
  if (settingsRes && settingsRes.ok) {
    const settings = await settingsRes.json().catch(() => null);
    if (settings && settings.external && settings.external.google === false) {
      throw new Error('Google sign-in is not enabled in Supabase yet. Enable Google under Authentication → Providers in your Supabase Dashboard.');
    }
  }

  const targetRedirect = redirectTo || `${window.location.origin}${window.location.pathname}`;
  const verifier = generateCodeVerifier();
  try {
    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    localStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  } catch {
    // Ignore storage quota issues
  }

  const challenge = await computeCodeChallenge(verifier);
  const authUrl =
    `${cfg.supabaseUrl}/auth/v1/authorize` +
    `?provider=google` +
    `&redirect_to=${encodeURIComponent(targetRedirect)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=s256` +
    `&prompt=select_account`;

  window.location.assign(authUrl);
}

export async function handleOAuthCallback() {
  const url = new URL(window.location.href);
  const searchParams = url.searchParams;
  const rawHash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(rawHash.includes('=') ? rawHash : '');
  const callbackType = String(searchParams.get('type') || hashParams.get('type') || '').toLowerCase();

  const oauthError = searchParams.get('error_description') || searchParams.get('error')
    || hashParams.get('error_description') || hashParams.get('error');

  if (oauthError) {
    url.searchParams.delete('error');
    url.searchParams.delete('error_code');
    url.searchParams.delete('error_description');
    if (hashParams.has('error') || hashParams.has('error_description')) url.hash = '#login';
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    throw new Error(oauthError);
  }

  const tokenHash = searchParams.get('token_hash');
  if (tokenHash && callbackType) {
    const cfg = await getPublicConfig();
    if (!cfg.configured) throw new Error('Supabase is not configured.');
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ token_hash: tokenHash, type: callbackType })
    });
    const data = await res.json().catch(() => ({}));
    url.searchParams.delete('token_hash');
    url.searchParams.delete('type');
    window.history.replaceState(null, '', url.pathname + url.search + (callbackType === 'recovery' ? '#login' : url.hash));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.msg || data.error || 'Verification link expired or invalid');
    }
    writeSession(buildSessionPayload(data));
    const user = await fetchOwnProfile();
    return { handled: true, user, type: callbackType };
  }

  const code = searchParams.get('code');
  if (code) {
    const cfg = await getPublicConfig();
    if (!cfg.configured) throw new Error('Supabase is not configured.');

    const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY) || localStorage.getItem(PKCE_VERIFIER_KEY) || '';
    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    localStorage.removeItem(PKCE_VERIFIER_KEY);

    if (!verifier) {
      url.searchParams.delete('code');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      throw new Error('Google sign-in session expired or switched domains. Please click Continue with Google again.');
    }

    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier })
    });

    const data = await res.json().catch(() => ({}));
    url.searchParams.delete('code');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);

    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.msg || data.error || 'Google sign-in could not be completed');
    }

    if (!data.user) {
      const userRes = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: cfg.supabasePublishableKey,
          Authorization: `Bearer ${data.access_token}`
        }
      }).catch(() => null);
      if (userRes && userRes.ok) {
        data.user = await userRes.json().catch(() => null);
      }
    }

    writeSession(buildSessionPayload(data));
    const user = await fetchOwnProfile();
    return { handled: true, user, type: callbackType || 'oauth' };
  }

  const accessToken = hashParams.get('access_token');
  if (accessToken) {
    const cfg = await getPublicConfig();
    if (!cfg.configured) throw new Error('Supabase is not configured.');

    const userRes = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: cfg.supabasePublishableKey,
        Authorization: `Bearer ${accessToken}`
      }
    });
    const authUser = userRes.ok ? await userRes.json().catch(() => null) : null;
    window.history.replaceState(null, '', url.pathname + url.search + (callbackType === 'recovery' ? '#login' : ''));

    if (!authUser || !authUser.id) {
      throw new Error('Could not verify account session with Supabase');
    }

    writeSession(buildSessionPayload({
      access_token: accessToken,
      refresh_token: hashParams.get('refresh_token') || '',
      expires_in: Number(hashParams.get('expires_in') || 3600),
      user: authUser
    }));
    const user = await fetchOwnProfile();
    return { handled: true, user, type: callbackType || 'oauth' };
  }

  return { handled: false, user: null, type: null };
}

export async function signInWithPassword({ email, identifier, password }) {
  const loginId = String(identifier || email || '').trim();
  if (!loginId || !password) {
    throw new Error('Please enter your email or mobile number and password.');
  }

  // Primary server route supports both Email and Mobile Number login securely
  try {
    const serverRes = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identifier: loginId, password })
    });
    if (serverRes.status !== 404 && serverRes.status !== 503) {
      const serverData = await serverRes.json().catch(() => ({}));
      if (!serverRes.ok || !serverData.session?.access_token) {
        throw new Error(serverData.error || 'Invalid email/mobile number or password');
      }
      writeSession(buildSessionPayload(serverData.session));
      const profile = serverData.user || await fetchOwnProfile();
      if (profile) writeLocalUser(profile);
      return profile;
    }
  } catch (err) {
    if (err && /Invalid|required|valid/i.test(err.message || '')) {
      throw err;
    }
    // Fall back to direct Supabase password sign-in when backend secret key is not mounted
  }

  if (!loginId.includes('@')) {
    throw new Error('Mobile number login requires the backend auth route. Please sign in with email or configure SUPABASE_SECRET_KEY.');
  }

  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.');
  }

  const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: cfg.supabasePublishableKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email: loginId, password })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error_description || data.msg || data.error || 'Invalid email or password');
  }

  writeSession(buildSessionPayload(data));
  const profile = await fetchOwnProfile();
  return profile;
}

export async function signUpWithEmail({ name, email, password, phone }) {
  // Primary server registration enforces compulsory unique phone and bypasses Supabase's 2/hr built-in SMTP limit
  try {
    const serverRes = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name, email, password, phone })
    });
    if (serverRes.status !== 404 && serverRes.status !== 503) {
      const serverData = await serverRes.json().catch(() => ({}));
      if (!serverRes.ok) {
        throw new Error(serverData.error || 'Could not create account');
      }
      if (serverData.session?.access_token) {
        writeSession(buildSessionPayload(serverData.session));
        const profile = serverData.user || await fetchOwnProfile();
        if (profile) writeLocalUser(profile);
        return { requiresEmailConfirmation: false, alreadyExists: false, user: profile };
      }
      return { requiresEmailConfirmation: false, alreadyExists: false, user: serverData.user || null };
    }
  } catch (err) {
    if (err && !/Failed to fetch|NetworkError|Load failed/i.test(err.message || '')) {
      throw err;
    }
  }

  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.');
  }

  const redirectTo = typeof window !== 'undefined' ? `${resolveCanonicalAuthOrigin()}/#login` : undefined;
  const endpoint = new URL(`${cfg.supabaseUrl}/auth/v1/signup`);
  if (redirectTo) endpoint.searchParams.set('redirect_to', redirectTo);

  const res = await fetch(endpoint.toString(), {
    method: 'POST',
    headers: {
      apikey: cfg.supabasePublishableKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      email,
      password,
      data: { full_name: name, phone }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 429 || data.error_code === 'over_email_send_rate_limit') {
      throw new Error('Signup email limit reached temporarily (default SMTP allows 2/hour). Please try again shortly or enable custom SMTP in Supabase.');
    }
    throw new Error(data.error_description || data.msg || data.error || 'Could not create account');
  }

  // Supabase returns identities: [] when an email is already registered (if autoconfirm is off)
  const identities = data.user ? data.user.identities : data.identities;
  if (Array.isArray(identities) && identities.length === 0) {
    return { requiresEmailConfirmation: false, alreadyExists: true, user: null };
  }

  if (data.access_token) {
    writeSession(buildSessionPayload(data));
    const profile = await fetchOwnProfile();
    return { requiresEmailConfirmation: false, alreadyExists: false, user: profile };
  }

  return { requiresEmailConfirmation: true, alreadyExists: false, user: null };
}

export async function resendSignupConfirmation(email) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured.');
  }
  const emailRedirectTo = typeof window !== 'undefined' ? `${resolveCanonicalAuthOrigin()}/#login` : undefined;
  const res = await fetch(`${cfg.supabaseUrl}/auth/v1/resend`, {
    method: 'POST',
    headers: {
      apikey: cfg.supabasePublishableKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      type: 'signup',
      email,
      ...(emailRedirectTo ? { options: { emailRedirectTo } } : {})
    })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 429 || data.error_code === 'over_email_send_rate_limit') {
      throw new Error('Too many emails sent right now — please wait a few minutes and try again.');
    }
    throw new Error(data.msg || data.error || 'Could not resend confirmation email');
  }
  return true;
}

export async function updateOwnPassword(newPassword) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) throw new Error('Supabase is not configured.');
  const token = await getValidAccessToken();
  if (!token) throw new Error('Recovery session expired. Please request a new reset link.');
  const res = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: cfg.supabasePublishableKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ password: newPassword })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error_description || data.msg || data.error || 'Could not update password');
  }
  return fetchOwnProfile();
}

export async function signOutSession() {
  const cfg = await getPublicConfig();
  const token = await getValidAccessToken().catch(() => null);
  if (cfg.configured && token) {
    await fetch(`${cfg.supabaseUrl}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabasePublishableKey,
        Authorization: `Bearer ${token}`
      }
    }).catch(() => { });
  }
  writeSession(null);
  writeLocalUser(null);
  try {
    ['goorganic-orders', 'goo-addresses', 'goo-notif-prefs', 'goorganic-site-config', 'goorganic-cart', 'goorganic-wishlist'].forEach((k) => {
      localStorage.removeItem(k);
    });
  } catch {
    // Ignore storage cleanup errors
  }
}

export async function requestPasswordRecovery(email) {
  const cfg = await getPublicConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured.');
  }
  const endpoint = new URL(`${cfg.supabaseUrl}/auth/v1/recover`);
  if (typeof window !== 'undefined') {
    endpoint.searchParams.set('redirect_to', `${resolveCanonicalAuthOrigin()}/#login`);
  }
  const res = await fetch(endpoint.toString(), {
    method: 'POST',
    headers: {
      apikey: cfg.supabasePublishableKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 429 || data.error_code === 'over_email_send_rate_limit') {
      throw new Error('Password reset email limit reached temporarily — please wait a few minutes and try again.');
    }
    throw new Error(data.msg || data.error || 'Could not send password recovery email');
  }
  return true;
}

export async function fetchPublicCatalog() {
  try {
    const res = await fetch('/api/catalog');
    const data = await res.json().catch(() => ({ categories: [], products: [] }));
    if (res.ok && Array.isArray(data.products)) {
      return {
        categories: Array.isArray(data.categories) ? data.categories : [],
        products: data.products
      };
    }
  } catch {
    // Fallback to direct Supabase PostgREST read with publishable key if /api is unmounted
  }

  try {
    const [catRows, prodRows] = await Promise.all([
      supaRest('categories', {
        query: {
          select: '*',
          is_active: 'eq.true',
          order: 'sort_order.asc,name.asc'
        }
      }),
      supaRest('products', {
        query: {
          select: 'id,category_id,name,description,unit,price_inr,original_price_inr,stock_qty,low_stock_threshold,in_stock,tag,image_url,is_featured,is_bestseller,is_new,is_traditional,is_active',
          is_active: 'eq.true',
          order: 'created_at.desc'
        }
      })
    ]);
    const categories = (Array.isArray(catRows) ? catRows : []).map((row) => ({
      id: row.id,
      name: row.name,
      desc: row.description || '',
      img: row.image_url || '',
      color: row.accent_color || '#36A968',
      sortOrder: Number(row.sort_order || 0),
      isActive: row.is_active !== false,
      parentId: row.parent_id || null
    }));
    const catMap = new Map(categories.map((c) => [c.id, c.name]));
    const products = (Array.isArray(prodRows) ? prodRows : []).map((row) => ({
      id: row.id,
      name: row.name,
      categoryId: row.category_id,
      categoryName: catMap.get(row.category_id) || row.category_id || '',
      price: Number(row.price_inr),
      originalPrice: row.original_price_inr != null ? Number(row.original_price_inr) : null,
      unit: row.unit || '',
      tag: row.tag || '',
      img: row.image_url || '',
      desc: row.description || '',
      stockQty: Number(row.stock_qty ?? 0),
      lowStockThreshold: Number(row.low_stock_threshold ?? 10),
      inStock: row.in_stock !== false && Number(row.stock_qty ?? 0) > 0,
      isFeatured: Boolean(row.is_featured),
      isBestseller: Boolean(row.is_bestseller),
      isNew: Boolean(row.is_new),
      isTraditional: Boolean(row.is_traditional),
      isActive: row.is_active !== false
    }));
    return { categories, products };
  } catch {
    return { categories: [], products: [] };
  }
}

export function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  let ten = '';
  if (/^(?:91)?([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else if (/^0([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else {
    return null;
  }
  if (/^([6-9])\1{9}$/.test(ten)) return null;
  return `+91${ten}`;
}

export async function updateOwnProfile({ name, phone }) {
  if (phone != null) {
    const trimmedPhone = String(phone).trim();
    if (!trimmedPhone) {
      throw new Error('Mobile number is required. Please enter a valid 10-digit Indian mobile number.');
    }
    const normalized = normalizeIndianPhone(trimmedPhone);
    if (!normalized) {
      throw new Error('Please enter a valid 10-digit Indian mobile number (starting with 6–9).');
    }
    phone = normalized;
  }
  if (isDevUserActive()) {
    const raw = localStorage.getItem(USER_KEY);
    const current = raw ? JSON.parse(raw) : { id: 'dev-local-user', email: 'dev@localhost', role: 'customer', isDev: true };
    const updated = {
      ...current,
      name: (name && String(name).trim()) || current.name || 'Dev User',
      fullName: (name && String(name).trim()) || current.fullName || 'Dev User',
      phone: phone != null ? String(phone).trim() : current.phone
    };
    writeLocalUser(updated);
    return updated;
  }
  const session = readSession();
  if (!session || !session.user) throw new Error('Not signed in');
  const patchBody = {};
  if (name != null && String(name).trim()) {
    patchBody.full_name = String(name).trim();
  }
  if (phone != null && String(phone).trim() !== '') {
    const normalized = normalizeIndianPhone(phone);
    if (!normalized) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    patchBody.phone = normalized;
  }
  try {
    const patched = await supaRest('profiles', {
      method: 'PATCH',
      query: { id: `eq.${session.user.id}` },
      prefer: 'return=representation',
      body: patchBody,
      requireAuth: true
    });
    if (!Array.isArray(patched) || patched.length === 0) {
      await supaRest('profiles', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          id: session.user.id,
          email: session.user.email || '',
          ...patchBody
        },
        requireAuth: true
      });
    }
    session.user.user_metadata = {
      ...(session.user.user_metadata || {}),
      ...(patchBody.full_name ? { full_name: patchBody.full_name } : {}),
      ...(patchBody.phone ? { phone: patchBody.phone } : {})
    };
    writeSession(session);
  } catch (err) {
    if (/duplicate|unique|23505|idx_profiles_phone_unique/i.test(err.message || '')) {
      throw new Error('This mobile number is already linked to another account.');
    }
    throw err;
  }
  return fetchOwnProfile();
}

export async function fetchAddresses() {
  const session = readSession();
  if (!session || !session.user) return [];
  const rows = await supaRest('addresses', {
    query: {
      select: 'id,label,recipient_name,phone,line1,line2,city,state,pincode,is_default',
      user_id: `eq.${session.user.id}`,
      order: 'created_at.desc'
    },
    requireAuth: true
  });
  return Array.isArray(rows) ? rows : [];
}

export async function createAddress(addr) {
  const session = readSession();
  if (!session || !session.user) throw new Error('Not signed in');
  const existing = await fetchAddresses().catch(() => []);
  if (existing.length >= 2) {
    throw new Error('You can save up to 2 addresses. Remove one first to add a new address.');
  }
  if (!addr.phone || !String(addr.phone).trim()) {
    throw new Error('Mobile number is required for delivery address.');
  }
  const normalizedPhone = normalizeIndianPhone(addr.phone);
  if (!normalizedPhone) {
    throw new Error('Please enter a valid 10-digit Indian mobile number (starting with 6–9).');
  }
  const rows = await supaRest('addresses', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      user_id: session.user.id,
      label: addr.label || 'Home',
      recipient_name: addr.recipientName || '',
      phone: normalizedPhone,
      line1: addr.line1,
      line2: addr.line2 || '',
      city: addr.city || 'Chennai',
      state: addr.state || 'Tamil Nadu',
      pincode: addr.pincode
    },
    requireAuth: true
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export async function updateAddress(id, addr) {
  if (!addr.phone || !String(addr.phone).trim()) {
    throw new Error('Mobile number is required for delivery address.');
  }
  const normalizedPhone = normalizeIndianPhone(addr.phone);
  if (!normalizedPhone) {
    throw new Error('Please enter a valid 10-digit Indian mobile number (starting with 6–9).');
  }
  const rows = await supaRest('addresses', {
    method: 'PATCH',
    query: { id: `eq.${id}` },
    prefer: 'return=representation',
    body: {
      label: addr.label || 'Home',
      recipient_name: addr.recipientName || '',
      phone: normalizedPhone,
      line1: addr.line1,
      line2: addr.line2 || '',
      city: addr.city || 'Chennai',
      state: addr.state || 'Tamil Nadu',
      pincode: addr.pincode
    },
    requireAuth: true
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export async function deleteAddress(id) {
  await supaRest('addresses', {
    method: 'DELETE',
    query: { id: `eq.${id}` },
    requireAuth: true
  });
}

export async function fetchNotificationPrefs() {
  const session = readSession();
  if (!session || !session.user) return { order: true, offers: true, newsletter: false };
  const rows = await supaRest('notification_preferences', {
    query: {
      select: 'order_updates,offers,newsletter',
      user_id: `eq.${session.user.id}`
    },
    requireAuth: true
  }).catch(() => []);
  const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!row) return { order: true, offers: true, newsletter: false };
  return {
    order: row.order_updates !== false,
    offers: row.offers !== false,
    newsletter: Boolean(row.newsletter)
  };
}

export async function saveNotificationPrefs(prefs) {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('notification_preferences', {
    method: 'POST',
    query: { on_conflict: 'user_id' },
    prefer: 'resolution=merge-duplicates',
    body: {
      user_id: session.user.id,
      order_updates: Boolean(prefs.order),
      offers: Boolean(prefs.offers),
      newsletter: Boolean(prefs.newsletter)
    },
    requireAuth: true
  });
}

export async function fetchCartFromDb() {
  const session = readSession();
  if (!session || !session.user) return null;
  const rows = await supaRest('cart_items', {
    query: { select: 'product_id,quantity', user_id: `eq.${session.user.id}` },
    requireAuth: true
  }).catch(() => null);
  if (!Array.isArray(rows)) return null;
  const map = {};
  for (const row of rows) {
    if (row.product_id && row.quantity > 0) map[row.product_id] = Number(row.quantity);
  }
  return map;
}

export async function upsertCartItemDb(productId, quantity, note) {
  const session = readSession();
  if (!session || !session.user) return;
  if (quantity <= 0) {
    await removeCartItemDb(productId);
    return;
  }
  const body = {
    user_id: session.user.id,
    product_id: productId,
    quantity: Math.min(20, Math.max(1, Math.round(quantity)))
  };
  if (note !== undefined) body.note = String(note || '').slice(0, 300);

  await supaRest('cart_items', {
    method: 'POST',
    query: { on_conflict: 'user_id,product_id' },
    prefer: 'resolution=merge-duplicates',
    body,
    requireAuth: true
  }).catch(() => { });
}

export async function removeCartItemDb(productId) {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('cart_items', {
    method: 'DELETE',
    query: { user_id: `eq.${session.user.id}`, product_id: `eq.${productId}` },
    requireAuth: true
  }).catch(() => { });
}

export async function clearCartDb() {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('cart_items', {
    method: 'DELETE',
    query: { user_id: `eq.${session.user.id}` },
    requireAuth: true
  }).catch(() => { });
}

export async function fetchWishlistFromDb() {
  const session = readSession();
  if (!session || !session.user) return null;
  const rows = await supaRest('wishlist_items', {
    query: { select: 'product_id', user_id: `eq.${session.user.id}`, order: 'created_at.desc' },
    requireAuth: true
  }).catch(() => null);
  if (!Array.isArray(rows)) return null;
  return rows.map((r) => r.product_id).filter(Boolean);
}

export async function addWishlistDb(productId) {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('wishlist_items', {
    method: 'POST',
    query: { on_conflict: 'user_id,product_id' },
    prefer: 'resolution=ignore-duplicates',
    body: { user_id: session.user.id, product_id: productId },
    requireAuth: true
  }).catch(() => { });
}

export async function removeWishlistDb(productId) {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('wishlist_items', {
    method: 'DELETE',
    query: { user_id: `eq.${session.user.id}`, product_id: `eq.${productId}` },
    requireAuth: true
  }).catch(() => { });
}

export async function clearWishlistDb() {
  const session = readSession();
  if (!session || !session.user) return;
  await supaRest('wishlist_items', {
    method: 'DELETE',
    query: { user_id: `eq.${session.user.id}` },
    requireAuth: true
  }).catch(() => { });
}

/**
 * Merge guest local cart/wishlist items into Supabase on sign-in so
 * items added prior to authentication are preserved in Postgres.
 */
export async function syncGuestStateToDb({ localCart = {}, dbCart = null, localWishlist = [], dbWishlist = null } = {}) {
  const mergedCart = { ...(dbCart && typeof dbCart === 'object' ? dbCart : {}) };
  const mergedWishSet = new Set(Array.isArray(dbWishlist) ? dbWishlist : []);

  const session = readSession();
  if (!session || !session.user) {
    return {
      cart: dbCart !== null ? mergedCart : localCart,
      wishlist: Array.isArray(dbWishlist) ? Array.from(mergedWishSet) : localWishlist
    };
  }

  const cartTasks = [];
  for (const [productId, rawQty] of Object.entries(localCart || {})) {
    const qty = Math.min(20, Math.max(0, Math.round(Number(rawQty) || 0)));
    if (qty > 0 && !mergedCart[productId]) {
      mergedCart[productId] = qty;
      cartTasks.push(upsertCartItemDb(productId, qty));
    }
  }

  const wishTasks = [];
  for (const productId of (Array.isArray(localWishlist) ? localWishlist : [])) {
    if (productId && !mergedWishSet.has(productId)) {
      mergedWishSet.add(productId);
      wishTasks.push(addWishlistDb(productId));
    }
  }

  if (cartTasks.length || wishTasks.length) {
    await Promise.all([...cartTasks, ...wishTasks]).catch(() => {});
  }

  return {
    cart: mergedCart,
    wishlist: Array.from(mergedWishSet)
  };
}

export async function fetchMyOrders() {
  const token = await getValidAccessToken();
  if (!token) return [];
  const res = await fetch('/api/orders/my-orders', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    cache: 'no-store'
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({ orders: [] }));
  return Array.isArray(data.orders) ? data.orders : [];
}

export async function cancelMyOrder(orderId) {
  const token = await getValidAccessToken();
  if (!token) throw new Error('Please sign in to cancel an order.');
  const res = await fetch('/api/orders/cancel-order', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ orderId })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Could not cancel order (${res.status})`);
  }
  return data;
}

export async function createServerOrder(payload) {
  const token = await getValidAccessToken();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch('/api/checkout/create-order', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not place order');
  }
  return data;
}

export async function verifyServerPayment(payload) {
  const token = await getValidAccessToken();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch('/api/checkout/verify-payment', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not verify payment');
  }
  return data;
}

export async function cancelServerPayment(payload) {
  const token = await getValidAccessToken();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch('/api/checkout/cancel-payment', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not cancel pending payment');
  }
  return data;
}

export async function checkOrderPaymentStatus({ orderId, gatewayOrderId } = {}) {
  const token = await getValidAccessToken().catch(() => null);
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const qs = new URLSearchParams();
  if (orderId) qs.set('orderId', String(orderId));
  if (gatewayOrderId) qs.set('gatewayOrderId', String(gatewayOrderId));

  const res = await fetch(`/api/checkout/order-status?${qs.toString()}`, {
    method: 'GET',
    headers,
    cache: 'no-store'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not check payment status');
  }
  return data;
}

export async function requestCurrentGpsAddress() {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error(`GPS requires HTTPS or http://localhost (current origin: ${window.location.origin}).`);
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('GPS location is not supported by your browser.');
  }

  let permState = '';
  try {
    if (navigator.permissions && navigator.permissions.query) {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      permState = status.state || '';
    }
  } catch {
    // Ignore Permissions API unavailability
  }

  const pos = await new Promise((resolve, reject) => {
    let bestPos = null;
    let settled = false;
    let watchId = null;
    let hardTimer = null;
    let refineTimer = null;

    const cleanup = () => {
      if (watchId !== null) {
        try { navigator.geolocation.clearWatch(watchId); } catch { /* ignore */ }
        watchId = null;
      }
      if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
      if (refineTimer) { clearTimeout(refineTimer); refineTimer = null; }
    };

    const finishWith = (p) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(p);
    };

    const failWith = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const rawMsg = err && err.message ? String(err.message) : '';
      if (err && err.code === 1) {
        if (/permissions?\s*policy/i.test(rawMsg)) {
          reject(new Error('GPS is blocked by the running server Permissions-Policy header. Restart `npm run dev` and refresh the page.'));
        } else if (/secure origin/i.test(rawMsg)) {
          reject(new Error('GPS requires HTTPS or http://localhost.'));
        } else if (permState === 'granted') {
          reject(new Error(`Browser permission is allowed, but OS/server blocked GPS${rawMsg ? ` (${rawMsg})` : ''}. Restart npm run dev and ensure Windows Location Services is enabled.`));
        } else {
          reject(new Error(`Location permission denied${rawMsg ? ` (${rawMsg})` : ''}. Allow location in browser site settings & Windows Location settings, and restart npm run dev.`));
        }
      } else if (err && err.code === 3) {
        reject(new Error('GPS request timed out. Please try again or enter your address manually.'));
      } else {
        reject(new Error(`Unable to detect GPS location right now${rawMsg ? ` (${rawMsg})` : ''}.`));
      }
    };

    hardTimer = setTimeout(() => {
      if (bestPos) finishWith(bestPos);
      else failWith({ code: 3, message: 'Timed out waiting for high-accuracy GPS fix' });
    }, 12000);

    watchId = navigator.geolocation.watchPosition(
      (p) => {
        const acc = Number(p?.coords?.accuracy ?? Infinity);
        const bestAcc = Number(bestPos?.coords?.accuracy ?? Infinity);
        if (!bestPos || acc < bestAcc) {
          bestPos = p;
        }
        // Accept immediately when we get a true GPS lock (<= 25m)
        if (acc <= 25) {
          finishWith(bestPos);
          return;
        }
        // Otherwise wait up to 4s after first fix for satellites/Wi-Fi to refine accuracy
        if (!refineTimer) {
          refineTimer = setTimeout(() => {
            if (bestPos) finishWith(bestPos);
          }, 4000);
        }
      },
      (err) => {
        if (bestPos) finishWith(bestPos);
        else failWith(err);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });

  const lat = Number(pos.coords.latitude.toFixed(6));
  const lng = Number(pos.coords.longitude.toFixed(6));
  const accuracyMeters = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;

  const res = await fetch(
    `/api/location/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
    { headers: { Accept: 'application/json' }, cache: 'no-store' }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const err = new Error(data.error || `Located (${lat}, ${lng}), please type your street address and PIN code.`);
    err.coords = { lat, lng, accuracyMeters };
    throw err;
  }

  return {
    lat,
    lng,
    accuracyMeters,
    line1: data.line1 || '',
    city: data.city || '',
    state: data.state || '',
    pincode: data.pincode || '',
    fullAddress: data.fullAddress || data.line1 || '',
    displayName: data.displayName || ''
  };
}

let razorpaySdkPromise = null;

export function loadRazorpaySdk() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment'));
  }
  if (window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }
  if (!razorpaySdkPromise) {
    razorpaySdkPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.Razorpay), { once: true });
        existing.addEventListener('error', () => {
          razorpaySdkPromise = null;
          reject(new Error('Failed to load Razorpay Checkout'));
        }, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => {
        if (window.Razorpay) resolve(window.Razorpay);
        else {
          razorpaySdkPromise = null;
          reject(new Error('Razorpay Checkout failed to initialize'));
        }
      };
      script.onerror = () => {
        razorpaySdkPromise = null;
        reject(new Error('Could not load Razorpay Checkout. Please check your connection.'));
      };
      document.head.appendChild(script);
    });
  }
  return razorpaySdkPromise;
}

/**
 * Opens Razorpay Standard Checkout modal and verifies payment signature server-side.
 * Cancels & restores reserved stock only if dismissed/abandoned without completion.
 */
export async function openRazorpayCheckout({
  keyId,
  gatewayOrderId,
  orderId,
  amountPaise,
  name,
  email,
  contact,
  onGatewayOpen,
  onVerifying
}) {
  const RazorpayConstructor = await loadRazorpaySdk();
  return new Promise((resolve, reject) => {
    let settled = false;
    let lastFailure = '';

    const rzp = new RazorpayConstructor({
      key: keyId,
      amount: amountPaise,
      currency: 'INR',
      name: 'GoOrganic',
      description: `Order ${orderId}`,
      order_id: gatewayOrderId,
      prefill: {
        name: name || '',
        email: email || '',
        contact: contact || ''
      },
      notes: {
        order_id: orderId
      },
      theme: {
        color: '#089048'
      },
      handler: async (rpResponse) => {
        if (settled) return;
        settled = true;
        if (typeof onVerifying === 'function') onVerifying('Verifying your payment…');
        try {
          const verified = await verifyServerPayment({
            orderId,
            razorpay_order_id: rpResponse.razorpay_order_id,
            razorpay_payment_id: rpResponse.razorpay_payment_id,
            razorpay_signature: rpResponse.razorpay_signature
          });
          resolve(verified);
        } catch (verifyErr) {
          reject(verifyErr);
        }
      },
      modal: {
        ondismiss: async () => {
          if (settled) return;
          settled = true;
          if (typeof onVerifying === 'function') onVerifying('Cancelling incomplete payment…');
          await cancelServerPayment({
            orderId,
            gatewayOrderId,
            reason: lastFailure ? 'payment_failed' : 'dismissed'
          }).catch(() => {});
          const err = new Error(
            lastFailure || 'Payment cancelled. Your cart items have been kept.'
          );
          err.cancelled = !lastFailure;
          err.failed = Boolean(lastFailure);
          reject(err);
        }
      }
    });

    rzp.on('payment.failed', (resp) => {
      const desc = resp && resp.error && (resp.error.description || resp.error.reason);
      lastFailure = desc || 'Payment could not be completed';
    });

    if (typeof onGatewayOpen === 'function') onGatewayOpen();
    rzp.open();
  });
}

export async function submitSupportTicket(payload) {
  const token = await getValidAccessToken();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch('/api/support/tickets', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not submit support ticket');
  return data;
}

export async function fetchMySupportTickets() {
  const token = await getValidAccessToken();
  if (!token) return [];
  const res = await fetch('/api/support/tickets', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    cache: 'no-store'
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({ tickets: [] }));
  return Array.isArray(data.tickets) ? data.tickets : [];
}

export async function subscribeNewsletter(email) {
  const res = await fetch('/api/newsletter/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not subscribe');
  return data;
}

const backendApi = {
  getPublicConfig,
  isLocalDevHost,
  isDevUserActive,
  isDevAdminActive,
  signInDev,
  signInDevAdmin,
  readSession,
  getValidAccessToken,
  getAdminAccessToken,
  fetchOwnProfile,
  signInWithGoogle,
  handleOAuthCallback,
  signInWithPassword,
  signUpWithEmail,
  resendSignupConfirmation,
  updateOwnPassword,
  signOutSession,
  requestPasswordRecovery,
  fetchPublicCatalog,
  normalizeIndianPhone,
  updateOwnProfile,
  fetchAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  fetchNotificationPrefs,
  saveNotificationPrefs,
  fetchCartFromDb,
  upsertCartItemDb,
  removeCartItemDb,
  clearCartDb,
  fetchWishlistFromDb,
  addWishlistDb,
  removeWishlistDb,
  clearWishlistDb,
  syncGuestStateToDb,
  fetchMyOrders,
  cancelMyOrder,
  createServerOrder,
  verifyServerPayment,
  cancelServerPayment,
  checkOrderPaymentStatus,
  requestCurrentGpsAddress,
  loadRazorpaySdk,
  openRazorpayCheckout,
  submitSupportTicket,
  fetchMySupportTickets,
  subscribeNewsletter
};

if (typeof window !== 'undefined') {
  window.GoOrganicBackend = backendApi;
  window.dispatchEvent(new CustomEvent('goorganic:backend-ready', { detail: backendApi }));
}

export default backendApi;
