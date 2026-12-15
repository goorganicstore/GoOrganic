import { sendJson, methodNotAllowed } from '../server/http.js';
import {
  getSupabaseConfig,
  supabaseRest,
  mapDbCategory,
  mapDbProduct
} from '../server/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const cfg = getSupabaseConfig();
  if (!cfg.hasPublic && !cfg.hasAdmin) {
    return sendJson(res, 503, {
      error: 'Supabase is not configured on the server',
      categories: [],
      products: []
    });
  }

  try {
    const useSecret = cfg.hasAdmin;
    const [catRows, prodRows] = await Promise.all([
      supabaseRest('categories', {
        query: {
          select: 'id,name,description,image_url,accent_color,sort_order,is_active',
          is_active: 'eq.true',
          order: 'sort_order.asc,name.asc'
        },
        useSecret
      }),
      supabaseRest('products', {
        query: {
          select: 'id,category_id,name,description,unit,price_inr,original_price_inr,stock_qty,low_stock_threshold,in_stock,tag,image_url,is_featured,is_bestseller,is_new,is_traditional,is_active',
          is_active: 'eq.true',
          order: 'created_at.desc'
        },
        useSecret
      })
    ]);

    const categories = (Array.isArray(catRows) ? catRows : []).map(mapDbCategory);
    const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
    const products = (Array.isArray(prodRows) ? prodRows : []).map((row) => mapDbProduct(row, catNameMap));

    return sendJson(res, 200, { ok: true, source: 'supabase', categories, products });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Could not load catalogue from Supabase',
      categories: [],
      products: []
    });
  }
}
