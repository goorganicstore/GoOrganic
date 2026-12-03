import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendJson, methodNotAllowed, readJson } from '../server/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.resolve(__dirname, '../server/site-config.json');

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function readStoredConfig() {
  try {
    if (!fs.existsSync(configPath)) return null;
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method === 'GET') {
    const config = readStoredConfig();
    return sendJson(res, 200, { ok: true, config });
  }

  if (req.method === 'POST') {
    try {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || !body.config || typeof body.config !== 'object') {
        return sendJson(res, 400, { error: 'Expected { config: { ... } }' });
      }
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(body.config, null, 2), 'utf8');
      return sendJson(res, 200, { ok: true, config: body.config });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message || 'Could not save site config' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      if (fs.existsSync(configPath)) fs.unlinkSync(configPath);
      return sendJson(res, 200, { ok: true, config: null });
    } catch (error) {
      return sendJson(res, 500, { error: error.message || 'Could not reset site config' });
    }
  }

  return methodNotAllowed(res, ['GET', 'POST', 'DELETE', 'OPTIONS']);
}
