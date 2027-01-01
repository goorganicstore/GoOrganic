import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readJson } from '../server/http.js';
import { enforceRateLimit } from '../server/rate-limit.js';
import {
  verifyWebhookSignature,
  isValidRazorpayPaymentId,
  sanitizeRazorpayNotes,
  refundRazorpayPayment,
  executeSafeOrderRefund
} from '../server/razorpay.js';

// 1. Unit test: readJson enforces maxBytes (413)
{
  const fakeReq = new EventEmitter();
  const promise = readJson(fakeReq, { maxBytes: 16 });
  fakeReq.destroy = () => {};
  fakeReq.emit('data', Buffer.from('01234567890123456789'));
  await assert.rejects(promise, (err) => err && err.status === 413);
}

// 2. Unit test: enforceRateLimit blocks after limit with 429
{
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(txt = '') { this.body = txt; }
  });
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(enforceRateLimit(req, makeRes(), { scope: 'sec-test', limit: 2, windowMs: 60_000 }), true);
  assert.equal(enforceRateLimit(req, makeRes(), { scope: 'sec-test', limit: 2, windowMs: 60_000 }), true);
  const blockedRes = makeRes();
  assert.equal(enforceRateLimit(req, blockedRes, { scope: 'sec-test', limit: 2, windowMs: 60_000 }), false);
  assert.equal(blockedRes.statusCode, 429);
  assert.ok(Number(blockedRes.headers['retry-after']) >= 1);
}

// 3. Dynamic HTTP regression tests against isolated localhost server
const port = '3098';
const srv = spawn(process.execPath, ['scripts/dev-server.mjs'], {
  env: { ...process.env, PORT: port },
  stdio: ['ignore', 'pipe', 'pipe']
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Dev server startup timeout')), 6000);
  srv.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening on port')) {
      clearTimeout(timer);
      resolve();
    }
  });
  srv.stderr.on('data', (chunk) => process.stderr.write(chunk));
  srv.on('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`Dev server exited early with code ${code}`));
  });
});

try {
  const base = `http://127.0.0.1:${port}`;

  // Static internal file exposure blocked
  for (const path of ['/server/supabase.js', '/.env', '/.git/config', '/package.json', '/supabase/migrations/0001_core_schema.sql', '/%ZZ']) {
    const r = await fetch(base + path);
    assert.equal(r.status, 400, `Expected 400 for internal path ${path}, got ${r.status}`);
  }

  // Unauthenticated admin & porter endpoints rejected with 401
  const protectedGets = ['/api/admin/orders', '/api/admin/products', '/api/admin/categories', '/api/admin/inventory', '/api/admin/admins', '/api/orders/my-orders'];
  for (const p of protectedGets) {
    const r = await fetch(base + p);
    assert.equal(r.status, 401, `Expected 401 for ${p}, got ${r.status}`);
  }

  const protectedPosts = ['/api/orders/cancel-order', '/api/admin/upload', '/api/admin/newsletter', '/api/admin/change-password'];
  for (const p of protectedPosts) {
    const r = await fetch(base + p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(r.status, 401, `Expected 401 for ${p}, got ${r.status}`);
  }

  // Forged bearer token rejected
  const forged = await fetch(base + '/api/admin/orders', {
    headers: { Authorization: 'Bearer forged.jwt.token' }
  });
  assert.equal(forged.status, 401);

  // CORS allowlist on /api/site-config
  const evilCors = await fetch(base + '/api/site-config', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' }
  });
  assert.equal(evilCors.status, 204);
  assert.equal(evilCors.headers.get('access-control-allow-origin'), null);

  const goodCors = await fetch(base + '/api/site-config', {
    method: 'OPTIONS',
    headers: { Origin: 'https://goorganic.co.in' }
  });
  assert.equal(goodCors.status, 204);
  assert.equal(goodCors.headers.get('access-control-allow-origin'), 'https://goorganic.co.in');

  // Security headers present
  const health = await fetch(base + '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');

  // Malformed JSON rejected cleanly without stack trace
  const badJson = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid'
  });
  assert.equal(badJson.status, 400);
  const badJsonBody = await badJson.json();
  assert.equal(badJsonBody.error, 'Invalid JSON');

  // Razorpay refund & webhook security unit tests
  {
    const secret = 'test_webhook_secret_123456';
    const rawPayload = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_test123' } } } });
    const validSig = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
    assert.equal(verifyWebhookSignature(rawPayload, validSig, secret), true);
    assert.equal(verifyWebhookSignature(rawPayload + ' ', validSig, secret), false);
    assert.equal(verifyWebhookSignature(rawPayload, '0'.repeat(64), secret), false);

    assert.equal(isValidRazorpayPaymentId('pay_ABC123xyz'), true);
    assert.equal(isValidRazorpayPaymentId('order_ABC123xyz'), false);
    assert.equal(isValidRazorpayPaymentId('pay_bad/../../id'), false);

    const cleanNotes = sanitizeRazorpayNotes({ ' reason\n': 'Customer\trefund ', empty: '' });
    assert.equal(cleanNotes.reason, 'Customer refund');

    const fakeConfig = { keyId: 'rzp_test_12345678', keySecret: 'secret123', webhookSecret: '', mode: 'test', hasCheckout: true, hasWebhook: false };
    await assert.rejects(
      refundRazorpayPayment('invalid_id', { amountPaise: 1000 }, fakeConfig),
      (err) => err && err.status === 400
    );
    await assert.rejects(
      refundRazorpayPayment('pay_ABC123xyz', { amountPaise: -50 }, fakeConfig),
      (err) => err && err.status === 400
    );

    const idemRes = await executeSafeOrderRefund({
      order: { id: 'ord_1', payment_status: 'refunded', total_inr: 100 },
      payRow: { id: 'p_1', status: 'refunded', amount_paise: 10000, raw_payload: { id: 'rfnd_existing1' } },
      config: fakeConfig
    });
    assert.equal(idemRes.alreadyRefunded, true);
    assert.equal(idemRes.gatewayRefundId, 'rfnd_existing1');

    await assert.rejects(
      executeSafeOrderRefund({
        order: { id: 'ord_2', payment_status: 'paid', total_inr: 100 },
        payRow: { id: 'p_2', status: 'captured', gateway_payment_id: '', amount_paise: 10000 },
        config: fakeConfig
      }),
      (err) => err && err.status === 409
    );
  }

  // Webhook endpoint rejects missing / invalid Razorpay signatures
  {
    const missingSig = await fetch(base + '/api/checkout/verify-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.ok([400, 503].includes(missingSig.status), `Expected 400 or 503 for missing webhook signature, got ${missingSig.status}`);

    const badSig = await fetch(base + '/api/checkout/verify-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'a'.repeat(64) },
      body: '{}'
    });
    assert.ok([401, 503].includes(badSig.status), `Expected 401 or 503 for invalid webhook signature, got ${badSig.status}`);
  }

  console.log('ALL_SECURITY_REGRESSION_TESTS_PASSED');
} finally {
  srv.kill();
}
