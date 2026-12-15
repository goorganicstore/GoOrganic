import crypto from 'node:crypto';
import { sendJson, methodNotAllowed, readJson } from '../../server/http.js';
import { requireAdmin, supabaseStorageUpload } from '../../server/supabase.js';

const ALLOWED_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif']
]);
const ALLOWED_BUCKETS = new Set(['product-images', 'site-assets']);
const MAX_BYTES = 5 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  try {
    await requireAdmin(req);
    const body = await readJson(req);

    const bucket = String(body.bucket || 'product-images').trim();
    if (!ALLOWED_BUCKETS.has(bucket)) {
      return sendJson(res, 400, { error: 'Invalid storage bucket' });
    }

    const contentType = String(body.contentType || '').trim().toLowerCase();
    const ext = ALLOWED_TYPES.get(contentType);
    if (!ext) {
      return sendJson(res, 400, { error: 'Unsupported image type. Use JPEG, PNG, WebP, or GIF.' });
    }

    let base64 = String(body.base64Data || '').trim();
    const dataPrefix = base64.match(/^data:[^;]+;base64,(.+)$/i);
    if (dataPrefix) base64 = dataPrefix[1];
    if (!base64) {
      return sendJson(res, 400, { error: 'Missing image payload' });
    }

    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length || buffer.length > MAX_BYTES) {
      return sendJson(res, 400, { error: 'Image must be between 1 byte and 5 MB' });
    }

    const baseName = String(body.filename || 'image')
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'image';

    const objectPath = `${baseName}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const publicUrl = await supabaseStorageUpload(bucket, objectPath, buffer, contentType);

    return sendJson(res, 200, { ok: true, url: publicUrl, path: objectPath, bucket });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Could not upload image' });
  }
}
