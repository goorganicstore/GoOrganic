import { escapeHtml } from '../src/shared/lib/sanitize.js';

function getMailConfig() {
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  const mailFrom = String(process.env.MAIL_FROM || 'GoOrganic Store <orders@goorganic.co.in>').trim();
  const webhookUrl = String(process.env.NOTIFICATION_WEBHOOK_URL || process.env.REFUND_WEBHOOK_URL || '').trim();
  return {
    resendKey: resendKey && !/replace/i.test(resendKey) ? resendKey : '',
    mailFrom,
    webhookUrl: /^https?:\/\//i.test(webhookUrl) ? webhookUrl : ''
  };
}

async function deliverEmailAndWebhook({ emailTo, subject, html, webhookPayload }) {
  const cfg = getMailConfig();
  const result = {
    inAppReady: true,
    emailSent: false,
    webhookSent: false
  };

  if (cfg.resendKey && emailTo) {
    try {
      const mailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: cfg.mailFrom,
          to: [emailTo],
          subject,
          html
        }),
        signal: AbortSignal.timeout(8000)
      });
      result.emailSent = mailRes.ok;
    } catch {
      result.emailSent = false;
    }
  }

  if (cfg.webhookUrl && webhookPayload) {
    try {
      const whRes = await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(webhookPayload),
        signal: AbortSignal.timeout(6000)
      });
      result.webhookSent = whRes.ok;
    } catch {
      result.webhookSent = false;
    }
  }

  return result;
}

/**
 * Notify customer when an order is accepted or cancelled (via Resend email if configured,
 * optional notification webhook, plus live in-app storefront notifications).
 */
export async function notifyCustomerOrderEvent({ order, eventType, reason = '' }) {
  const customerEmail = String(order?.customerEmail || '').trim();
  const customerName = String(order?.customerName || 'Customer').trim();
  const orderId = String(order?.id || '');
  const formattedAmount = `₹${Number(order?.total ?? 0).toLocaleString('en-IN')}`;
  const isCancelled = eventType === 'cancelled';

  const subject = isCancelled
    ? `Order Cancelled: ${orderId} — GoOrganic Store`
    : `Order Accepted: ${orderId} — Preparing Your GoOrganic Order`;

  const headline = isCancelled
    ? `Order Cancelled — ${escapeHtml(orderId)}`
    : `Order Accepted — ${escapeHtml(orderId)}`;

  const summaryLine = isCancelled
    ? `Your GoOrganic order <strong>${escapeHtml(orderId)}</strong> (${escapeHtml(formattedAmount)}) has been cancelled.`
    : `Good news! Our Anna Nagar store has accepted your GoOrganic order <strong>${escapeHtml(orderId)}</strong> (${escapeHtml(formattedAmount)}) and started preparing your items.`;

  const detailBox = isCancelled
    ? `
      ${reason ? `<p style="margin:0 0 6px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ''}
      <p style="margin:0;">If you already paid online, any eligible refund will be processed to your original payment method within 5–7 business days.</p>
    `
    : `
      <p style="margin:0 0 6px;"><strong>Payment:</strong> ${escapeHtml(order?.paymentMethod || 'Online / Cash on Delivery')}</p>
      <p style="margin:0;">You can track live packing and delivery progress anytime at <a href="https://goorganic.co.in/home#track" style="color:#075C35;">goorganic.co.in/home</a>.</p>
    `;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2d23;">
      <h2 style="color:${isCancelled ? '#b42318' : '#075C35'};margin-bottom:8px;">${headline}</h2>
      <p>Hi ${escapeHtml(customerName)},</p>
      <p>${summaryLine}</p>
      <div style="background:#FFF8ED;border:1px solid #F3D9B1;border-radius:10px;padding:14px;margin:16px 0;">
        ${detailBox}
      </div>
      <p style="font-size:13px;color:#5A665E;">Need help? Reply to this email or call GoOrganic Anna Nagar at +91 73587 07173 / +91 91760 28198.</p>
    </div>
  `;

  return deliverEmailAndWebhook({
    emailTo: customerEmail,
    subject,
    html,
    webhookPayload: {
      event: isCancelled ? 'order.cancelled' : 'order.accepted',
      orderId,
      customerName,
      customerEmail,
      customerPhone: order?.customerPhone || '',
      totalInr: Number(order?.total ?? 0),
      reason: reason || undefined,
      sentAt: new Date().toISOString()
    }
  });
}

/**
 * Notify customer when a refund is initiated (via Resend email if configured,
 * optional notification webhook, plus always persisted in Supabase for live storefront alerts).
 */
export async function notifyCustomerRefund({
  order,
  amountInr,
  reason = 'Refund offered by store',
  gatewayRefundId = null
}) {
  const customerEmail = String(order?.customerEmail || '').trim();
  const customerName = String(order?.customerName || 'Customer').trim();
  const orderId = String(order?.id || '');
  const formattedAmount = `₹${Number(amountInr ?? order?.total ?? 0).toLocaleString('en-IN')}`;
  const isOnlineRefund = Boolean(gatewayRefundId) || String(order?.paymentMethod || '').toUpperCase() !== 'COD';
  const timeline = isOnlineRefund
    ? 'Your refund has been initiated and will reflect in your original payment account within 5–7 business days.'
    : 'Your order has been cancelled and marked refunded with no payment collection required.';

  const subject = `Refund Initiated for GoOrganic Order ${orderId} (${formattedAmount})`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2d23;">
      <h2 style="color:#075C35;margin-bottom:8px;">Refund Initiated — ${escapeHtml(orderId)}</h2>
      <p>Hi ${escapeHtml(customerName)},</p>
      <p>We have initiated a refund of <strong>${escapeHtml(formattedAmount)}</strong> for your GoOrganic order <strong>${escapeHtml(orderId)}</strong>.</p>
      <div style="background:#FFF8ED;border:1px solid #F3D9B1;border-radius:10px;padding:14px;margin:16px 0;">
        <p style="margin:0 0 6px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
        ${gatewayRefundId ? `<p style="margin:0 0 6px;"><strong>Razorpay Refund ID:</strong> ${escapeHtml(gatewayRefundId)}</p>` : ''}
        <p style="margin:0;"><strong>Timeline:</strong> ${escapeHtml(timeline)}</p>
      </div>
      <p style="font-size:13px;color:#5A665E;">Need help? Reply to this email or call GoOrganic Anna Nagar at +91 73587 07173 / +91 91760 28198.</p>
    </div>
  `;

  return deliverEmailAndWebhook({
    emailTo: customerEmail,
    subject,
    html,
    webhookPayload: {
      event: 'order.refund_initiated',
      orderId,
      customerName,
      customerEmail,
      customerPhone: order?.customerPhone || '',
      amountInr: Number(amountInr ?? order?.total ?? 0),
      reason,
      gatewayRefundId,
      timeline,
      sentAt: new Date().toISOString()
    }
  });
}
