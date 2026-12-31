import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { enforceRateLimit } from '../../rate-limit.js';
import { getRazorpayConfig } from '../../razorpay.js';
import { requireUser, supabaseRest, supabaseRpc } from '../../supabase.js';

const FIVE_MINUTES_MS = 5 * 60 * 1000;

/**
 * POST /api/orders/cancel-order
 * Allows an authenticated customer to cancel their own order strictly within 5 minutes of placement.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  if (!enforceRateLimit(req, res, { scope: 'customer-cancel-order', limit: 20, windowMs: 10 * 60_000 })) return;

  try {
    const auth = await requireUser(req);
    const body = await readJson(req);
    const orderId = String(body?.orderId || '').trim();
    if (!orderId) {
      return sendJson(res, 400, { error: 'Valid orderId is required' });
    }

    const rows = await supabaseRest('orders', {
      query: {
        select: 'id,user_id,status,payment_method,payment_status,total_inr,created_at',
        id: `eq.${orderId}`
      },
      useSecret: true
    });
    const order = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (!order) {
      return sendJson(res, 404, { error: 'Order not found' });
    }
    if (order.user_id !== auth.user.id) {
      return sendJson(res, 403, { error: 'You are not authorized to cancel this order' });
    }

    const st = String(order.status || '').toLowerCase();
    if (st === 'cancelled') {
      return sendJson(res, 400, { error: 'Order is already cancelled' });
    }
    if (st === 'out for delivery' || st === 'delivered') {
      return sendJson(res, 400, { error: 'Orders already out for delivery or delivered cannot be cancelled' });
    }

    const createdMs = new Date(order.created_at).getTime();
    if (!Number.isFinite(createdMs) || Date.now() - createdMs > FIVE_MINUTES_MS) {
      return sendJson(res, 400, {
        error: 'Cancellation window expired. Orders can only be cancelled within 5 minutes of placement; cancellations or refunds after 5 minutes are not permitted.'
      });
    }

    let gatewayRefundId = null;
    let refundedOnline = false;
    if (String(order.payment_status || '').toLowerCase() === 'paid') {
      const payRows = await supabaseRest('payments', {
        query: {
          select: 'id,provider,gateway_payment_id,amount_paise,status',
          order_id: `eq.${orderId}`,
          order: 'created_at.desc'
        },
        useSecret: true
      }).catch(() => []);
      const payRow = Array.isArray(payRows) && payRows[0] ? payRows[0] : null;
      if (payRow && payRow.gateway_payment_id) {
        const rp = getRazorpayConfig();
        if (rp.hasCheckout && rp.keyId && rp.keySecret) {
          const authHeader = `Basic ${Buffer.from(`${rp.keyId}:${rp.keySecret}`).toString('base64')}`;
          const rpRes = await fetch(
            `https://api.razorpay.com/v1/payments/${encodeURIComponent(payRow.gateway_payment_id)}/refund`,
            {
              method: 'POST',
              headers: {
                Authorization: authHeader,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                amount: Number(payRow.amount_paise || Number(order.total_inr || 0) * 100),
                notes: { order_id: orderId, reason: 'Customer cancelled within 5-minute window' }
              }),
              signal: AbortSignal.timeout(12000)
            }
          ).catch(() => null);
          if (rpRes && rpRes.ok) {
            const rpData = await rpRes.json().catch(() => ({}));
            gatewayRefundId = rpData.id || null;
            refundedOnline = true;
            await supabaseRest('payments', {
              method: 'PATCH',
              query: { id: `eq.${payRow.id}` },
              body: {
                status: 'refunded',
                raw_payload: {
                  ...rpData,
                  customerCancelMeta: {
                    reason: 'Customer cancelled within 5-minute window',
                    gatewayRefundId,
                    initiatedAt: new Date().toISOString()
                  }
                }
              },
              useSecret: true
            }).catch(() => {});
          }
        }
      }
    }

    await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderId }, { useSecret: true });

    const updates = [
      supabaseRest('deliveries', {
        method: 'PATCH',
        query: { order_id: `eq.${orderId}` },
        body: { status: 'cancelled' },
        useSecret: true
      }).catch(() => {})
    ];
    if (refundedOnline) {
      updates.push(
        supabaseRest('orders', {
          method: 'PATCH',
          query: { id: `eq.${orderId}` },
          body: { payment_status: 'refunded' },
          useSecret: true
        }).catch(() => {})
      );
    }
    await Promise.all(updates);

    return sendJson(res, 200, {
      ok: true,
      orderId,
      status: 'Cancelled',
      paymentStatus: refundedOnline ? 'refunded' : order.payment_status,
      gatewayRefundId
    });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Could not cancel order' });
  }
}
