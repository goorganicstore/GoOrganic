import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseRest } from '../../supabase.js';
import { enforceRateLimit } from '../../rate-limit.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUB_STATUSES = new Set(['subscribed', 'unsubscribed']);

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      await requireAdmin(req);
      const rows = await supabaseRest('newsletter_subscribers', {
        query: {
          select: 'id,email,status,created_at,updated_at',
          order: 'created_at.desc'
        },
        useSecret: true
      });
      return sendJson(res, 200, {
        ok: true,
        subscribers: (Array.isArray(rows) ? rows : []).map((r) => ({
          id: r.id,
          email: r.email,
          status: r.status,
          createdAt: r.created_at,
          updatedAt: r.updated_at
        }))
      });
    }

    if (req.method === 'PATCH') {
      await requireAdmin(req);
      const body = await readJson(req);
      const id = String(body.id || '').trim();
      const status = String(body.status || '').trim();
      if (!id || !SUB_STATUSES.has(status)) {
        return sendJson(res, 400, { error: 'Valid subscriber id and status are required' });
      }
      await supabaseRest('newsletter_subscribers', {
        method: 'PATCH',
        query: { id: `eq.${id}` },
        body: { status },
        useSecret: true
      });
      return sendJson(res, 200, { ok: true, id, status });
    }

    if (req.method !== 'POST') return methodNotAllowed(res, ['GET', 'POST', 'PATCH']);
    if (!enforceRateLimit(req, res, { scope: 'newsletter-sub', limit: 15, windowMs: 10 * 60_000 })) return;

    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    if (!EMAIL_RE.test(email)) {
      return sendJson(res, 400, { error: 'Please enter a valid email address' });
    }

    await supabaseRest('newsletter_subscribers', {
      method: 'POST',
      query: { on_conflict: 'email' },
      prefer: 'resolution=merge-duplicates',
      body: { email, status: 'subscribed' },
      useSecret: true
    });

    return sendJson(res, 200, { ok: true, email });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Newsletter error' });
  }
}
