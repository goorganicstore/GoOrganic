const buckets = new Map();
let lastSweep = Date.now();

function sweepExpired(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, entry] of buckets.entries()) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
}

export function getClientIp(req) {
  const fwd = String((req && req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
  const real = String((req && req.headers && req.headers['x-real-ip']) || '').trim();
  const remote = String((req && req.socket && req.socket.remoteAddress) || '').trim();
  return fwd || real || remote || 'unknown';
}

/**
 * Lightweight sliding-window rate limiter for API routes.
 * Returns true if the request is allowed, or sends 429 and returns false.
 */
export function enforceRateLimit(req, res, {
  scope = 'default',
  limit = 20,
  windowMs = 60_000,
  extraKey = ''
} = {}) {
  const now = Date.now();
  sweepExpired(now);

  const ip = getClientIp(req);
  const key = `${scope}:${ip}:${extraKey}`;
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
  }
  entry.count += 1;
  buckets.set(key, entry);

  const remaining = Math.max(0, limit - entry.count);
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(remaining));

  if (entry.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.statusCode = 429;
    res.setHeader('Retry-After', String(retryAfterSec));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({
      error: `Too many requests. Please wait ${retryAfterSec}s and try again.`
    }));
    return false;
  }

  return true;
}
