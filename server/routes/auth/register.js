import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { getSupabaseConfig, supabaseRest } from '../../supabase.js';
import { normalizePhone, buildPhoneLookupCandidates } from '../../validate.js';
import { enforceRateLimit } from '../../rate-limit.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/auth/register
 * Registers a user directly in Supabase Auth with a mandatory unique phone number,
 * bypassing Supabase's 2/hour built-in confirmation email limit, provisions the
 * Postgres profile + notification preferences, and returns an authenticated session.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  if (!enforceRateLimit(req, res, { scope: 'auth-register', limit: 10, windowMs: 15 * 60_000 })) return;

  const cfg = getSupabaseConfig();
  if (!cfg.hasAdmin || !cfg.hasPublic) {
    return sendJson(res, 503, { error: 'Auth service is not configured on the server' });
  }

  try {
    const body = await readJson(req);
    const name = String(body?.name || '').trim().slice(0, 80);
    const email = String(body?.email || '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const phone = normalizePhone(body?.phone);
    const phoneCandidates = buildPhoneLookupCandidates(body?.phone);

    if (!name || name.length < 2) {
      return sendJson(res, 400, { error: 'Please enter your full name' });
    }
    if (!EMAIL_RE.test(email) || email.length > 160) {
      return sendJson(res, 400, { error: 'Please enter a valid email address' });
    }
    if (!phone || !phoneCandidates.length) {
      return sendJson(res, 400, { error: 'A valid 10-digit mobile number is required to register' });
    }
    if (password.length < 6 || password.length > 128) {
      return sendJson(res, 400, { error: 'Password must be between 6 and 128 characters' });
    }

    const [existingByEmail, existingByPhone] = await Promise.all([
      supabaseRest('profiles', {
        query: { select: 'id', email: `eq.${email}`, limit: 1 },
        useSecret: true
      }).catch(() => []),
      supabaseRest('profiles', {
        query: { select: 'id', phone: `in.(${phoneCandidates.join(',')})`, limit: 1 },
        useSecret: true
      }).catch(() => [])
    ]);

    if (Array.isArray(existingByEmail) && existingByEmail.length > 0) {
      return sendJson(res, 409, {
        error: 'An account with this email already exists. Please sign in or reset your password.'
      });
    }
    if (Array.isArray(existingByPhone) && existingByPhone.length > 0) {
      return sendJson(res, 409, {
        error: 'An account with this mobile number already exists. Please sign in with your mobile number or email.'
      });
    }

    // Admin create user confirms email cleanly without hitting Supabase's default 2/hr SMTP quota
    const createRes = await fetch(`${cfg.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: cfg.secretKey,
        Authorization: `Bearer ${cfg.secretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: name,
          phone
        }
      })
    });

    const created = await createRes.json().catch(() => ({}));
    if (!createRes.ok) {
      const rawMsg = created.msg || created.error_description || created.error || 'Could not create account';
      const status = /already registered|exists|duplicate/i.test(rawMsg) ? 409 : 400;
      return sendJson(res, status, {
        error: status === 409
          ? 'An account with this email already exists. Please sign in instead.'
          : rawMsg
      });
    }

    const userId = created.id || created.user?.id;
    if (!userId) {
      return sendJson(res, 500, { error: 'Account was created without a user ID' });
    }

    // Ensure profile & notification preferences reflect canonical phone & name immediately
    await Promise.all([
      supabaseRest('profiles', {
        method: 'POST',
        query: { on_conflict: 'id' },
        prefer: 'resolution=merge-duplicates',
        body: { id: userId, full_name: name, email, phone, role: 'customer' },
        useSecret: true
      }),
      supabaseRest('notification_preferences', {
        method: 'POST',
        query: { on_conflict: 'user_id' },
        prefer: 'resolution=ignore-duplicates',
        body: { user_id: userId, order_updates: true, offers: true, newsletter: false },
        useSecret: true
      }).catch(() => null)
    ]);

    const tokenRes = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: cfg.publishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, password })
    });
    const sessionData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !sessionData.access_token) {
      return sendJson(res, 201, {
        ok: true,
        requiresLogin: true,
        user: { id: userId, name, email, phone, role: 'customer' }
      });
    }

    return sendJson(res, 201, {
      ok: true,
      session: sessionData,
      user: { id: userId, name, email, phone, role: 'customer' }
    });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Registration failed'
    });
  }
}
