import { sendJson, methodNotAllowed } from '../server/http.js';
import { getSupabaseConfig } from '../server/supabase.js';
import { getRazorpayConfig } from '../server/razorpay.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const cfg = getSupabaseConfig();
  const rp = getRazorpayConfig();
  const ga4MeasurementId = String(process.env.GA4_MEASUREMENT_ID || '').trim();
  return sendJson(res, 200, {
    ok: true,
    configured: cfg.hasPublic,
    supabaseUrl: cfg.url || null,
    supabasePublishableKey: cfg.publishableKey || null,
    razorpayConfigured: rp.hasCheckout,
    razorpayMode: rp.hasCheckout ? rp.mode : null,
    ga4MeasurementId: /^G-[A-Z0-9]{4,20}$/i.test(ga4MeasurementId) ? ga4MeasurementId : null
  });
}
