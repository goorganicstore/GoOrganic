import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseRest, supabaseRpc, mapDbOrder } from '../../supabase.js';
import { getRazorpayConfig, executeSafeOrderRefund } from '../../razorpay.js';
import { notifyCustomerRefund, notifyCustomerOrderEvent } from '../../notify.js';

const ORDER_STATUSES = ['Pending', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded', 'cod'];
const DELIVERY_PROVIDERS = ['porter', 'self', 'store_pickup'];
const DELIVERY_STATUSES = ['awaiting_quote', 'quoted', 'assigned', 'picked_up', 'in_transit', 'delivered', 'cancelled'];

function getPrimaryAdminEmail() {
  return String(process.env.PRIMARY_ADMIN_EMAIL || 'organicstorego@gmail.com').trim().toLowerCase();
}

export default async function handler(req, res) {
  try {
    const auth = await requireAdmin(req);

    if (req.method === 'GET') {
      const [rows, profileRows] = await Promise.all([
        supabaseRest('orders', {
          query: {
            select: 'id,user_id,status,payment_method,payment_status,subtotal_inr,delivery_fee_inr,total_inr,customer_name,customer_email,customer_phone,delivery_address,created_at,updated_at,order_items(product_id,product_name,unit,unit_price_inr,quantity,line_total_inr,note),deliveries(provider,quote_id,partner_order_id,tracking_id,tracking_url,status,fare_inr,eta),payments(id,provider,gateway_payment_id,amount_paise,status,raw_payload,updated_at)',
            order: 'created_at.desc'
          },
          useSecret: true
        }),
        supabaseRest('profiles', {
          query: {
            select: 'id,full_name,email,phone,role,created_at',
            order: 'created_at.desc'
          },
          useSecret: true
        }).catch(() => [])
      ]);
      return sendJson(res, 200, {
        ok: true,
        orders: (Array.isArray(rows) ? rows : []).map(mapDbOrder),
        profiles: Array.isArray(profileRows) ? profileRows.map((p) => ({
          id: p.id,
          name: p.full_name || '',
          email: p.email || '',
          phone: p.phone || '',
          role: p.role || 'customer',
          createdAt: p.created_at
        })) : []
      });
    }

    if (req.method === 'PATCH') {
      const body = await readJson(req);
      const orderId = String(body.orderId || '').trim();
      if (!orderId) {
        return sendJson(res, 400, { error: 'orderId is required' });
      }

      const action = body.action !== undefined ? String(body.action).trim().toLowerCase() : undefined;
      const status = body.status !== undefined ? String(body.status).trim() : undefined;
      const paymentStatus = body.paymentStatus !== undefined ? String(body.paymentStatus).trim().toLowerCase() : undefined;
      const refundReason = body.refundReason !== undefined ? String(body.refundReason).trim().slice(0, 200) : 'Refund offered by store admin';
      const dispatch = body.dispatch && typeof body.dispatch === 'object' ? body.dispatch : null;

      if (action && !['accept', 'refund'].includes(action)) {
        return sendJson(res, 400, { error: 'Invalid order action' });
      }
      if (status !== undefined && !ORDER_STATUSES.includes(status)) {
        return sendJson(res, 400, { error: 'Invalid order status' });
      }
      if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
        return sendJson(res, 400, { error: 'Invalid payment status' });
      }
      if (!action && status === undefined && paymentStatus === undefined && !dispatch) {
        return sendJson(res, 400, { error: 'Provide action, status, paymentStatus, or dispatch updates' });
      }

      const prevRows = await supabaseRest('orders', {
        query: { select: 'id,status,payment_status,total_inr', id: `eq.${orderId}`, limit: 1 },
        useSecret: true
      });
      const prevOrder = Array.isArray(prevRows) && prevRows[0] ? prevRows[0] : null;
      if (!prevOrder) {
        return sendJson(res, 404, { error: 'Order not found' });
      }
      const prevStatus = String(prevOrder.status || '');

      let gatewayRefundId = null;
      if (action === 'refund') {
        const payRows = await supabaseRest('payments', {
          query: {
            select: 'id,provider,gateway_order_id,gateway_payment_id,amount_paise,status,raw_payload',
            order_id: `eq.${orderId}`,
            order: 'created_at.desc',
            limit: 1
          },
          useSecret: true
        });
        const payRow = Array.isArray(payRows) && payRows[0] ? payRows[0] : null;
        const isOnlineCaptured =
          payRow &&
          payRow.gateway_payment_id &&
          (payRow.status === 'captured' || (payRow.status === 'refunded' && prevOrder.payment_status === 'refunded'));

        if (isOnlineCaptured || (String(prevOrder.payment_status || '').toLowerCase() === 'paid' && payRow?.gateway_payment_id)) {
          const refundResult = await executeSafeOrderRefund({
            order: prevOrder,
            payRow,
            reason: refundReason,
            initiatedBy: 'admin',
            config: getRazorpayConfig()
          });
          gatewayRefundId = refundResult.gatewayRefundId || null;
          await supabaseRest('payments', {
            method: 'PATCH',
            query: { id: `eq.${payRow.id}` },
            body: {
              status: 'refunded',
              raw_payload: {
                ...(refundResult.refundPayload && typeof refundResult.refundPayload === 'object' ? refundResult.refundPayload : {}),
                adminRefundMeta: {
                  reason: refundReason,
                  gatewayRefundId,
                  amountPaise: refundResult.amountPaise,
                  alreadyRefunded: Boolean(refundResult.alreadyRefunded),
                  initiatedAt: new Date().toISOString()
                }
              }
            },
            useSecret: true
          });
        } else if (payRow && payRow.status !== 'refunded') {
          await supabaseRest('payments', {
            method: 'PATCH',
            query: { id: `eq.${payRow.id}` },
            body: {
              status: 'refunded',
              raw_payload: {
                ...(payRow.raw_payload && typeof payRow.raw_payload === 'object' ? payRow.raw_payload : {}),
                adminRefundMeta: {
                  reason: refundReason,
                  gatewayRefundId: null,
                  initiatedAt: new Date().toISOString()
                }
              }
            },
            useSecret: true
          }).catch(() => {});
        }

        await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderId }, { useSecret: true });
        await Promise.all([
          supabaseRest('orders', {
            method: 'PATCH',
            query: { id: `eq.${orderId}` },
            body: { payment_status: 'refunded' },
            useSecret: true
          }),
          supabaseRest('deliveries', {
            method: 'PATCH',
            query: { order_id: `eq.${orderId}` },
            body: { status: 'cancelled' },
            useSecret: true
          }).catch(() => {})
        ]);
      }

      if (action === 'accept' && !dispatch) {
        const existingDel = await supabaseRest('deliveries', {
          query: { select: 'id,status', order_id: `eq.${orderId}`, limit: 1 },
          useSecret: true
        }).catch(() => []);
        const delRow = Array.isArray(existingDel) && existingDel[0] ? existingDel[0] : null;
        if (!delRow) {
          await supabaseRest('deliveries', {
            method: 'POST',
            body: { order_id: orderId, provider: 'self', status: 'quoted' },
            useSecret: true
          }).catch(() => {});
        } else if (delRow.status === 'awaiting_quote') {
          await supabaseRest('deliveries', {
            method: 'PATCH',
            query: { id: `eq.${delRow.id}` },
            body: { status: 'quoted' },
            useSecret: true
          }).catch(() => {});
        }
      }

      if (action !== 'refund' && status === 'Cancelled') {
        await supabaseRpc('cancel_order_and_restore_stock', { p_order_id: orderId }, { useSecret: true });
        await supabaseRest('deliveries', {
          method: 'PATCH',
          query: { order_id: `eq.${orderId}` },
          body: { status: 'cancelled' },
          useSecret: true
        }).catch(() => {});
      }

      const orderPatch = {};
      if (action === 'accept') {
        orderPatch.status = 'Processing';
      } else if (action !== 'refund' && status !== undefined && status !== 'Cancelled') {
        orderPatch.status = status;
      }
      if (action !== 'refund' && paymentStatus !== undefined) {
        orderPatch.payment_status = paymentStatus;
      }

      if (Object.keys(orderPatch).length > 0) {
        await supabaseRest('orders', {
          method: 'PATCH',
          query: { id: `eq.${orderId}` },
          body: orderPatch,
          useSecret: true
        });
      }

      if (status === 'Delivered' && !dispatch) {
        await supabaseRest('deliveries', {
          method: 'PATCH',
          query: { order_id: `eq.${orderId}` },
          body: { status: 'delivered' },
          useSecret: true
        }).catch(() => {});
      }

      if (dispatch) {
        const provider = DELIVERY_PROVIDERS.includes(dispatch.provider) ? dispatch.provider : 'self';
        const dStatus = DELIVERY_STATUSES.includes(dispatch.status) ? dispatch.status : 'assigned';
        const fareRaw = dispatch.fareInr !== undefined && dispatch.fareInr !== '' && dispatch.fareInr !== null
          ? Math.max(0, Math.round(Number(dispatch.fareInr)))
          : null;
        if (fareRaw !== null && !Number.isFinite(fareRaw)) {
          return sendJson(res, 400, { error: 'Delivery fare must be a non-negative number' });
        }

        const deliveryRow = {
          order_id: orderId,
          provider,
          status: dStatus,
          tracking_id: dispatch.trackingId != null ? String(dispatch.trackingId).trim().slice(0, 120) || null : null,
          tracking_url: dispatch.trackingUrl != null ? String(dispatch.trackingUrl).trim().slice(0, 500) || null : null,
          fare_inr: fareRaw,
          eta: dispatch.eta != null ? String(dispatch.eta).trim().slice(0, 80) || null : null
        };

        await supabaseRest('deliveries', {
          method: 'POST',
          query: { on_conflict: 'order_id' },
          prefer: 'resolution=merge-duplicates,return=representation',
          body: deliveryRow,
          useSecret: true
        });
      }

      const updatedRows = await supabaseRest('orders', {
        query: {
          select: 'id,user_id,status,payment_method,payment_status,subtotal_inr,delivery_fee_inr,total_inr,customer_name,customer_email,customer_phone,delivery_address,created_at,updated_at,order_items(product_id,product_name,unit,unit_price_inr,quantity,line_total_inr,note),deliveries(provider,quote_id,partner_order_id,tracking_id,tracking_url,status,fare_inr,eta),payments(id,provider,gateway_payment_id,amount_paise,status,raw_payload,updated_at)',
          id: `eq.${orderId}`
        },
        useSecret: true
      });
      const updatedOrder = Array.isArray(updatedRows) && updatedRows[0] ? mapDbOrder(updatedRows[0]) : null;
      if (!updatedOrder) {
        return sendJson(res, 404, { error: 'Order not found' });
      }

      let customerNotified = null;
      if (action === 'refund' || paymentStatus === 'refunded') {
        customerNotified = await notifyCustomerRefund({
          order: updatedOrder,
          amountInr: updatedOrder.refund?.amountInr ?? updatedOrder.total,
          reason: updatedOrder.refund?.reason || refundReason,
          gatewayRefundId: updatedOrder.refund?.gatewayRefundId || gatewayRefundId
        });
      } else if (status === 'Cancelled' && prevStatus !== 'Cancelled') {
        customerNotified = await notifyCustomerOrderEvent({
          order: updatedOrder,
          eventType: 'cancelled',
          reason: body.cancelReason !== undefined ? String(body.cancelReason).trim().slice(0, 200) : ''
        });
      } else if (action === 'accept' || (status === 'Processing' && prevStatus === 'Pending')) {
        customerNotified = await notifyCustomerOrderEvent({
          order: updatedOrder,
          eventType: 'accepted'
        });
      }

      return sendJson(res, 200, {
        ok: true,
        orderId,
        status: updatedOrder.status,
        paymentStatus: updatedOrder.paymentStatus,
        gatewayRefundId,
        customerNotified,
        order: updatedOrder
      });
    }

    if (req.method === 'DELETE') {
      const primaryAdminEmail = getPrimaryAdminEmail();
      const currentAdminEmail = String(auth.profile?.email || auth.user?.email || '').trim().toLowerCase();
      if (currentAdminEmail !== primaryAdminEmail) {
        return sendJson(res, 403, {
          error: `Only the primary admin (${primaryAdminEmail}) can delete or clear orders.`
        });
      }

      const body = await readJson(req);
      const mode = body.mode ? String(body.mode).trim().toLowerCase() : '';
      const orderId = body.orderId ? String(body.orderId).trim() : '';

      if (mode === 'last_month') {
        const now = new Date();
        const startOfCurrentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const deleted = await supabaseRest('orders', {
          method: 'DELETE',
          query: {
            created_at: `lt.${startOfCurrentMonth.toISOString()}`
          },
          prefer: 'return=representation',
          useSecret: true
        });
        const deletedCount = Array.isArray(deleted) ? deleted.length : 0;
        return sendJson(res, 200, {
          ok: true,
          mode: 'last_month',
          cutoff: startOfCurrentMonth.toISOString(),
          deletedCount
        });
      }

      if (!orderId) {
        return sendJson(res, 400, { error: 'Provide orderId or mode: "last_month"' });
      }

      const deleted = await supabaseRest('orders', {
        method: 'DELETE',
        query: { id: `eq.${orderId}` },
        prefer: 'return=representation',
        useSecret: true
      });
      if (!Array.isArray(deleted) || deleted.length === 0) {
        return sendJson(res, 404, { error: 'Order not found' });
      }
      return sendJson(res, 200, {
        ok: true,
        orderId,
        deletedCount: deleted.length
      });
    }

    return methodNotAllowed(res, ['GET', 'PATCH', 'DELETE']);
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Admin orders error' });
  }
}
