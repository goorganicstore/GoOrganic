import crypto from 'node:crypto';
import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, getSupabaseConfig } from '../../supabase.js';
import { enforceRateLimit } from '../../rate-limit.js';
import { escapeHtml } from '../../../src/shared/lib/sanitize.js';

const OTP_TTL_MS = 10 * 60 * 1000;

function getChallengeSecret(supaCfg) {
  const secret = String(
    process.env.JWT_ACCESS_SECRET ||
    supaCfg.secretKey ||
    ''
  ).trim();
  if (!secret || /replace/i.test(secret)) {
    throw new Error('Server signing secret is not configured');
  }
  return secret;
}

function hashOtp(otp, userId, expiresAt, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${userId}:${expiresAt}:${String(otp).trim()}`)
    .digest('hex');
}

function signChallenge(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyChallenge(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

async function verifyCurrentPassword(supaCfg, email, password) {
  const apiKey = supaCfg.publishableKey || supaCfg.secretKey;
  const res = await fetch(`${supaCfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password })
  });
  return res.ok;
}

async function sendOtpEmail({ toEmail, adminName, otpCode }) {
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  const mailFrom = String(process.env.MAIL_FROM || 'GoOrganic Store <orders@goorganic.co.in>').trim();
  if (!resendKey || /replace/i.test(resendKey)) {
    const err = new Error('Email delivery (RESEND_API_KEY) is required to send two-step verification codes.');
    err.status = 503;
    throw err;
  }

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1f2d23;">
      <h2 style="color:#075C35;margin-bottom:8px;">Admin Password Change Verification</h2>
      <p>Hi ${escapeHtml(adminName)},</p>
      <p>Use this 6-digit verification code to confirm changing your GoOrganic Admin password:</p>
      <div style="background:#FFF8ED;border:1px solid #F3D9B1;border-radius:12px;padding:18px;margin:16px 0;text-align:center;">
        <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#075C35;">${escapeHtml(otpCode)}</div>
        <div style="font-size:12px;color:#5A665E;margin-top:6px;">Valid for 10 minutes</div>
      </div>
      <p style="font-size:13px;color:#5A665E;">If you did not request a password change, ignore this email and check your admin account immediately.</p>
    </div>
  `;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: mailFrom,
      to: [toEmail],
      subject: `Your GoOrganic Admin Verification Code: ${otpCode}`,
      html,
      text: `Your GoOrganic Admin password change verification code is: ${otpCode} (valid for 10 minutes).`
    }),
    signal: AbortSignal.timeout(10000)
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data?.message || `Could not send verification email (HTTP ${res.status})`);
    err.status = 502;
    throw err;
  }
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return methodNotAllowed(res, ['POST']);
    }

    const auth = await requireAdmin(req);
    if (auth.isDev || !auth.user?.id) {
      return sendJson(res, 400, {
        error: 'Sign in with a live Supabase admin account (not localhost dev bypass) to change your password.'
      });
    }

    const supaCfg = getSupabaseConfig();
    if (!supaCfg.hasAdmin) {
      return sendJson(res, 503, { error: 'SUPABASE_SECRET_KEY is required on the server to update passwords.' });
    }

    const adminEmail = String(auth.profile?.email || auth.user.email || '').trim().toLowerCase();
    const adminName = String(auth.profile?.full_name || 'GoOrganic Admin').trim();
    const userId = auth.user.id;
    if (!enforceRateLimit(req, res, { scope: 'admin-2fa-pw', limit: 8, windowMs: 10 * 60_000, extraKey: userId })) return;
    const secret = getChallengeSecret(supaCfg);

    const body = await readJson(req);
    const action = String(body.action || '').trim().toLowerCase();

    if (action === 'request-otp') {
      const currentPassword = String(body.currentPassword || '');
      if (!currentPassword) {
        return sendJson(res, 400, { error: 'Current password is required' });
      }
      const valid = await verifyCurrentPassword(supaCfg, adminEmail, currentPassword);
      if (!valid) {
        return sendJson(res, 401, { error: 'Current password is incorrect' });
      }

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const expiresAt = Date.now() + OTP_TTL_MS;
      const otpHash = hashOtp(otpCode, userId, expiresAt, secret);

      await sendOtpEmail({ toEmail: adminEmail, adminName, otpCode });

      const challengeToken = signChallenge({ userId, email: adminEmail, expiresAt, otpHash }, secret);
      return sendJson(res, 200, {
        ok: true,
        challengeToken,
        email: adminEmail,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000)
      });
    }

    if (action === 'confirm') {
      const challengeToken = String(body.challengeToken || '');
      const otpCode = String(body.otpCode || '').trim();
      const newPassword = String(body.newPassword || '');
      const confirmPassword = String(body.confirmPassword || '');

      if (!challengeToken || !/^\d{6}$/.test(otpCode)) {
        return sendJson(res, 400, { error: 'Enter the 6-digit verification code sent to your admin email' });
      }
      if (newPassword.length < 6) {
        return sendJson(res, 400, { error: 'New password must be at least 6 characters' });
      }
      if (newPassword !== confirmPassword) {
        return sendJson(res, 400, { error: 'New password and confirmation do not match' });
      }

      const challenge = verifyChallenge(challengeToken, secret);
      if (!challenge || challenge.userId !== userId) {
        return sendJson(res, 401, { error: 'Invalid verification session. Please request a new code.' });
      }
      if (Date.now() > Number(challenge.expiresAt || 0)) {
        return sendJson(res, 401, { error: 'Verification code expired. Please request a new code.' });
      }

      const expectedHash = hashOtp(otpCode, userId, challenge.expiresAt, secret);
      const a = Buffer.from(String(challenge.otpHash || ''));
      const b = Buffer.from(expectedHash);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return sendJson(res, 401, { error: 'Incorrect 6-digit verification code' });
      }

      const updateRes = await fetch(`${supaCfg.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: {
          apikey: supaCfg.secretKey,
          Authorization: `Bearer ${supaCfg.secretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ password: newPassword })
      });
      const updateData = await updateRes.json().catch(() => ({}));
      if (!updateRes.ok) {
        return sendJson(res, updateRes.status || 400, {
          error: updateData?.msg || updateData?.message || 'Could not update password in Supabase Auth'
        });
      }

      return sendJson(res, 200, {
        ok: true,
        message: 'Password updated successfully with two-step verification.'
      });
    }

    return sendJson(res, 400, { error: 'Invalid action. Use "request-otp" or "confirm".' });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Could not process password change' });
  }
}
