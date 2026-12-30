import { sendJson, methodNotAllowed } from '../http.js';
import { getSupabaseConfig } from '../supabase.js';
import { getRazorpayConfig } from '../razorpay.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const cfg = getSupabaseConfig();
  const rp = getRazorpayConfig();
  const ga4MeasurementId = String(process.env.GA4_MEASUREMENT_ID || '').trim();
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  return sendJson(res, 200, {
    ok: true,
    configured: cfg.hasPublic,
    supabaseUrl: cfg.url || null,
    supabasePublishableKey: cfg.publishableKey || null,
    razorpayConfigured: rp.hasCheckout,
    razorpayMode: rp.hasCheckout ? rp.mode : null,
    newsletterMailConfigured: Boolean(resendKey && !/replace/i.test(resendKey)),
    ga4MeasurementId: /^G-[A-Z0-9]{4,20}$/i.test(ga4MeasurementId) ? ga4MeasurementId : null
  }, { cacheControl: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' });
}
