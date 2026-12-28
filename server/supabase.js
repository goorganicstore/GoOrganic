import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Loads .env into process.env if variables are not already set.
 * Safe to call repeatedly across dev-server and API modules.
 */
export function loadLocalEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadLocalEnv();

export function normalizeSupabaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  const dashMatch = trimmed.match(/^https?:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashMatch) {
    return `https://${dashMatch[1]}.supabase.co`;
  }
  return trimmed;
}

export function getSupabaseConfig() {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const publishableKey = String(process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const secretKey = String(process.env.SUPABASE_SECRET_KEY || '').trim();
  return {
    url,
    publishableKey,
    secretKey,
    hasPublic: Boolean(url && publishableKey),
    hasAdmin: Boolean(url && secretKey)
  };
}

function getApiKey({ useSecret = true } = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg.url) {
    const err = new Error('SUPABASE_URL is not configured on the server');
    err.status = 503;
    throw err;
  }
  const key = useSecret ? cfg.secretKey : cfg.publishableKey;
  if (!key) {
    const err = new Error(
      useSecret
        ? 'SUPABASE_SECRET_KEY is not configured on the server'
        : 'SUPABASE_PUBLISHABLE_KEY is not configured on the server'
    );
    err.status = 503;
    throw err;
  }
  return { url: cfg.url, key };
}

/**
 * Execute a PostgREST query against Supabase.
 * @param {string} tableOrPath
 * @param {{ method?: string, query?: Record<string, string | number | boolean>, body?: unknown, prefer?: string, useSecret?: boolean, bearerToken?: string }} [options]
 */
export async function supabaseRest(tableOrPath, options = {}) {
  const {
    method = 'GET',
    query = {},
    body,
    prefer,
    useSecret = true,
    bearerToken
  } = options;

  const { url, key } = getApiKey({ useSecret });
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const queryStr = qs.toString();
  const target = `${url}/rest/v1/${tableOrPath.replace(/^\/+/, '')}${queryStr ? `?${queryStr}` : ''}`;

  const headers = {
    apikey: key,
    Authorization: `Bearer ${bearerToken || key}`,
    Accept: 'application/json'
  };
  if (prefer) headers.Prefer = prefer;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(target, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.error || data.hint)) || `Supabase error (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.details = data;
    throw err;
  }

  return data;
}

/**
 * Call a PostgreSQL RPC function via Supabase PostgREST.
 */
export async function supabaseRpc(fnName, params = {}, options = {}) {
  return supabaseRest(`rpc/${fnName}`, {
    method: 'POST',
    body: params,
    useSecret: options.useSecret !== false,
    bearerToken: options.bearerToken
  });
}

/**
 * Upload an image buffer to a Supabase Storage bucket and return its public URL.
 */
export async function supabaseStorageUpload(bucket, objectPath, buffer, contentType) {
  const { url, key } = getApiKey({ useSecret: true });
  const cleanPath = objectPath.replace(/^\/+/, '');
  const target = `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${cleanPath}`;

  const res = await fetch(target, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': contentType,
      'x-upsert': 'true'
    },
    body: buffer
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Storage upload failed (${res.status})`);
    err.status = res.status;
    throw err;
  }

  return `${url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

const LOCAL_DEV_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\]|::1|[a-z0-9-]+\.localhost)(?::\d+)?$/i;
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLocalhostDevAdminRequest(req) {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL || process.env.VERCEL_ENV) {
    return false;
  }
  const host = String((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').trim();
  if (!LOCAL_DEV_HOST_RE.test(host)) return false;
  const remoteIp = String((req && req.socket && req.socket.remoteAddress) || '').trim();
  return !remoteIp || LOOPBACK_IPS.has(remoteIp);
}

/**
 * Verify a Supabase access token from Authorization header and load their profile.
 * Also supports localhost-only dev-admin token when NODE_ENV !== 'production'.
 * Returns null if unauthenticated, or { user, profile, accessToken }.
 */
export async function authenticateRequest(req) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const accessToken = match[1].trim();
  if (!accessToken) return null;

  if (accessToken === 'dev-local-admin' && isLocalhostDevAdminRequest(req)) {
    return {
      user: { id: null, email: 'dev@localhost' },
      profile: {
        id: null,
        full_name: 'Dev Admin',
        email: 'dev@localhost',
        phone: '',
        role: 'admin'
      },
      accessToken,
      isDev: true
    };
  }

  const cfg = getSupabaseConfig();
  if (!cfg.url || !(cfg.publishableKey || cfg.secretKey)) return null;

  const apiKey = cfg.secretKey || cfg.publishableKey;
  const userRes = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!userRes.ok) return null;
  const user = await userRes.json().catch(() => null);
  if (!user || !user.id) return null;

  let profile = null;
  if (cfg.hasAdmin) {
    const rows = await supabaseRest('profiles', {
      query: { select: 'id,full_name,email,phone,role', id: `eq.${user.id}` },
      useSecret: true
    }).catch(() => []);
    profile = Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  return { user, profile, accessToken };
}

export async function requireUser(req) {
  const auth = await authenticateRequest(req);
  if (!auth) {
    const err = new Error('Authentication required');
    err.status = 401;
    throw err;
  }
  return auth;
}

export async function requireAdmin(req) {
  const auth = await requireUser(req);
  if (!auth.profile || auth.profile.role !== 'admin') {
    const err = new Error('Admin privileges required');
    err.status = 403;
    throw err;
  }
  return auth;
}

export function mapDbCategory(row) {
  return {
    id: row.id,
    name: row.name,
    desc: row.description || '',
    img: row.image_url || '',
    color: row.accent_color || '#36A968',
    sortOrder: Number(row.sort_order || 0),
    isActive: row.is_active !== false,
    parentId: row.parent_id || null
  };
}

/** Collect a category ID and all of its descendant subcategory IDs. */
export function getCategoryScopeIds(categories, rootId) {
  const scope = new Set();
  if (!rootId) return scope;
  const list = Array.isArray(categories) ? categories : [];
  const queue = [String(rootId)];
  while (queue.length) {
    const current = queue.shift();
    if (!current || scope.has(current)) continue;
    scope.add(current);
    for (const c of list) {
      if (c && c.parentId === current && !scope.has(c.id)) {
        queue.push(c.id);
      }
    }
  }
  return scope;
}

export function mapDbProduct(row, categoryNameMap = new Map()) {
  const catName = categoryNameMap.get(row.category_id) || row.category_id || '';
  return {
    id: row.id,
    name: row.name,
    categoryId: row.category_id,
    categoryName: catName,
    price: Number(row.price_inr),
    originalPrice: row.original_price_inr != null ? Number(row.original_price_inr) : null,
    unit: row.unit || '',
    tag: row.tag || '',
    img: row.image_url || '',
    desc: row.description || '',
    stockQty: Number(row.stock_qty ?? 0),
    lowStockThreshold: Number(row.low_stock_threshold ?? 10),
    inStock: row.in_stock !== false && Number(row.stock_qty ?? 0) > 0,
    isFeatured: Boolean(row.is_featured),
    isBestseller: Boolean(row.is_bestseller),
    isNew: Boolean(row.is_new),
    isTraditional: Boolean(row.is_traditional),
    isActive: row.is_active !== false
  };
}

export function mapDbOrder(row) {
  const items = Array.isArray(row.order_items)
    ? row.order_items.map((it) => ({
        productId: it.product_id,
        name: it.product_name,
        unit: it.unit || '',
        qty: Number(it.quantity),
        quantity: Number(it.quantity),
        price: Number(it.unit_price_inr),
        lineTotal: Number(it.line_total_inr),
        note: it.note || ''
      }))
    : [];
  const delivery = Array.isArray(row.deliveries) ? row.deliveries[0] : row.deliveries;
  const paymentRows = Array.isArray(row.payments) ? row.payments : (row.payments ? [row.payments] : []);
  const latestRefundPayment = paymentRows.find((p) => p && String(p.status || '').toLowerCase() === 'refunded') || paymentRows[0] || null;
  const refundRaw = latestRefundPayment && typeof latestRefundPayment.raw_payload === 'object' ? latestRefundPayment.raw_payload : null;
  const refundMeta = refundRaw && typeof refundRaw.adminRefundMeta === 'object' ? refundRaw.adminRefundMeta : null;
  const addr = row.delivery_address || {};
  const formattedAddress = typeof addr === 'string'
    ? addr
    : [addr.line1, addr.line2, addr.city, addr.state, addr.pincode].filter(Boolean).join(', ');

  const isRefunded = String(row.payment_status || '').toLowerCase() === 'refunded' ||
    String(latestRefundPayment?.status || '').toLowerCase() === 'refunded';
  const gatewayRefundId = refundMeta?.gatewayRefundId || (refundRaw && typeof refundRaw.id === 'string' && refundRaw.id.startsWith('rfnd_') ? refundRaw.id : null);

  return {
    id: row.id,
    date: String(row.created_at || '').slice(0, 10),
    createdAt: row.created_at,
    customerName: row.customer_name || addr.name || '',
    customerEmail: row.customer_email || addr.email || '',
    customerPhone: row.customer_phone || addr.phone || '',
    status: row.status,
    paymentStatus: row.payment_status,
    paymentMethod: String(row.payment_method || '').toUpperCase(),
    subtotal: Number(row.subtotal_inr),
    deliveryFee: Number(row.delivery_fee_inr),
    total: Number(row.total_inr),
    deliveryAddress: formattedAddress,
    deliveryAddressObj: addr,
    items,
    refund: isRefunded
      ? {
          amountInr: latestRefundPayment?.amount_paise != null ? Math.round(Number(latestRefundPayment.amount_paise) / 100) : Number(row.total_inr),
          reason: refundMeta?.reason || (refundRaw?.notes && refundRaw.notes.reason) || 'Refund initiated by GoOrganic Store',
          gatewayRefundId: gatewayRefundId || null,
          initiatedAt: refundMeta?.initiatedAt || latestRefundPayment?.updated_at || row.updated_at || row.created_at,
          timeline: String(row.payment_method || '').toLowerCase() === 'cod'
            ? 'Order cancelled — no payment collected.'
            : '5–7 business days to your original UPI, card, or bank account.'
        }
      : null,
    porter: delivery
      ? {
          provider: delivery.provider || 'porter',
          quoteId: delivery.quote_id || undefined,
          orderId: delivery.partner_order_id || undefined,
          trackingId: delivery.tracking_id || undefined,
          trackingUrl: delivery.tracking_url || undefined,
          status: delivery.status || 'awaiting_quote',
          fareInr: delivery.fare_inr != null ? Number(delivery.fare_inr) : undefined,
          eta: delivery.eta || undefined
        }
      : { provider: 'porter', status: 'awaiting_quote' }
  };
}
