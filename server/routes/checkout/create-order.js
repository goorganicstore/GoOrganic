import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { validateCreateOrder, normalizePhone } from '../../validate.js';
import {
  getSupabaseConfig,
  authenticateRequest,
  supabaseRpc,
  supabaseRest
} from '../../supabase.js';
import { getRazorpayConfig, createRazorpayOrder } from '../../razorpay.js';

const PAYMENT_METHODS = new Set(['razorpay', 'upi', 'cod', 'card', 'netbanking']);

/**
 * POST /api/checkout/create-order
 * Calculates prices, checks stock, creates the order atomically inside Supabase Postgres,
 * and initializes a Razorpay Order for online payments.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  try {
    const cfg = getSupabaseConfig();
    if (!cfg.hasAdmin) {
      return sendJson(res, 503, { error: 'Database is not configured on the server' });
    }

    const body = await readJson(req);
    const errors = validateCreateOrder(body);
    if (errors.length) return sendJson(res, 400, { error: 'Invalid order', details: errors });

    const paymentMethod = PAYMENT_METHODS.has(String(body.paymentMethod || '').toLowerCase())
      ? String(body.paymentMethod).toLowerCase()
      : 'razorpay';

    const rpConfig = getRazorpayConfig();
    if (paymentMethod !== 'cod' && !rpConfig.hasCheckout) {
      return sendJson(res, 503, {
        error: 'Online payment gateway is not configured on the server. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env or select Cash on Delivery.'
      });
    }

    const normalizedDeliveryAddress = body.deliveryAddress && typeof body.deliveryAddress === 'object'
      ? {
          ...body.deliveryAddress,
          phone: body.deliveryAddress.phone
            ? (normalizePhone(body.deliveryAddress.phone) || String(body.deliveryAddress.phone).trim())
            : ''
        }
      : {};

    const auth = await authenticateRequest(req);
    const orderResult = await supabaseRpc(
      'create_order_atomic',
      {
        p_user_id: auth ? auth.user.id : null,
        p_items: body.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          note: item.note ? String(item.note).slice(0, 300) : ''
        })),
        p_delivery_address: normalizedDeliveryAddress,
        p_payment_method: paymentMethod,
        p_idempotency_key: body.idempotencyKey || null
      },
      { useSecret: true }
    );

    if (!orderResult.idempotentReplay && orderResult.orderId) {
      await supabaseRpc(
        'cleanup_order_history',
        {
          p_user_id: auth ? auth.user.id : null,
          p_new_order_id: orderResult.orderId
        },
        { useSecret: true }
      ).catch(() => null);
    }

    if (paymentMethod === 'cod') {
      return sendJson(res, 201, {
        ok: true,
        order: orderResult
      });
    }

    if (orderResult.idempotentReplay) {
      const existingPayments = await supabaseRest('payments', {
        query: {
          select: 'id,gateway_order_id,status',
          order_id: `eq.${orderResult.orderId}`
        },
        useSecret: true
      }).catch(() => []);
      const paymentRow = Array.isArray(existingPayments) && existingPayments[0] ? existingPayments[0] : null;

      if (paymentRow && (paymentRow.status === 'captured' || orderResult.paymentStatus === 'paid')) {
        return sendJson(res, 200, {
          ok: true,
          alreadyPaid: true,
          gatewayConfigured: true,
          gatewayMode: rpConfig.mode,
          order: orderResult
        });
      }

      if (paymentRow && paymentRow.gateway_order_id) {
        return sendJson(res, 200, {
          ok: true,
          gatewayConfigured: true,
          gatewayMode: rpConfig.mode,
          razorpayKeyId: rpConfig.keyId,
          gatewayOrderId: paymentRow.gateway_order_id,
          order: orderResult
        });
      }
    }

    let gatewayOrder;
    try {
      gatewayOrder = await createRazorpayOrder(
        {
          amountPaise: orderResult.amountPaise,
          receipt: orderResult.orderId,
          notes: {
            goorganic_order_id: orderResult.orderId,
            requested_method: paymentMethod
          }
        },
        rpConfig
      );
    } catch (gatewayError) {
      await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderResult.orderId }, { useSecret: true }).catch(() => {});
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { order_id: `eq.${orderResult.orderId}` },
        body: { status: 'failed' },
        useSecret: true
      }).catch(() => {});
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${orderResult.orderId}` },
        body: { payment_status: 'failed' },
        useSecret: true
      }).catch(() => {});
      throw gatewayError;
    }

    await supabaseRest('payments', {
      method: 'PATCH',
      query: { order_id: `eq.${orderResult.orderId}` },
      body: { gateway_order_id: gatewayOrder.id },
      useSecret: true
    });

    return sendJson(res, 201, {
      ok: true,
      gatewayConfigured: true,
      gatewayMode: rpConfig.mode,
      razorpayKeyId: rpConfig.keyId,
      gatewayOrderId: gatewayOrder.id,
      order: orderResult
    });
  } catch (error) {
    const msg = error.message || 'Could not create order';
    const status = /insufficient stock|unavailable/i.test(msg) ? 422 : (error.status || 500);
    return sendJson(res, status, { error: msg });
  }
}
