import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseRest } from '../../supabase.js';
import { escapeHtml } from '../../../src/shared/lib/sanitize.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeHeaderName(name) {
  return String(name || 'GoOrganic Store')
    .replace(/[\r\n<>"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'GoOrganic Store';
}

function parseEmailAddress(raw) {
  const str = String(raw || '').trim();
  const match = str.match(/<([^<>]+)>/);
  const email = (match ? match[1] : str).trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : '';
}

function buildNewsletterHtml({ subject, message, adminName, adminEmail }) {
  const paragraphs = String(message || '')
    .trim()
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n').map((line) => escapeHtml(line)).join('<br>');
      return `<p style="margin:0 0 14px;line-height:1.65;color:#223026;font-size:15px;">${lines}</p>`;
    })
    .join('');

  return `
    <div style="background:#FAF7F0;padding:24px 12px;font-family:'DM Sans',Arial,sans-serif;">
      <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #EFE4D4;border-radius:16px;overflow:hidden;">
        <div style="background:#075C35;padding:22px 26px;color:#FFFFFF;">
          <div style="font-size:12px;letter-spacing:1.4px;text-transform:uppercase;opacity:0.85;font-weight:700;">GoOrganic Store · Anna Nagar, Chennai</div>
          <h1 style="margin:6px 0 0;font-size:22px;line-height:1.3;font-weight:700;color:#FFFFFF;">${escapeHtml(subject)}</h1>
        </div>
        <div style="padding:24px 26px;">
          ${paragraphs || '<p style="margin:0;color:#223026;">Greetings from GoOrganic Store!</p>'}
          <div style="margin-top:22px;padding-top:16px;border-top:1px solid #EFE4D4;">
            <a href="https://goorganic.co.in/shop" style="display:inline-block;background:#089048;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:11px 20px;border-radius:8px;">Shop Fresh Organic Catalogue</a>
          </div>
        </div>
        <div style="background:#FFF8ED;padding:16px 26px;border-top:1px solid #EFE4D4;font-size:12px;color:#5A665E;line-height:1.5;">
          <div>Sent by <strong>${escapeHtml(adminName)}</strong> (${escapeHtml(adminEmail)})</div>
          <div style="margin-top:4px;">You are receiving this email because you subscribed to the GoOrganic Store newsletter at <a href="https://goorganic.co.in" style="color:#075C35;">goorganic.co.in</a>.</div>
        </div>
      </div>
    </div>
  `;
}

async function sendViaResend({ apiKey, from, replyTo, to, subject, html, text }) {
  const payload = {
    from,
    to: [to],
    subject,
    html,
    text
  };
  if (replyTo && EMAIL_RE.test(replyTo)) {
    payload.reply_to = replyTo;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000)
  });

  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    status: res.status,
    id: data?.id || null,
    error: data?.message || data?.error || (!res.ok ? `Resend HTTP ${res.status}` : '')
  };
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return methodNotAllowed(res, ['POST']);
    }

    const auth = await requireAdmin(req);
    const adminEmail = String(auth.profile?.email || auth.user?.email || '').trim().toLowerCase();
    const adminName = sanitizeHeaderName(auth.profile?.full_name || auth.user?.user_metadata?.full_name || 'GoOrganic Admin');

    const resendKey = String(process.env.RESEND_API_KEY || '').trim();
    if (!resendKey || /replace/i.test(resendKey)) {
      return sendJson(res, 503, {
        error: 'Email delivery is not configured yet. Add RESEND_API_KEY in .env / Vercel Environment Variables.'
      });
    }

    const body = await readJson(req);
    const subject = String(body.subject || '').trim().slice(0, 180);
    const message = String(body.message || '').trim().slice(0, 20000);
    const sendToAll = Boolean(body.sendToAll);
    const requestedEmails = Array.isArray(body.recipientEmails)
      ? Array.from(new Set(body.recipientEmails.map((e) => String(e || '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e))))
      : [];

    if (!subject || subject.length < 2) {
      return sendJson(res, 400, { error: 'Email subject is required' });
    }
    if (!message || message.length < 5) {
      return sendJson(res, 400, { error: 'Email message is required' });
    }
    if (!sendToAll && requestedEmails.length === 0) {
      return sendJson(res, 400, { error: 'Select at least one subscriber or choose All Active Subscribers' });
    }

    const rows = await supabaseRest('newsletter_subscribers', {
      query: {
        select: 'id,email,status',
        status: 'eq.subscribed',
        order: 'created_at.desc'
      },
      useSecret: true
    });
    const activeSubscribers = Array.isArray(rows) ? rows : [];
    const activeSet = new Set(activeSubscribers.map((r) => String(r.email || '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)));

    const recipients = sendToAll
      ? Array.from(activeSet)
      : requestedEmails.filter((email) => activeSet.has(email));

    if (recipients.length === 0) {
      return sendJson(res, 400, { error: 'No active subscribed recipients found for your selection' });
    }

    const configuredMailFrom = String(process.env.MAIL_FROM || 'GoOrganic Store <orders@goorganic.co.in>').trim();
    const fallbackEmail = parseEmailAddress(configuredMailFrom) || 'orders@goorganic.co.in';
    const isRealAdminEmail = EMAIL_RE.test(adminEmail) && !adminEmail.endsWith('@localhost');

    const primaryFrom = isRealAdminEmail
      ? `${adminName} <${adminEmail}>`
      : `${adminName} <${fallbackEmail}>`;
    const fallbackFrom = `${adminName} via GoOrganic <${fallbackEmail}>`;
    const replyTo = isRealAdminEmail ? adminEmail : fallbackEmail;

    const html = buildNewsletterHtml({
      subject,
      message,
      adminName,
      adminEmail: isRealAdminEmail ? adminEmail : fallbackEmail
    });
    const text = `${subject}\n\n${message}\n\n---\nSent by ${adminName} (${isRealAdminEmail ? adminEmail : fallbackEmail})\nGoOrganic Store · https://goorganic.co.in`;

    let activeFrom = primaryFrom;
    let usedFallback = false;
    let sentCount = 0;
    let failedCount = 0;
    const errors = [];

    for (let i = 0; i < recipients.length; i += 1) {
      const recipient = recipients[i];
      let attempt = await sendViaResend({
        apiKey: resendKey,
        from: activeFrom,
        replyTo,
        to: recipient,
        subject,
        html,
        text
      });

      // If Resend rejects the admin login domain as unverified (403/422), retry using verified MAIL_FROM with Reply-To set to admin's login email
      if (!attempt.ok && !usedFallback && activeFrom !== fallbackFrom && (attempt.status === 403 || attempt.status === 422)) {
        const retry = await sendViaResend({
          apiKey: resendKey,
          from: fallbackFrom,
          replyTo,
          to: recipient,
          subject,
          html,
          text
        });
        if (retry.ok) {
          activeFrom = fallbackFrom;
          usedFallback = true;
          attempt = retry;
        }
      }

      if (attempt.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        if (errors.length < 5) {
          errors.push(`${recipient}: ${attempt.error || 'Delivery failed'}`);
        }
      }
    }

    if (sentCount === 0) {
      return sendJson(res, 502, {
        error: errors[0] || 'Could not deliver newsletter email via Resend',
        sentCount,
        failedCount,
        totalRecipients: recipients.length,
        fromUsed: activeFrom,
        replyTo,
        usedFallback,
        errors
      });
    }

    return sendJson(res, 200, {
      ok: true,
      sentCount,
      failedCount,
      totalRecipients: recipients.length,
      adminEmail: isRealAdminEmail ? adminEmail : fallbackEmail,
      fromUsed: activeFrom,
      replyTo,
      usedFallback,
      errors
    });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Failed to send newsletter' });
  }
}
