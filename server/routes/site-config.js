import { sendJson, methodNotAllowed, readJson } from '../http.js';
import { getSupabaseConfig, requireAdmin, supabaseRest } from '../supabase.js';

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const cfg = getSupabaseConfig();
  if (!cfg.hasAdmin && !cfg.hasPublic) {
    if (req.method === 'GET') return sendJson(res, 200, { ok: true, config: null });
    return sendJson(res, 503, { error: 'Supabase is not configured on the server' });
  }

  if (req.method === 'GET') {
    try {
      const rows = await supabaseRest('site_config', {
        query: { select: 'config', key: 'eq.default' },
        useSecret: cfg.hasAdmin
      });
      const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
      return sendJson(
        res,
        200,
        { ok: true, config: row ? row.config : null },
        { cacheControl: 'public, max-age=0, must-revalidate, s-maxage=60, stale-while-revalidate=300' }
      );
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message || 'Could not load site config' });
    }
  }

  if (req.method === 'POST') {
    try {
      const auth = await requireAdmin(req);
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || !body.config || typeof body.config !== 'object') {
        return sendJson(res, 400, { error: 'Expected { config: { ... } }' });
      }
      await supabaseRest('site_config', {
        method: 'POST',
        query: { on_conflict: 'key' },
        prefer: 'resolution=merge-duplicates',
        body: {
          key: 'default',
          config: body.config,
          updated_by: auth.user.id
        },
        useSecret: true
      });
      return sendJson(res, 200, { ok: true, config: body.config });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message || 'Could not save site config' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      await requireAdmin(req);
      await supabaseRest('site_config', {
        method: 'DELETE',
        query: { key: 'eq.default' },
        useSecret: true
      });
      return sendJson(res, 200, { ok: true, config: null });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message || 'Could not reset site config' });
    }
  }

  return methodNotAllowed(res, ['GET', 'POST', 'DELETE', 'OPTIONS']);
}
