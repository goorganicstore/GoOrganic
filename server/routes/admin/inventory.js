import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseRest, supabaseRpc } from '../../supabase.js';

export default async function handler(req, res) {
  try {
    await requireAdmin(req);

    if (req.method === 'GET') {
      const [movements, products] = await Promise.all([
        supabaseRest('inventory_movements', {
          query: {
            select: 'id,product_id,delta_qty,previous_qty,new_qty,reason,reference_order_id,actor_user_id,created_at',
            order: 'created_at.desc',
            limit: 100
          },
          useSecret: true
        }),
        supabaseRest('products', {
          query: { select: 'id,name' },
          useSecret: true
        })
      ]);
      const nameMap = new Map((Array.isArray(products) ? products : []).map((p) => [p.id, p.name]));
      const items = (Array.isArray(movements) ? movements : []).map((m) => ({
        id: m.id,
        productId: m.product_id,
        productName: nameMap.get(m.product_id) || m.product_id,
        deltaQty: Number(m.delta_qty || 0),
        previousQty: Number(m.previous_qty || 0),
        newQty: Number(m.new_qty || 0),
        reason: m.reason,
        referenceOrderId: m.reference_order_id || null,
        createdAt: m.created_at
      }));
      return sendJson(res, 200, { ok: true, movements: items });
    }

    if (req.method !== 'PATCH') return methodNotAllowed(res, ['GET', 'PATCH']);

    const body = await readJson(req);

    // Supports either single adjustment { productId, stockQty, reason } or batch { adjustments: [...] }
    const adjustments = Array.isArray(body.adjustments)
      ? body.adjustments
      : [{ productId: body.productId, stockQty: body.stockQty, reason: body.reason }];

    if (!adjustments.length || adjustments.length > 100) {
      return sendJson(res, 400, { error: 'Provide 1 to 100 stock adjustments' });
    }

    const validated = [];
    for (const item of adjustments) {
      const productId = String(item.productId || '').trim();
      const stockQty = Math.round(Number(item.stockQty));
      const reason = String(item.reason || 'manual_adjustment').trim();
      if (!productId || !Number.isFinite(stockQty) || stockQty < 0) {
        return sendJson(res, 400, { error: `Invalid stock adjustment for ${productId || 'unknown'}` });
      }
      validated.push({ productId, stockQty, reason });
    }

    // Run stock RPCs in bounded parallel chunks to avoid slow sequential loops and pool spikes
    const updated = {};
    const CHUNK_SIZE = 8;
    for (let i = 0; i < validated.length; i += CHUNK_SIZE) {
      const chunk = validated.slice(i, i + CHUNK_SIZE);
      const results = await Promise.all(
        chunk.map(async ({ productId, stockQty, reason }) => {
          const nextQty = await supabaseRpc(
            'admin_adjust_stock',
            {
              p_product_id: productId,
              p_new_qty: stockQty,
              p_reason: reason
            },
            { useSecret: true }
          );
          return [productId, Number(nextQty)];
        })
      );
      for (const [productId, nextQty] of results) {
        updated[productId] = nextQty;
      }
    }

    return sendJson(res, 200, { ok: true, inventory: updated });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Could not update inventory' });
  }
}
