import crypto from 'node:crypto';
import { sendJson, methodNotAllowed, readRawBody } from '../../server/http.js';
import { getSupabaseConfig, supabaseRest, supabaseRpc } from '../../server/supabase.js';
import { getRazorpayConfig, verifyWebhookSignature } from '../../server/razorpay.js';

export const config = {
  api: {
    bodyParser: false
  }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const rpConfig = getRazorpayConfig();
  if (!rpConfig.hasWebhook) {
    return sendJson(res, 503, { error: 'Webhook secret is not configured' });
  }

  const signature = req.headers['x-razorpay-signature'];
  if (!signature || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) {
    return sendJson(res, 400, { error: 'Missing signature' });
  }

  const raw = await readRawBody(req);
  if (!verifyWebhookSignature(raw, signature, rpConfig.webhookSecret)) {
    return sendJson(res, 401, { error: 'Invalid signature' });
  }

  let event;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON' });
  }

  const eventName = event && event.event ? String(event.event) : null;
  const eventId = req.headers['x-razorpay-event-id']
    ? String(req.headers['x-razorpay-event-id'])
    : crypto.createHash('sha256').update(raw).digest('hex');

  const cfg = getSupabaseConfig();
  if (!cfg.hasAdmin) {
    return sendJson(res, 200, { received: true, event: eventName });
  }

  const paymentEntity = event?.payload?.payment?.entity || {};
  const orderEntity = event?.payload?.order?.entity || {};
  const refundEntity = event?.payload?.refund?.entity || {};
  const gatewayOrderId = paymentEntity.order_id || orderEntity.id || null;
  const gatewayPaymentId = paymentEntity.id || refundEntity.payment_id || null;

  let paymentRow = null;
  if (gatewayOrderId) {
    const rows = await supabaseRest('payments', {
      query: { select: 'id,order_id,status,webhook_event_id', gateway_order_id: `eq.${gatewayOrderId}` },
      useSecret: true
    }).catch(() => []);
    paymentRow = Array.isArray(rows) && rows[0] ? rows[0] : null;
  } else if (gatewayPaymentId) {
    const rows = await supabaseRest('payments', {
      query: { select: 'id,order_id,status,webhook_event_id', gateway_payment_id: `eq.${gatewayPaymentId}` },
      useSecret: true
    }).catch(() => []);
    paymentRow = Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  if (paymentRow && paymentRow.webhook_event_id !== eventId) {
    if (eventName === 'payment.captured' || eventName === 'order.paid') {
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: {
          status: 'captured',
          gateway_payment_id: gatewayPaymentId || undefined,
          webhook_event_id: eventId,
          raw_payload: event
        },
        useSecret: true
      });
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.order_id}`, status: 'eq.Pending' },
        body: { payment_status: 'paid', status: 'Processing' },
        useSecret: true
      }).catch(() => {});
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.order_id}` },
        body: { payment_status: 'paid' },
        useSecret: true
      });
    } else if (eventName === 'payment.authorized' && paymentRow.status !== 'captured') {
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: {
          status: 'authorized',
          gateway_payment_id: gatewayPaymentId || undefined,
          webhook_event_id: eventId,
          raw_payload: event
        },
        useSecret: true
      });
    } else if (eventName === 'payment.failed' && paymentRow.status !== 'captured') {
      const orderRows = await supabaseRest('orders', {
        query: { select: 'id,status,payment_status', id: `eq.${paymentRow.order_id}` },
        useSecret: true
      }).catch(() => []);
      const orderRow = Array.isArray(orderRows) && orderRows[0] ? orderRows[0] : null;

      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: {
          status: 'failed',
          gateway_payment_id: gatewayPaymentId || undefined,
          webhook_event_id: eventId,
          raw_payload: event
        },
        useSecret: true
      });

      if (orderRow && orderRow.status === 'Pending' && orderRow.payment_status === 'pending') {
        await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderRow.id }, { useSecret: true }).catch(() => {});
        await supabaseRest('orders', {
          method: 'PATCH',
          query: { id: `eq.${orderRow.id}` },
          body: { payment_status: 'failed' },
          useSecret: true
        }).catch(() => {});
      }
    } else if (eventName === 'refund.processed' || eventName === 'refund.created') {
      await supabaseRest('payments', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.id}` },
        body: {
          status: 'refunded',
          webhook_event_id: eventId,
          raw_payload: event
        },
        useSecret: true
      });
      await supabaseRest('orders', {
        method: 'PATCH',
        query: { id: `eq.${paymentRow.order_id}` },
        body: { payment_status: 'refunded' },
        useSecret: true
      });
    }
  }

  return sendJson(res, 200, { received: true, event: eventName });
}
