import { sendJson, methodNotAllowed } from '../../server/http.js';
import {
  getSupabaseConfig,
  authenticateRequest,
  supabaseRest
} from '../../server/supabase.js';
import {
  getRazorpayConfig,
  fetchRazorpayOrderPayments,
  captureRazorpayPayment
} from '../../server/razorpay.js';

const ORDER_ALLOWED_METHODS = new Set(['razorpay', 'upi', 'card', 'netbanking']);

/**
 * GET /api/checkout/order-status?orderId=...&gatewayOrderId=...
 * Checks authoritative payment & order status in Supabase, and reconciles
 * pending online orders directly against Razorpay's order payments API if available.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  try {
    const supaCfg = getSupabaseConfig();
    if (!supaCfg.hasAdmin) {
      return sendJson(res, 503, { error: 'Database is not configured on the server' });
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const orderId = String(url.searchParams.get('orderId') || '').trim();
    const gatewayOrderIdParam = String(url.searchParams.get('gatewayOrderId') || '').trim();

    if (!orderId || orderId.length > 80) {
      return sendJson(res, 400, { error: 'Valid orderId is required' });
    }

    const orderRows = await supabaseRest('orders', {
      query: {
        select: 'id,user_id,status,payment_method,payment_status,total_inr,amount_paise,created_at',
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
        select: 'id,order_id,provider,status,gateway_order_id,gateway_payment_id,amount_paise',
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
    } else if (
      orderRow.payment_method !== 'cod' &&
      (!gatewayOrderIdParam || !paymentRow || paymentRow.gateway_order_id !== gatewayOrderIdParam)
    ) {
      return sendJson(res, 403, { error: 'Valid gatewayOrderId is required for guest order lookup' });
    }

    let orderStatus = orderRow.status;
    let paymentStatus = orderRow.payment_status;
    let paymentMethod = orderRow.payment_method;
    let gatewayPaymentId = paymentRow ? paymentRow.gateway_payment_id : null;
    const gatewayOrderId = paymentRow ? paymentRow.gateway_order_id : null;

    // Reconcile pending online payments directly against Razorpay if still pending
    const rpConfig = getRazorpayConfig();
    if (
      rpConfig.hasCheckout &&
      gatewayOrderId &&
      paymentStatus !== 'paid' &&
      paymentStatus !== 'refunded' &&
      orderRow.payment_method !== 'cod'
    ) {
      try {
        const listRes = await fetchRazorpayOrderPayments(gatewayOrderId, rpConfig);
        const rpItems = Array.isArray(listRes && listRes.items) ? listRes.items : [];
        let captured = rpItems.find((p) => p.status === 'captured');
        if (!captured) {
          const authPay = rpItems.find((p) => p.status === 'authorized');
          if (authPay && Number(authPay.amount) === Number(paymentRow.amount_paise)) {
            captured = await captureRazorpayPayment(authPay.id, paymentRow.amount_paise, rpConfig);
          }
        }
        if (captured && captured.status === 'captured' && Number(captured.amount) === Number(paymentRow.amount_paise)) {
          const rpMethod = String(captured.method || '').toLowerCase();
          paymentMethod = ORDER_ALLOWED_METHODS.has(rpMethod) ? rpMethod : paymentMethod;
          paymentStatus = 'paid';
          gatewayPaymentId = captured.id;
          if (orderStatus === 'Pending') orderStatus = 'Processing';

          await supabaseRest('payments', {
            method: 'PATCH',
            query: { id: `eq.${paymentRow.id}` },
            body: {
              status: 'captured',
              gateway_payment_id: captured.id,
              raw_payload: captured
            },
            useSecret: true
          }).catch(() => {});

          await supabaseRest('orders', {
            method: 'PATCH',
            query: { id: `eq.${orderRow.id}` },
            body: {
              payment_status: 'paid',
              payment_method: paymentMethod,
              status: orderStatus
            },
            useSecret: true
          }).catch(() => {});
        } else if (rpItems.some((p) => p.status === 'failed') && !captured && paymentStatus === 'pending') {
          paymentStatus = 'failed';
        }
      } catch {
        // Return stored Supabase status cleanly if Razorpay network lookup times out
      }
    }

    return sendJson(res, 200, {
      ok: true,
      orderId: orderRow.id,
      orderStatus,
      paymentStatus,
      paymentMethod,
      total: Number(orderRow.total_inr),
      amountPaise: Number(orderRow.amount_paise),
      gatewayOrderId,
      gatewayPaymentId
    });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Could not check payment status'
    });
  }
}
