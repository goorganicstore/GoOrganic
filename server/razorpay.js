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

export async function razorpayRequest(apiPath, { method = 'GET', body } = {}, config = getRazorpayConfig()) {
  if (!config.hasCheckout) {
    const err = new Error('Razorpay checkout credentials are not configured on the server');
    err.status = 503;
    throw err;
  }

  const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');
  const headers = {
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

export async function refundRazorpayPayment(paymentId, { amountPaise, notes } = {}, config = getRazorpayConfig()) {
  const body = {};
  if (Number.isFinite(Number(amountPaise)) && Number(amountPaise) > 0) {
    body.amount = Math.round(Number(amountPaise));
  }
  if (notes && typeof notes === 'object') {
    body.notes = notes;
  }
  return razorpayRequest(
    `payments/${encodeURIComponent(paymentId)}/refund`,
    {
      method: 'POST',
      body
    },
    config
  );
}
