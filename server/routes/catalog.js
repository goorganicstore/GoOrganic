import { sendJson, methodNotAllowed } from '../http.js';
import {
  getSupabaseConfig,
  supabaseRest,
  mapDbCategory,
  mapDbProduct
} from '../supabase.js';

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
    const [catRows, prodRows, cfgRows] = await Promise.all([
      supabaseRest('categories', {
        query: {
          select: '*',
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
      }),
      supabaseRest('site_config', {
        query: { select: 'config', key: 'eq.default' },
        useSecret
      }).catch(() => [])
    ]);

    const siteCfg = Array.isArray(cfgRows) && cfgRows[0] && cfgRows[0].config ? cfgRows[0].config : {};
    const catProdOrder = siteCfg && typeof siteCfg.categoryProductOrder === 'object' && siteCfg.categoryProductOrder
      ? siteCfg.categoryProductOrder
      : {};

    const categories = (Array.isArray(catRows) ? catRows : []).map(mapDbCategory);
    const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
    const catParentMap = new Map(categories.map((c) => [c.id, c.parentId || null]));
    const products = (Array.isArray(prodRows) ? prodRows : []).map((row) => {
      const mapped = mapDbProduct(row, catNameMap);
      const directOrder = Array.isArray(catProdOrder[mapped.categoryId]) ? catProdOrder[mapped.categoryId] : null;
      const parentId = catParentMap.get(mapped.categoryId);
      const parentOrder = (!directOrder && parentId && Array.isArray(catProdOrder[parentId])) ? catProdOrder[parentId] : null;
      const orderList = directOrder || parentOrder;
      const idx = orderList ? orderList.indexOf(mapped.id) : -1;
      mapped.sortOrder = idx >= 0 ? idx : null;
      return mapped;
    });

    products.sort((a, b) => {
      if (a.categoryId === b.categoryId) {
        const ao = a.sortOrder != null ? a.sortOrder : Number.MAX_SAFE_INTEGER;
        const bo = b.sortOrder != null ? b.sortOrder : Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
      }
      return 0;
    });

    return sendJson(
      res,
      200,
      { ok: true, source: 'supabase', categories, products },
      { cacheControl: 'public, max-age=0, must-revalidate, s-maxage=60, stale-while-revalidate=300' }
    );
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Could not load catalogue from Supabase',
      categories: [],
      products: []
    });
  }
}
