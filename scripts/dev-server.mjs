import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  ['/delivery', '/delivery.html']
]);

const adminSubdomainRewrites = new Map([
  ['/', '/admin.html'],
  ['/overview', '/admin.html'],
  ['/orders', '/admin.html'],
  ['/products', '/admin.html'],
  ['/inventory', '/admin.html'],
  ['/dispatch', '/admin.html'],
  ['/customers', '/admin.html'],
  ['/settings', '/admin.html'],
  ['/customizer', '/admin.html'],
  ['/login', '/admin.html']
]);

function isAdminSubdomainHost(hostHeader) {
  const hostname = String(hostHeader || '').split(':')[0].toLowerCase();
  return hostname === 'admin.localhost' || hostname.startsWith('admin.');
}

const apiRoutes = new Map([
  ['/api/checkout/create-order', '../api/checkout/create-order.js'],
  ['/api/checkout/verify-webhook', '../api/checkout/verify-webhook.js'],
  ['/api/porter/get-quote', '../api/porter/get-quote.js'],
  ['/api/porter/create-order', '../api/porter/create-order.js'],
  ['/api/site-config', '../api/site-config.js']
]);

const types = {
  '.html': 'text/html; charset=utf-8',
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
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  if (filePath && filePath.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}

function safeFile(urlPath, isAdminSubdomain = false) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const rewriteTarget = isAdminSubdomain
    ? (adminSubdomainRewrites.get(decoded) || rewrites.get(decoded) || decoded)
    : (rewrites.get(decoded) || decoded);
  const relative = rewriteTarget.replace(/^\/+/, '');
  const filePath = path.resolve(staticRoot, relative);
  const rootPrefix = staticRoot.endsWith(path.sep) ? staticRoot : staticRoot + path.sep;
  if (filePath !== staticRoot && !filePath.startsWith(rootPrefix)) return null;
  if (path.basename(filePath).startsWith('.env')) return null;
  return filePath;
}

const server = http.createServer(async (req, res) => {
  const hostHeader = req.headers.host || `127.0.0.1:${port}`;
  const adminSubdomain = isAdminSubdomainHost(req.headers['x-forwarded-host'] || hostHeader);
  const url = new URL(req.url || '/', `http://${hostHeader}`);
  applyHeaders(res, url.pathname.includes('/assets/') ? path.join(staticRoot, 'assets', 'x') : '');

  if (apiRoutes.has(url.pathname)) {
    const mod = await import(apiRoutes.get(url.pathname));
    return mod.default(req, res);
  }

  if (url.pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end('ok');
    return;
  }

  const filePath = safeFile(url.pathname, adminSubdomain);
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
    res.setHeader('Content-Type', types[path.extname(filePath)] || 'application/octet-stream');
    res.end(data);
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`GoOrganic server listening on port ${port}`);
});
