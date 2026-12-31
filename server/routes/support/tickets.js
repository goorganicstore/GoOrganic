import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { enforceRateLimit } from '../../rate-limit.js';
import {
  authenticateRequest,
  requireUser,
  requireAdmin,
  supabaseRest
} from '../../supabase.js';

const TICKET_STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const auth = await requireUser(req);
      const isAdmin = Boolean(auth.profile && auth.profile.role === 'admin');
      const query = {
        select: 'id,user_id,order_id,category,subject,message,contact_email,status,created_at,updated_at',
        order: 'created_at.desc'
      };
      if (!isAdmin) {
        query.user_id = `eq.${auth.user.id}`;
      }
      const rows = await supabaseRest('support_tickets', { query, useSecret: true });
      const tickets = (Array.isArray(rows) ? rows : []).map((t) => ({
        id: t.id,
        userId: t.user_id || null,
        orderId: t.order_id || null,
        category: t.category,
        subject: t.subject,
        message: t.message,
        contactEmail: t.contact_email || '',
        status: t.status,
        createdAt: t.created_at,
        updatedAt: t.updated_at
      }));
      return sendJson(res, 200, { ok: true, tickets });
    }

    if (req.method === 'PATCH') {
      await requireAdmin(req);
      const body = await readJson(req);
      const id = String(body.id || '').trim();
      const status = String(body.status || '').trim();
      if (!id || !TICKET_STATUSES.has(status)) {
        return sendJson(res, 400, { error: 'Valid ticket id and status are required' });
      }
      await supabaseRest('support_tickets', {
        method: 'PATCH',
        query: { id: `eq.${id}` },
        body: { status },
        useSecret: true
      });
      return sendJson(res, 200, { ok: true, id, status });
    }

    if (req.method !== 'POST') return methodNotAllowed(res, ['GET', 'POST', 'PATCH']);
    if (!enforceRateLimit(req, res, { scope: 'support-ticket', limit: 15, windowMs: 10 * 60_000 })) return;

    const body = await readJson(req);
    const category = String(body.category || '').trim().slice(0, 60);
    const subject = String(body.subject || '').trim().slice(0, 160);
    const message = String(body.message || '').trim().slice(0, 3000);
    const orderId = body.orderId ? String(body.orderId).trim().slice(0, 80) : null;

    if (!category || !subject || !message) {
      return sendJson(res, 400, { error: 'Category, subject, and message are required' });
    }

    const auth = await authenticateRequest(req);
    let resolvedOrderId = null;
    if (orderId) {
      if (!auth) {
        return sendJson(res, 401, { error: 'Please sign in to raise a ticket against an Order ID.' });
      }
      const normalizedId = orderId.toUpperCase();
      const matchedOrders = await supabaseRest('orders', {
        query: { select: 'id,user_id', id: `eq.${normalizedId}` },
        useSecret: true
      }).catch(() => []);
      const matched = Array.isArray(matchedOrders) && matchedOrders[0] ? matchedOrders[0] : null;
      const isAdmin = Boolean(auth.profile && auth.profile.role === 'admin');
      if (!matched || (!isAdmin && matched.user_id !== auth.user.id)) {
        return sendJson(res, 400, {
          error: 'Invalid Order ID. Please enter a valid Order ID from your Orders list.'
        });
      }
      resolvedOrderId = matched.id;
    }

    const rows = await supabaseRest('support_tickets', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        user_id: auth ? auth.user.id : null,
        order_id: resolvedOrderId,
        category,
        subject,
        message,
        contact_email: (auth && auth.user.email) || String(body.email || '').trim().slice(0, 120)
      },
      useSecret: true
    });

    const ticket = Array.isArray(rows) && rows[0] ? rows[0] : null;
    return sendJson(res, 201, { ok: true, ticketId: ticket ? ticket.id : null });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Support ticket error' });
  }
}
