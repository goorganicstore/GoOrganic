import { sendJson, methodNotAllowed, readJson } from '../../server/http.js';
import {
  requireAdmin,
  supabaseRest,
  mapDbCategory,
  mapDbProduct
} from '../../server/supabase.js';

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
    const auth = await requireAdmin(req);

    if (req.method === 'GET') {
      const [catRows, prodRows] = await Promise.all([
        supabaseRest('categories', {
          query: {
            select: 'id,name,description,image_url,accent_color,sort_order,is_active',
            order: 'sort_order.asc,name.asc'
          },
          useSecret: true
        }),
        supabaseRest('products', {
          query: {
            select: 'id,category_id,name,description,unit,price_inr,original_price_inr,stock_qty,low_stock_threshold,in_stock,tag,image_url,is_featured,is_bestseller,is_new,is_traditional,is_active',
            order: 'created_at.desc'
          },
          useSecret: true
        })
      ]);
      const categories = (Array.isArray(catRows) ? catRows : []).map(mapDbCategory);
      const catMap = new Map(categories.map((c) => [c.id, c.name]));
      const products = (Array.isArray(prodRows) ? prodRows : []).map((r) => mapDbProduct(r, catMap));
      return sendJson(res, 200, { ok: true, categories, products });
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      const id = sanitizeSlug(body.id || body.name);
      const name = String(body.name || '').trim().slice(0, 100);
      const categoryId = sanitizeSlug(body.categoryId);
      const categoryName = String(body.categoryName || '').trim().slice(0, 80);
      const priceInr = Math.round(Number(body.price));
      const originalPriceInr = body.originalPrice ? Math.round(Number(body.originalPrice)) : null;
      const stockQty = Math.max(0, Math.round(Number(body.stockQty ?? 0)));

      if (!SLUG_RE.test(id) || !name || !SLUG_RE.test(categoryId) || !Number.isFinite(priceInr) || priceInr <= 0) {
        return sendJson(res, 400, { error: 'Valid id, name, categoryId, and positive price are required' });
      }
      if (originalPriceInr !== null && (!Number.isFinite(originalPriceInr) || originalPriceInr <= priceInr)) {
        return sendJson(res, 400, { error: 'originalPrice must be greater than price' });
      }

      // Ensure category exists so foreign key constraint succeeds cleanly
      const existingCats = await supabaseRest('categories', {
        query: { select: 'id,name', id: `eq.${categoryId}` },
        useSecret: true
      });
      if (!Array.isArray(existingCats) || !existingCats.length) {
        await supabaseRest('categories', {
          method: 'POST',
          body: {
            id: categoryId,
            name: categoryName || categoryId.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
            is_active: true
          },
          useSecret: true
        });
      }

      const payload = {
        id,
        category_id: categoryId,
        name,
        description: String(body.desc || '').trim().slice(0, 1000),
        unit: String(body.unit || '').trim().slice(0, 30),
        price_inr: priceInr,
        original_price_inr: originalPriceInr,
        stock_qty: stockQty,
        low_stock_threshold: Math.max(0, Math.round(Number(body.lowStockThreshold ?? 10))),
        in_stock: body.inStock !== false && stockQty > 0,
        tag: String(body.tag || '').trim().toUpperCase().slice(0, 30),
        image_url: String(body.img || '').trim().slice(0, 500),
        is_featured: Boolean(body.isFeatured),
        is_bestseller: Boolean(body.isBestseller),
        is_new: Boolean(body.isNew),
        is_traditional: Boolean(body.isTraditional),
        is_active: body.isActive !== false
      };

      const rows = await supabaseRest('products', {
        method: 'POST',
        prefer: 'return=representation',
        body: payload,
        useSecret: true
      });

      if (stockQty > 0) {
        await supabaseRest('inventory_movements', {
          method: 'POST',
          body: {
            product_id: id,
            delta_qty: stockQty,
            previous_qty: 0,
            new_qty: stockQty,
            reason: 'initial_stock',
            actor_user_id: auth.user.id
          },
          useSecret: true
        }).catch(() => {});
      }

      const created = Array.isArray(rows) && rows[0] ? rows[0] : payload;
      return sendJson(res, 201, {
        ok: true,
        product: mapDbProduct(created, new Map([[categoryId, categoryName || categoryId]]))
      });
    }

    if (req.method === 'PUT') {
      const body = await readJson(req);
      const id = sanitizeSlug(body.id);
      if (!SLUG_RE.test(id)) {
        return sendJson(res, 400, { error: 'Valid product id is required' });
      }

      const patch = {};
      if (body.name !== undefined) patch.name = String(body.name).trim().slice(0, 100);
      if (body.categoryId !== undefined) patch.category_id = sanitizeSlug(body.categoryId);
      if (body.desc !== undefined) patch.description = String(body.desc).trim().slice(0, 1000);
      if (body.unit !== undefined) patch.unit = String(body.unit).trim().slice(0, 30);
      if (body.price !== undefined) {
        const priceInr = Math.round(Number(body.price));
        if (!Number.isFinite(priceInr) || priceInr <= 0) {
          return sendJson(res, 400, { error: 'price must be positive' });
        }
        patch.price_inr = priceInr;
      }
      if (body.originalPrice !== undefined) {
        patch.original_price_inr = body.originalPrice ? Math.round(Number(body.originalPrice)) : null;
      }
      if (body.tag !== undefined) patch.tag = String(body.tag).trim().toUpperCase().slice(0, 30);
      if (body.img !== undefined) patch.image_url = String(body.img).trim().slice(0, 500);
      if (body.inStock !== undefined) patch.in_stock = Boolean(body.inStock);
      if (body.isFeatured !== undefined) patch.is_featured = Boolean(body.isFeatured);
      if (body.isBestseller !== undefined) patch.is_bestseller = Boolean(body.isBestseller);
      if (body.isNew !== undefined) patch.is_new = Boolean(body.isNew);
      if (body.isTraditional !== undefined) patch.is_traditional = Boolean(body.isTraditional);
      if (body.isActive !== undefined) patch.is_active = Boolean(body.isActive);

      const rows = await supabaseRest('products', {
        method: 'PATCH',
        query: { id: `eq.${id}` },
        prefer: 'return=representation',
        body: patch,
        useSecret: true
      });
      const updated = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (!updated) return sendJson(res, 404, { error: 'Product not found' });

      return sendJson(res, 200, { ok: true, product: mapDbProduct(updated) });
    }

    if (req.method === 'DELETE') {
      const url = new URL(req.url || '/', 'http://localhost');
      const id = sanitizeSlug(url.searchParams.get('id'));
      if (!SLUG_RE.test(id)) return sendJson(res, 400, { error: 'Valid product id is required' });

      try {
        await supabaseRest('products', {
          method: 'DELETE',
          query: { id: `eq.${id}` },
          useSecret: true
        });
        return sendJson(res, 200, { ok: true, deleted: id });
      } catch {
        // If referenced by historical order_items, soft-archive instead
        await supabaseRest('products', {
          method: 'PATCH',
          query: { id: `eq.${id}` },
          body: { is_active: false, in_stock: false },
          useSecret: true
        });
        return sendJson(res, 200, { ok: true, archived: id });
      }
    }

    return methodNotAllowed(res, ['GET', 'POST', 'PUT', 'DELETE']);
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Admin products error' });
  }
}
