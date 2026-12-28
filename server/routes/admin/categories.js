import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseRest, mapDbCategory } from '../../supabase.js';

const SLUG_RE = /^[a-z0-9-]{1,64}$/;

function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export default async function handler(req, res) {
  try {
    await requireAdmin(req);

    if (req.method === 'GET') {
      const rows = await supabaseRest('categories', {
        query: {
          select: '*',
          order: 'sort_order.asc,name.asc'
        },
        useSecret: true
      });
      return sendJson(res, 200, {
        ok: true,
        categories: (Array.isArray(rows) ? rows : []).map(mapDbCategory)
      });
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      const id = sanitizeSlug(body.id || body.name);
      const name = String(body.name || '').trim().slice(0, 80);
      if (!SLUG_RE.test(id) || !name) {
        return sendJson(res, 400, { error: 'Valid category id and name are required' });
      }
      const parentId = body.parentId ? sanitizeSlug(body.parentId) : null;
      if (parentId && (!SLUG_RE.test(parentId) || parentId === id)) {
        return sendJson(res, 400, { error: 'Parent category cannot be invalid or the category itself' });
      }

      const rowPayload = {
        id,
        name,
        description: String(body.desc || '').trim().slice(0, 300),
        image_url: String(body.img || '').trim().slice(0, 500),
        accent_color: String(body.color || '#36A968').trim().slice(0, 20),
        sort_order: Number.isFinite(Number(body.sortOrder)) ? Math.round(Number(body.sortOrder)) : 0,
        is_active: body.isActive !== false
      };
      if (parentId) rowPayload.parent_id = parentId;

      const rows = await supabaseRest('categories', {
        method: 'POST',
        prefer: 'return=representation',
        body: rowPayload,
        useSecret: true
      });

      const created = Array.isArray(rows) && rows[0] ? rows[0] : null;
      return sendJson(res, 201, { ok: true, category: created ? mapDbCategory(created) : null });
    }

    if (req.method === 'PUT') {
      const body = await readJson(req);
      const id = sanitizeSlug(body.id);
      if (!SLUG_RE.test(id)) return sendJson(res, 400, { error: 'Valid category id is required' });

      const patch = {};
      if (body.name !== undefined) patch.name = String(body.name).trim().slice(0, 80);
      if (body.desc !== undefined) patch.description = String(body.desc).trim().slice(0, 300);
      if (body.img !== undefined) patch.image_url = String(body.img).trim().slice(0, 500);
      if (body.color !== undefined) patch.accent_color = String(body.color).trim().slice(0, 20);
      if (body.sortOrder !== undefined) patch.sort_order = Math.round(Number(body.sortOrder) || 0);
      if (body.isActive !== undefined) patch.is_active = Boolean(body.isActive);
      if (body.parentId !== undefined) {
        const parentId = body.parentId ? sanitizeSlug(body.parentId) : null;
        if (parentId === id) {
          return sendJson(res, 400, { error: 'A category cannot be its own parent' });
        }
        patch.parent_id = parentId || null;
      }

      const rows = await supabaseRest('categories', {
        method: 'PATCH',
        query: { id: `eq.${id}` },
        prefer: 'return=representation',
        body: patch,
        useSecret: true
      });
      const updated = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (!updated) return sendJson(res, 404, { error: 'Category not found' });
      return sendJson(res, 200, { ok: true, category: mapDbCategory(updated) });
    }

    if (req.method === 'DELETE') {
      const url = new URL(req.url || '/', 'http://localhost');
      const id = sanitizeSlug(url.searchParams.get('id'));
      if (!SLUG_RE.test(id)) return sendJson(res, 400, { error: 'Valid category id is required' });

      const [assigned, children] = await Promise.all([
        supabaseRest('products', {
          query: { select: 'id', category_id: `eq.${id}`, limit: 1 },
          useSecret: true
        }).catch(() => []),
        supabaseRest('categories', {
          query: { select: 'id', parent_id: `eq.${id}`, limit: 1 },
          useSecret: true
        }).catch(() => [])
      ]);
      if (Array.isArray(children) && children.length) {
        return sendJson(res, 400, {
          error: 'This category still has subcategories inside it. Reassign or delete its subcategories first.'
        });
      }
      if (Array.isArray(assigned) && assigned.length) {
        return sendJson(res, 400, {
          error: 'This category still has products assigned. Reassign or remove its products first, or mark it Archived.'
        });
      }

      await supabaseRest('categories', {
        method: 'DELETE',
        query: { id: `eq.${id}` },
        useSecret: true
      });
      return sendJson(res, 200, { ok: true, deleted: id });
    }

    return methodNotAllowed(res, ['GET', 'POST', 'PUT', 'DELETE']);
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Admin categories error' });
  }
}
