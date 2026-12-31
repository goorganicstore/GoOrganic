import { sendJson, methodNotAllowed } from '../../http.js';
import { requireUser, supabaseRest, mapDbOrder } from '../../supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  try {
    const auth = await requireUser(req);
    const twoMonthsAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    await supabaseRest('orders', {
      method: 'DELETE',
      query: { created_at: `lt.${twoMonthsAgo}` },
      useSecret: true
    }).catch(() => null);

    const rows = await supabaseRest('orders', {
      query: {
        select: 'id,user_id,status,payment_method,payment_status,subtotal_inr,delivery_fee_inr,total_inr,customer_name,customer_email,customer_phone,delivery_address,created_at,updated_at,order_items(product_id,product_name,unit,unit_price_inr,quantity,line_total_inr,note),deliveries(quote_id,partner_order_id,tracking_id,tracking_url,status,fare_inr,eta),payments(id,provider,gateway_payment_id,amount_paise,status,raw_payload,updated_at)',
        user_id: `eq.${auth.user.id}`,
        order: 'created_at.desc'
      },
      useSecret: true
    });

    const orders = (Array.isArray(rows) ? rows : []).map(mapDbOrder);
    return sendJson(res, 200, { ok: true, orders });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Could not load orders' });
  }
}
