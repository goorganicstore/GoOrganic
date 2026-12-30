import { sendJson } from '../server/http.js';
import authLoginHandler from '../server/routes/auth/login.js';
import authRegisterHandler from '../server/routes/auth/register.js';
import publicConfigHandler from '../server/routes/public-config.js';
import catalogHandler from '../server/routes/catalog.js';
import siteConfigHandler from '../server/routes/site-config.js';
import locationReverseHandler from '../server/routes/location/reverse.js';
import newsletterSubscribeHandler from '../server/routes/newsletter/subscribe.js';
import myOrdersHandler from '../server/routes/orders/my-orders.js';
import supportTicketsHandler from '../server/routes/support/tickets.js';
import adminAdminsHandler from '../server/routes/admin/admins.js';
import adminCategoriesHandler from '../server/routes/admin/categories.js';
import adminChangePasswordHandler from '../server/routes/admin/change-password.js';
import adminInventoryHandler from '../server/routes/admin/inventory.js';
import adminNewsletterHandler from '../server/routes/admin/newsletter.js';
import adminOrdersHandler from '../server/routes/admin/orders.js';
import adminProductsHandler from '../server/routes/admin/products.js';
import adminUploadHandler from '../server/routes/admin/upload.js';
import checkoutCancelPaymentHandler from '../server/routes/checkout/cancel-payment.js';
import checkoutCreateOrderHandler from '../server/routes/checkout/create-order.js';
import checkoutOrderStatusHandler from '../server/routes/checkout/order-status.js';
import checkoutVerifyPaymentHandler from '../server/routes/checkout/verify-payment.js';
import porterCreateOrderHandler from '../server/routes/porter/create-order.js';
import porterGetQuoteHandler from '../server/routes/porter/get-quote.js';

/** Static route table so Vercel NFT bundles every handler without exceeding the Hobby function cap. */
const ROUTES = new Map([
  ['auth/login', authLoginHandler],
  ['auth/register', authRegisterHandler],
  ['public-config', publicConfigHandler],
  ['catalog', catalogHandler],
  ['site-config', siteConfigHandler],
  ['location/reverse', locationReverseHandler],
  ['newsletter/subscribe', newsletterSubscribeHandler],
  ['orders/my-orders', myOrdersHandler],
  ['support/tickets', supportTicketsHandler],
  ['admin/admins', adminAdminsHandler],
  ['admin/categories', adminCategoriesHandler],
  ['admin/change-password', adminChangePasswordHandler],
  ['admin/inventory', adminInventoryHandler],
  ['admin/newsletter', adminNewsletterHandler],
  ['admin/orders', adminOrdersHandler],
  ['admin/products', adminProductsHandler],
  ['admin/upload', adminUploadHandler],
  ['checkout/cancel-payment', checkoutCancelPaymentHandler],
  ['checkout/create-order', checkoutCreateOrderHandler],
  ['checkout/order-status', checkoutOrderStatusHandler],
  ['checkout/verify-payment', checkoutVerifyPaymentHandler],
  ['porter/create-order', porterCreateOrderHandler],
  ['porter/get-quote', porterGetQuoteHandler]
]);

function resolveRouteKey(req) {
  const host = String((req.headers && req.headers.host) || 'localhost');
  const url = new URL(req.url || '/', `http://${host}`);

  let routeKey = String(url.searchParams.get('__route') || '').trim().replace(/^\/+|\/+$/g, '');
  if (!routeKey && url.pathname.startsWith('/api/')) {
    routeKey = url.pathname.slice('/api/'.length).replace(/^\/+|\/+$/g, '');
  }

  url.searchParams.delete('__route');
  const cleanSearch = url.searchParams.toString();
  return {
    routeKey,
    normalizedUrl: `/api/${routeKey}${cleanSearch ? `?${cleanSearch}` : ''}`
  };
}

export default async function handler(req, res) {
  const { routeKey, normalizedUrl } = resolveRouteKey(req);
  const targetHandler = ROUTES.get(routeKey);
  if (!targetHandler) {
    return sendJson(res, 404, { error: 'API route not found' });
  }

  req.url = normalizedUrl;
  return targetHandler(req, res);
}
