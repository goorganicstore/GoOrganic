import crypto from 'node:crypto';
import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, supabaseStorageUpload } from '../../supabase.js';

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
    const body = await readJson(req, { maxBytes: 8 * 1024 * 1024 });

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

    const isJpeg = contentType === 'image/jpeg' && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = contentType === 'image/png' && buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isGif = contentType === 'image/gif' && buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'GIF8';
    const isWebp = contentType === 'image/webp' && buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!(isJpeg || isPng || isGif || isWebp)) {
      return sendJson(res, 400, { error: 'File contents do not match declared image type' });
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
