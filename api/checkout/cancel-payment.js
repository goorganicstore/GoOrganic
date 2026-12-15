import { sendJson, methodNotAllowed, readJson } from '../../server/http.js';
import {
  getSupabaseConfig,
  authenticateRequest,
  supabaseRest,
  supabaseRpc
} from '../../server/supabase.js';

/**
 * POST /api/checkout/cancel-payment
 * Cancels an unpaid Pending online order (e.g. customer dismissed Razorpay Checkout or payment failed)
 * and restores reserved product inventory safely.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  try {
    const supaCfg = getSupabaseConfig();
    if (!supaCfg.hasAdmin) {
      return sendJson(res, 503, { error: 'Database is not configured on the server' });
    }

    const body = await readJson(req);
    const orderId = String(body.orderId || '').trim();
    const gatewayOrderId = String(body.gatewayOrderId || '').trim();
    const reason = String(body.reason || 'dismissed').trim();

    if (!orderId || orderId.length > 80) {
      return sendJson(res, 400, { error: 'orderId is required' });
    }

    const orderRows = await supabaseRest('orders', {
      query: {
        select: 'id,user_id,status,payment_status',
        id: `eq.${orderId}`
      },
      useSecret: true
    });
    const orderRow = Array.isArray(orderRows) && orderRows[0] ? orderRows[0] : null;
    if (!orderRow) {
      return sendJson(res, 404, { error: 'Order not found' });
    }

    const paymentRows = await supabaseRest('payments', {
      query: {
        select: 'id,status,gateway_order_id',
        order_id: `eq.${orderId}`
      },
      useSecret: true
    });
    const paymentRow = Array.isArray(paymentRows) && paymentRows[0] ? paymentRows[0] : null;

    const auth = await authenticateRequest(req);
    if (orderRow.user_id) {
      if (!auth || auth.user.id !== orderRow.user_id) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
    } else if (!gatewayOrderId || !paymentRow || paymentRow.gateway_order_id !== gatewayOrderId) {
      return sendJson(res, 403, { error: 'Valid gatewayOrderId is required to cancel guest checkout' });
    }

    if (orderRow.payment_status === 'paid' || (paymentRow && paymentRow.status === 'captured')) {
      return sendJson(res, 409, { error: 'Paid orders cannot be cancelled from checkout' });
    }

    if (orderRow.status === 'Cancelled') {
      return sendJson(res, 200, { ok: true, alreadyCancelled: true, orderId });
    }

    if (orderRow.status !== 'Pending') {
      return sendJson(res, 409, { error: 'Order can no longer be cancelled automatically' });
    }

    await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderId }, { useSecret: true });

    if (paymentRow) {
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: { status: 'failed' },
        useSecret: true
      }).catch(() => {});
    }

    if (reason === 'payment_failed' || reason === 'dismissed') {
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${orderId}` },
        body: { payment_status: 'failed' },
        useSecret: true
      }).catch(() => {});
    }

    return sendJson(res, 200, { ok: true, cancelled: true, orderId });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Could not cancel pending payment'
    });
  }
}
