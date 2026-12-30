import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { getSupabaseConfig, supabaseRest } from '../../supabase.js';
import { buildPhoneLookupCandidates } from '../../validate.js';
import { enforceRateLimit } from '../../rate-limit.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/auth/login
 * Authenticates a customer using either their Email OR registered Mobile Number + password.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  if (!enforceRateLimit(req, res, { scope: 'auth-login', limit: 20, windowMs: 5 * 60_000 })) return;

  const cfg = getSupabaseConfig();
  if (!cfg.hasAdmin || !cfg.hasPublic) {
    return sendJson(res, 503, { error: 'Auth service is not configured on the server' });
  }

  try {
    const body = await readJson(req);
    const identifier = String(body?.identifier || body?.email || '').trim();
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return sendJson(res, 400, { error: 'Email or mobile number and password are required' });
    }

    let loginEmail = '';
    if (identifier.includes('@')) {
      if (!EMAIL_RE.test(identifier)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address or mobile number' });
      }
      loginEmail = identifier.toLowerCase();
    } else {
      const candidates = buildPhoneLookupCandidates(identifier);
      if (!candidates.length) {
        return sendJson(res, 400, { error: 'Please enter a valid email address or 10-digit mobile number' });
      }
      const matches = await supabaseRest('profiles', {
        query: {
          select: 'id,email,full_name,phone,role',
          phone: `in.(${candidates.join(',')})`,
          limit: 1
        },
        useSecret: true
      }).catch(() => []);
      const row = Array.isArray(matches) && matches[0] ? matches[0] : null;
      if (!row || !row.email) {
        return sendJson(res, 401, { error: 'Invalid mobile number/email or password' });
      }
      loginEmail = String(row.email).trim().toLowerCase();
    }

    const tokenRes = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: cfg.publishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: loginEmail, password })
    });
    const sessionData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !sessionData.access_token) {
      return sendJson(res, 401, {
        error: 'Invalid email/mobile number or password'
      });
    }

    const userId = sessionData.user?.id;
    let profileRow = null;
    if (userId) {
      const profs = await supabaseRest('profiles', {
        query: { select: 'id,full_name,email,phone,role', id: `eq.${userId}`, limit: 1 },
        useSecret: true
      }).catch(() => []);
      profileRow = Array.isArray(profs) && profs[0] ? profs[0] : null;
    }

    return sendJson(res, 200, {
      ok: true,
      session: sessionData,
      user: {
        id: userId,
        name: profileRow?.full_name || sessionData.user?.user_metadata?.full_name || loginEmail.split('@')[0],
        email: profileRow?.email || loginEmail,
        phone: profileRow?.phone || sessionData.user?.user_metadata?.phone || '',
        role: profileRow?.role || 'customer'
      }
    });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Sign in failed'
    });
  }
}
