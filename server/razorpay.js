import crypto from 'node:crypto';
import { loadLocalEnv } from './supabase.js';

loadLocalEnv();

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

function isConfiguredValue(value) {
  const trimmed = String(value || '').trim();
  return Boolean(trimmed) && !/replace/i.test(trimmed);
}

export function getRazorpayConfig() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  const validKeyId = isConfiguredValue(keyId) && /^rzp_(?:test|live)_/.test(keyId);
  const validKeySecret = isConfiguredValue(keySecret);
  const validWebhook = isConfiguredValue(webhookSecret);

  return {
    keyId: validKeyId ? keyId : '',
    keySecret: validKeySecret ? keySecret : '',
    webhookSecret: validWebhook ? webhookSecret : '',
    mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
    hasCheckout: Boolean(validKeyId && validKeySecret),
    hasWebhook: Boolean(validWebhook)
  };
}

function timingSafeHexEqual(a, b) {
  const hexA = String(a || '').trim().toLowerCase();
  const hexB = String(b || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hexA) || !/^[a-f0-9]{64}$/.test(hexB)) {
    return false;
  }
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCheckoutSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  keySecret
}) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !keySecret) {
    return false;
  }
  const payload = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expected = crypto.createHmac('sha256', keySecret).update(payload).digest('hex');
  return timingSafeHexEqual(expected, razorpaySignature);
}

export function verifyWebhookSignature(rawBody, signature, webhookSecret) {
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return timingSafeHexEqual(expected, signature);
}

export async function razorpayRequest(apiPath, { method = 'GET', body, headers: extraHeaders } = {}, config = getRazorpayConfig()) {
  if (!config.hasCheckout) {
    const err = new Error('Razorpay checkout credentials are not configured on the server');
    err.status = 503;
    throw err;
  }

  const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');
  const headers = {
    ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}),
    Authorization: `Basic ${auth}`,
    Accept: 'application/json'
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${RAZORPAY_API_BASE}/${apiPath.replace(/^\/+/, '')}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (data.error && data.error.description) || `Razorpay API error (${res.status})`;
    const err = new Error(message);
    err.status = 502;
    err.gatewayCode = data.error && data.error.code ? data.error.code : undefined;
    throw err;
  }
  return data;
}

export async function createRazorpayOrder({ amountPaise, receipt, notes }, config = getRazorpayConfig()) {
  return razorpayRequest(
    'orders',
    {
      method: 'POST',
      body: {
        amount: amountPaise,
        currency: 'INR',
        receipt: String(receipt).slice(0, 40),
        payment_capture: true,
        notes: notes || {}
      }
    },
    config
  );
}

export async function fetchRazorpayPayment(paymentId, config = getRazorpayConfig()) {
  return razorpayRequest(`payments/${encodeURIComponent(paymentId)}`, { method: 'GET' }, config);
}

export async function fetchRazorpayOrderPayments(gatewayOrderId, config = getRazorpayConfig()) {
  return razorpayRequest(`orders/${encodeURIComponent(gatewayOrderId)}/payments`, { method: 'GET' }, config);
}

export async function captureRazorpayPayment(paymentId, amountPaise, config = getRazorpayConfig()) {
  return razorpayRequest(
    `payments/${encodeURIComponent(paymentId)}/capture`,
    {
      method: 'POST',
      body: {
        amount: amountPaise,
        currency: 'INR'
      }
    },
    config
  );
}

export async function fetchRazorpayPaymentRefunds(paymentId, config = getRazorpayConfig()) {
  return razorpayRequest(`payments/${encodeURIComponent(paymentId)}/refunds`, { method: 'GET' }, config);
}

export async function fetchRazorpayRefund(refundId, config = getRazorpayConfig()) {
  return razorpayRequest(`refunds/${encodeURIComponent(refundId)}`, { method: 'GET' }, config);
}

export function sanitizeRazorpayNotes(notes) {
  if (!notes || typeof notes !== 'object') return {};
  const clean = {};
  for (const [rawKey, rawVal] of Object.entries(notes).slice(0, 15)) {
    const key = String(rawKey).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
    if (!key) continue;
    clean[key] = String(rawVal ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 256);
  }
  return clean;
}

export function isValidRazorpayPaymentId(paymentId) {
  return typeof paymentId === 'string' && /^pay_[A-Za-z0-9]{6,64}$/.test(paymentId.trim());
}

export async function refundRazorpayPayment(
  paymentId,
  { amountPaise, notes, receipt, speed = 'normal', idempotencyKey } = {},
  config = getRazorpayConfig()
) {
  const cleanPaymentId = String(paymentId || '').trim();
  if (!isValidRazorpayPaymentId(cleanPaymentId)) {
    const err = new Error('Invalid Razorpay payment ID');
    err.status = 400;
    throw err;
  }

  const body = {
    speed: speed === 'optimum' ? 'optimum' : 'normal'
  };
  if (amountPaise !== undefined && amountPaise !== null) {
    const rounded = Math.round(Number(amountPaise));
    if (!Number.isFinite(rounded) || rounded <= 0) {
      const err = new Error('Refund amount must be a positive integer in paise');
      err.status = 400;
      throw err;
    }
    body.amount = rounded;
  }
  if (receipt) {
    body.receipt = String(receipt).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  }
  if (notes && typeof notes === 'object') {
    body.notes = sanitizeRazorpayNotes(notes);
  }

  const headers = {};
  if (idempotencyKey) {
    headers['X-Razorpay-Idempotency'] = String(idempotencyKey).replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64);
  }

  return razorpayRequest(
    `payments/${encodeURIComponent(cleanPaymentId)}/refund`,
    {
      method: 'POST',
      body,
      headers
    },
    config
  );
}

/**
 * Verifies live Razorpay payment state, enforces server-authoritative amount caps,
 * deduplicates already-refunded payments, and executes an idempotent Razorpay refund.
 */
export async function executeSafeOrderRefund({
  order,
  payRow,
  reason = 'Refund initiated',
  initiatedBy = 'admin',
  config = getRazorpayConfig()
}) {
  if (!order || !order.id) {
    const err = new Error('Order record is required for refund');
    err.status = 400;
    throw err;
  }

  const existingRaw = payRow && typeof payRow.raw_payload === 'object' && payRow.raw_payload ? payRow.raw_payload : null;
  const existingRefundId =
    (existingRaw && typeof existingRaw.id === 'string' && existingRaw.id.startsWith('rfnd_') ? existingRaw.id : null) ||
    existingRaw?.adminRefundMeta?.gatewayRefundId ||
    existingRaw?.customerCancelMeta?.gatewayRefundId ||
    null;

  if (String(order.payment_status || '').toLowerCase() === 'refunded' || String(payRow?.status || '').toLowerCase() === 'refunded') {
    return {
      alreadyRefunded: true,
      gatewayRefundId: existingRefundId,
      refundPayload: existingRaw || { status: 'already_refunded' },
      amountPaise: Number(payRow?.amount_paise || Math.round(Number(order.total_inr || 0) * 100))
    };
  }

  if (!config.hasCheckout) {
    const err = new Error('Razorpay credentials are not configured on the server to process refund');
    err.status = 503;
    throw err;
  }

  const paymentId = String(payRow?.gateway_payment_id || '').trim();
  if (!isValidRazorpayPaymentId(paymentId)) {
    const err = new Error('No valid Razorpay payment ID is linked to this paid order');
    err.status = 409;
    throw err;
  }

  const rpPayment = await fetchRazorpayPayment(paymentId, config);
  if (payRow?.gateway_order_id && rpPayment.order_id && rpPayment.order_id !== payRow.gateway_order_id) {
    const err = new Error('Payment gateway order mismatch; refund blocked for security');
    err.status = 409;
    throw err;
  }

  const totalPaidGatewayPaise = Number(rpPayment.amount || 0);
  const alreadyRefundedGatewayPaise = Number(rpPayment.amount_refunded || 0);
  const remainingPaise = Math.max(0, totalPaidGatewayPaise - alreadyRefundedGatewayPaise);

  const findExistingRefund = async () => {
    const list = await fetchRazorpayPaymentRefunds(paymentId, config).catch(() => null);
    const items = Array.isArray(list?.items) ? list.items : [];
    const latest = items[0] || null;
    return {
      gatewayRefundId: latest?.id || existingRefundId || null,
      refundPayload: latest || { status: 'already_refunded', payment_id: paymentId }
    };
  };

  if (rpPayment.status === 'refunded' || remainingPaise <= 0) {
    const recovered = await findExistingRefund();
    return {
      alreadyRefunded: true,
      gatewayRefundId: recovered.gatewayRefundId,
      refundPayload: recovered.refundPayload,
      amountPaise: alreadyRefundedGatewayPaise || Number(payRow?.amount_paise || 0)
    };
  }

  if (rpPayment.status !== 'captured') {
    const err = new Error(`Payment is in "${rpPayment.status || 'unknown'}" state and cannot be refunded`);
    err.status = 409;
    throw err;
  }

  const orderTotalPaise = Math.round(Number(order.total_inr || 0) * 100);
  const recordedPaise = Number(payRow?.amount_paise || 0) > 0 ? Math.round(Number(payRow.amount_paise)) : totalPaidGatewayPaise;
  const maxAllowedPaise = orderTotalPaise > 0 ? Math.min(recordedPaise, orderTotalPaise) : recordedPaise;
  const safeAmountPaise = Math.min(maxAllowedPaise, remainingPaise);

  if (!Number.isFinite(safeAmountPaise) || safeAmountPaise <= 0) {
    const err = new Error('No refundable balance remaining on this payment');
    err.status = 409;
    throw err;
  }

  const receipt = `refund_${String(order.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 32)}`;
  const idempotencyKey = `refund_${String(order.id)}_${paymentId}`;

  try {
    const refundRes = await refundRazorpayPayment(
      paymentId,
      {
        amountPaise: safeAmountPaise,
        receipt,
        speed: 'normal',
        idempotencyKey,
        notes: {
          order_id: String(order.id),
          initiated_by: initiatedBy,
          reason
        }
      },
      config
    );
    return {
      alreadyRefunded: false,
      gatewayRefundId: refundRes?.id || null,
      refundPayload: refundRes,
      amountPaise: safeAmountPaise
    };
  } catch (rpErr) {
    if (!/already\s+(?:been\s+)?refunded|fully\s+refunded/i.test(rpErr.message || '')) {
      throw rpErr;
    }
    const recovered = await findExistingRefund();
    return {
      alreadyRefunded: true,
      gatewayRefundId: recovered.gatewayRefundId,
      refundPayload: recovered.refundPayload,
      amountPaise: safeAmountPaise
    };
  }
}
