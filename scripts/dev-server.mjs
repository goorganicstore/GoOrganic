import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../server/supabase.js';

loadLocalEnv();

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staticRoot = process.env.NODE_ENV === 'production'
  ? path.join(sourceRoot, 'dist')
  : sourceRoot;
const port = Number(process.env.PORT) || 3000;

if (process.env.NODE_ENV === 'production' && !fs.existsSync(staticRoot)) {
  throw new Error('Production build is missing. Run "npm run build" before starting the server.');
}

const rewrites = new Map([
  ['/', '/index.html'],
  ['/login', '/index.html'],
  ['/signup', '/index.html'],
  ['/home', '/home.html'],
  ['/checkout', '/checkout.html'],
  ['/admin', '/admin.html'],
  ['/delivery', '/delivery.html'],
  ['/privacy', '/privacy.html'],
  ['/privacy-policy', '/privacy.html'],
  ['/terms', '/terms.html'],
  ['/terms-and-conditions', '/terms.html'],
  ['/cookies', '/cookies.html'],
  ['/cookie-policy', '/cookies.html'],
  ['/refunds', '/refunds.html'],
  ['/refund-policy', '/refunds.html'],
  ['/shipping-policy', '/refunds.html']
]);

const adminSubdomainRewrites = new Map([
  ['/', '/admin.html'],
  ['/overview', '/admin.html'],
  ['/orders', '/admin.html'],
  ['/products', '/admin.html'],
  ['/categories', '/admin.html'],
  ['/inventory', '/admin.html'],
  ['/dispatch', '/admin.html'],
  ['/customers', '/admin.html'],
  ['/newsletter', '/admin.html'],
  ['/support', '/admin.html'],
  ['/settings', '/admin.html'],
  ['/customizer', '/admin.html'],
  ['/login', '/admin.html']
]);

function isAdminSubdomainHost(hostHeader) {
  const hostname = String(hostHeader || '').split(':')[0].toLowerCase();
  return hostname === 'admin.localhost' || hostname.startsWith('admin.');
}

function isShopSubdomainHost(hostHeader) {
  const hostname = String(hostHeader || '').split(':')[0].toLowerCase();
  return hostname === 'shop.localhost' || hostname === 'store.localhost' || hostname.startsWith('shop.') || hostname.startsWith('store.');
}

function isDeliverySubdomainHost(hostHeader) {
  const hostname = String(hostHeader || '').split(':')[0].toLowerCase();
  return hostname === 'delivery.localhost' || hostname.startsWith('delivery.');
}

const apiRoutes = new Map([
  ['/api/auth/login', '../api/router.js'],
  ['/api/auth/register', '../api/router.js'],
  ['/api/public-config', '../api/router.js'],
  ['/api/catalog', '../api/router.js'],
  ['/api/location/reverse', '../api/router.js'],
  ['/api/checkout/create-order', '../api/router.js'],
  ['/api/checkout/verify-payment', '../api/router.js'],
  ['/api/checkout/cancel-payment', '../api/router.js'],
  ['/api/checkout/order-status', '../api/router.js'],
  ['/api/checkout/verify-webhook', '../api/checkout/verify-webhook.js'],
  ['/api/porter/get-quote', '../api/router.js'],
  ['/api/porter/create-order', '../api/router.js'],
  ['/api/site-config', '../api/router.js'],
  ['/api/orders/my-orders', '../api/router.js'],
  ['/api/support/tickets', '../api/router.js'],
  ['/api/newsletter/subscribe', '../api/router.js'],
  ['/api/admin/products', '../api/router.js'],
  ['/api/admin/admins', '../api/router.js'],
  ['/api/admin/categories', '../api/router.js'],
  ['/api/admin/change-password', '../api/router.js'],
  ['/api/admin/inventory', '../api/router.js'],
  ['/api/admin/newsletter', '../api/router.js'],
  ['/api/admin/orders', '../api/router.js'],
  ['/api/admin/upload', '../api/router.js'],
  ['/api/sitemap', '../api/sitemap.js'],
  ['/sitemap.xml', '../api/sitemap.js'],
  ['/robots.txt', '../api/sitemap.js'],
  ['/api/catalog-page', '../api/catalog-page.js']
]);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function applyHeaders(res, filePath) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(self)');
  if (filePath && filePath.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (filePath && path.extname(filePath) === '.html') {
    res.setHeader('Cache-Control', 'no-store');
  }
}

const BLOCKED_STATIC_PREFIXES = ['server/', 'api/', 'scripts/', 'supabase/', 'security-audit/'];
const BLOCKED_STATIC_FILES = new Set(['package.json', 'package-lock.json', 'vercel.json', 'nginx-security.conf']);

function safeFile(urlPath, { isAdminSubdomain = false, isShopSubdomain = false, isDeliverySubdomain = false } = {}) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const rewriteTarget = isAdminSubdomain
    ? (adminSubdomainRewrites.get(decoded) || rewrites.get(decoded) || decoded)
    : (isDeliverySubdomain && decoded === '/'
        ? '/delivery.html'
        : (isShopSubdomain && decoded === '/'
            ? '/home.html'
            : (rewrites.get(decoded) || decoded)));
  const relative = rewriteTarget.replace(/^\/+/, '');
  if (/(^|[\\/])\./.test(relative)) return null;
  const relSlash = relative.replace(/\\/g, '/').toLowerCase();
  if (BLOCKED_STATIC_PREFIXES.some((prefix) => relSlash.startsWith(prefix))) return null;
  if (BLOCKED_STATIC_FILES.has(relSlash) || /\.(?:md|sql|log)$/i.test(relSlash)) return null;
  const filePath = path.resolve(staticRoot, relative);
  const rootPrefix = staticRoot.endsWith(path.sep) ? staticRoot : staticRoot + path.sep;
  if (filePath !== staticRoot && !filePath.startsWith(rootPrefix)) return null;
  return filePath;
}

const server = http.createServer(async (req, res) => {
  const hostHeader = req.headers.host || `127.0.0.1:${port}`;
  const effectiveHost = req.headers['x-forwarded-host'] || hostHeader;
  const adminSubdomain = isAdminSubdomainHost(effectiveHost);
  const shopSubdomain = isShopSubdomainHost(effectiveHost);
  const deliverySubdomain = isDeliverySubdomainHost(effectiveHost);
  const url = new URL(req.url || '/', `http://${hostHeader}`);
  applyHeaders(res, url.pathname.includes('/assets/') ? path.join(staticRoot, 'assets', 'x') : '');
  if (adminSubdomain || deliverySubdomain || /^\/(admin|checkout|delivery|login|signup)(?:\/|$)/.test(url.pathname)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }

  if (apiRoutes.has(url.pathname)) {
    const mod = await import(apiRoutes.get(url.pathname));
    return mod.default(req, res);
  }

  if (
    !adminSubdomain &&
    !deliverySubdomain &&
    (url.pathname === '/shop' || /^\/category\/[a-z0-9-]+$/i.test(url.pathname) || /^\/product\/[a-z0-9-]+$/i.test(url.pathname))
  ) {
    const mod = await import('../api/catalog-page.js');
    return mod.default(req, res);
  }

  if (url.pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end('ok');
    return;
  }

  const filePath = safeFile(url.pathname, { isAdminSubdomain: adminSubdomain, isShopSubdomain: shopSubdomain, isDeliverySubdomain: deliverySubdomain });
  if (!filePath) {
    res.statusCode = 400;
    res.end('Bad path');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    if (ext === '.html' || (process.env.NODE_ENV !== 'production' && (ext === '.js' || ext === '.mjs' || ext === '.css'))) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.setHeader('Content-Type', types[ext] || 'application/octet-stream');
    res.end(data);
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`GoOrganic server listening on port ${port}`);
});
