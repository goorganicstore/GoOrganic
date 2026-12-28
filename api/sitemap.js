import { methodNotAllowed } from '../server/http.js';
import { getSupabaseConfig, supabaseRest } from '../server/supabase.js';
import { resolveSiteOrigin, isAdminHost, escXml } from '../server/seo.js';

function sendRobotsTxt(req, res, origin) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  if (isAdminHost(req)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.end('User-agent: *\nDisallow: /\n');
    return;
  }
  res.end(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /admin/',
      'Disallow: /api/',
      'Disallow: /checkout',
      'Disallow: /delivery',
      'Disallow: /login',
      'Disallow: /signup',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      ''
    ].join('\n')
  );
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const origin = resolveSiteOrigin(req);
  const host = String((req.headers && req.headers.host) || 'localhost:3000');
  const url = new URL(req.url || '/', `http://${host}`);
  if (url.searchParams.get('type') === 'robots' || url.pathname === '/robots.txt') {
    return sendRobotsTxt(req, res, origin);
  }
  const today = new Date().toISOString().slice(0, 10);

  const urls = [
    { loc: `${origin}/`, changefreq: 'daily', priority: '1.0', lastmod: today },
    { loc: `${origin}/shop`, changefreq: 'daily', priority: '0.9', lastmod: today },
    { loc: `${origin}/privacy`, changefreq: 'monthly', priority: '0.3', lastmod: today },
    { loc: `${origin}/terms`, changefreq: 'monthly', priority: '0.3', lastmod: today },
    { loc: `${origin}/cookies`, changefreq: 'monthly', priority: '0.2', lastmod: today },
    { loc: `${origin}/refunds`, changefreq: 'monthly', priority: '0.3', lastmod: today }
  ];

  const cfg = getSupabaseConfig();
  if (cfg.hasAdmin || cfg.hasPublic) {
    const useSecret = cfg.hasAdmin;
    try {
      const [catRows, prodRows] = await Promise.all([
        supabaseRest('categories', {
          query: {
            select: 'id,updated_at',
            is_active: 'eq.true',
            order: 'sort_order.asc,name.asc'
          },
          useSecret
        }),
        supabaseRest('products', {
          query: {
            select: 'id,updated_at',
            is_active: 'eq.true',
            order: 'created_at.desc'
          },
          useSecret
        })
      ]);

      for (const c of Array.isArray(catRows) ? catRows : []) {
        urls.push({
          loc: `${origin}/category/${encodeURIComponent(c.id)}`,
          changefreq: 'weekly',
          priority: '0.85',
          lastmod: String(c.updated_at || today).slice(0, 10)
        });
      }

      for (const p of Array.isArray(prodRows) ? prodRows : []) {
        urls.push({
          loc: `${origin}/product/${encodeURIComponent(p.id)}`,
          changefreq: 'weekly',
          priority: '0.8',
          lastmod: String(p.updated_at || today).slice(0, 10)
        });
      }
    } catch {
      // Fall back gracefully to static URLs if database is temporarily unreachable.
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${escXml(u.loc)}</loc>
    <lastmod>${escXml(u.lastmod)}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  res.end(xml);
}
