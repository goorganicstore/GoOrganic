import { sendJson, methodNotAllowed, readJson } from '../../server/http.js';
import {
  getSupabaseConfig,
  authenticateRequest,
  supabaseRest
} from '../../server/supabase.js';
import {
  getRazorpayConfig,
  verifyCheckoutSignature,
  fetchRazorpayPayment,
  captureRazorpayPayment
} from '../../server/razorpay.js';

const RP_ORDER_ID_RE = /^order_[A-Za-z0-9]+$/;
const RP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]+$/;
const ORDER_ALLOWED_METHODS = new Set(['razorpay', 'upi', 'card', 'netbanking']);

/**
 * POST /api/checkout/verify-payment
 * Verifies Razorpay Checkout signature + fetches authoritative payment details from Razorpay REST API,
 * captures authorized payments if needed, and marks the GoOrganic order as paid.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  try {
    const supaCfg = getSupabaseConfig();
    if (!supaCfg.hasAdmin) {
      return sendJson(res, 503, { error: 'Database is not configured on the server' });
    }

    const rpConfig = getRazorpayConfig();
    if (!rpConfig.hasCheckout) {
      return sendJson(res, 503, { error: 'Razorpay credentials are not configured on the server' });
    }

    const body = await readJson(req);
    const requestedOrderId = body.orderId ? String(body.orderId).trim() : '';
    const razorpayOrderId = String(body.razorpay_order_id || '').trim();
    const razorpayPaymentId = String(body.razorpay_payment_id || '').trim();
    const razorpaySignature = String(body.razorpay_signature || '').trim();

    if (
      !RP_ORDER_ID_RE.test(razorpayOrderId) ||
      !RP_PAYMENT_ID_RE.test(razorpayPaymentId) ||
      !/^[a-f0-9]{64}$/i.test(razorpaySignature)
    ) {
      return sendJson(res, 400, { error: 'Invalid Razorpay verification payload' });
    }

    const sigValid = verifyCheckoutSignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      keySecret: rpConfig.keySecret
    });
    if (!sigValid) {
      return sendJson(res, 401, { error: 'Invalid payment signature' });
    }

    const paymentRows = await supabaseRest('payments', {
      query: {
        select: 'id,order_id,amount_paise,currency,status,gateway_order_id,gateway_payment_id',
        gateway_order_id: `eq.${razorpayOrderId}`
      },
      useSecret: true
    });
    const paymentRow = Array.isArray(paymentRows) && paymentRows[0] ? paymentRows[0] : null;
    if (!paymentRow) {
      return sendJson(res, 404, { error: 'Payment record not found for Razorpay order' });
    }

    if (requestedOrderId && paymentRow.order_id !== requestedOrderId) {
      return sendJson(res, 400, { error: 'Order mismatch during payment verification' });
    }

    const orderRows = await supabaseRest('orders', {
      query: {
        select: 'id,user_id,status,payment_method,payment_status,total_inr,amount_paise',
        id: `eq.${paymentRow.order_id}`
      },
      useSecret: true
    });
    const orderRow = Array.isArray(orderRows) && orderRows[0] ? orderRows[0] : null;
    if (!orderRow) {
      return sendJson(res, 404, { error: 'Order record not found' });
    }

    const auth = await authenticateRequest(req);
    if (orderRow.user_id && (!auth || auth.user.id !== orderRow.user_id)) {
      return sendJson(res, 403, { error: 'Forbidden: order belongs to another account' });
    }

    if (paymentRow.status === 'captured' && orderRow.payment_status === 'paid') {
      return sendJson(res, 200, {
        ok: true,
        verified: true,
        alreadyVerified: true,
        orderId: orderRow.id,
        gatewayOrderId: razorpayOrderId,
        paymentId: paymentRow.gateway_payment_id || razorpayPaymentId,
        paymentMethod: orderRow.payment_method,
        paymentStatus: 'paid',
        orderStatus: orderRow.status,
        gatewayMode: rpConfig.mode
      });
    }

    let rpPayment = await fetchRazorpayPayment(razorpayPaymentId, rpConfig);
    if (rpPayment.order_id && rpPayment.order_id !== razorpayOrderId) {
      return sendJson(res, 400, { error: 'Razorpay payment does not match order' });
    }
    if (
      Number(rpPayment.amount) !== Number(paymentRow.amount_paise) ||
      String(rpPayment.currency || '').toUpperCase() !== 'INR'
    ) {
      return sendJson(res, 400, { error: 'Razorpay payment amount or currency mismatch' });
    }

    if (rpPayment.status === 'authorized') {
      rpPayment = await captureRazorpayPayment(razorpayPaymentId, paymentRow.amount_paise, rpConfig);
    }

    if (rpPayment.status === 'failed') {
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: {
          status: 'failed',
          gateway_payment_id: razorpayPaymentId,
          raw_payload: rpPayment
        },
        useSecret: true
      });
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${orderRow.id}` },
        body: { payment_status: 'failed' },
        useSecret: true
      });
      return sendJson(res, 402, {
        error: rpPayment.error_description || 'Payment failed at gateway'
      });
    }

    if (rpPayment.status !== 'captured') {
      return sendJson(res, 409, {
        error: `Payment is in "${rpPayment.status || 'unknown'}" state and could not be captured yet`
      });
    }

    const rpMethod = String(rpPayment.method || '').toLowerCase();
    const resolvedMethod = ORDER_ALLOWED_METHODS.has(rpMethod)
      ? rpMethod
      : (ORDER_ALLOWED_METHODS.has(orderRow.payment_method) ? orderRow.payment_method : 'razorpay');
    const nextOrderStatus = orderRow.status === 'Pending' ? 'Processing' : orderRow.status;

    await supabaseRest('payments', {
      method: 'PATCH',
      query: { id: `eq.${paymentRow.id}` },
      body: {
        status: 'captured',
        gateway_payment_id: razorpayPaymentId,
        raw_payload: rpPayment
      },
      useSecret: true
    });

    await supabaseRest('orders', {
      method: 'PATCH',
      query: { id: `eq.${orderRow.id}` },
      body: {
        payment_status: 'paid',
        payment_method: resolvedMethod,
        status: nextOrderStatus
      },
      useSecret: true
    });

    if (auth && auth.user && auth.user.id) {
      await supabaseRest('cart_items', {
        method: 'DELETE',
        query: { user_id: `eq.${auth.user.id}` },
        useSecret: true
      }).catch(() => {});
    }

    return sendJson(res, 200, {
      ok: true,
      verified: true,
      orderId: orderRow.id,
      gatewayOrderId: razorpayOrderId,
      paymentId: razorpayPaymentId,
      paymentMethod: resolvedMethod,
      paymentStatus: 'paid',
      orderStatus: nextOrderStatus,
      gatewayMode: rpConfig.mode
    });
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.message || 'Could not verify Razorpay payment'
    });
  }
}
