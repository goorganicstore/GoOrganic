import { methodNotAllowed } from '../server/http.js';
import { getSupabaseConfig, supabaseRest, mapDbCategory, mapDbProduct, getCategoryScopeIds } from '../server/supabase.js';
import {
  STORE_ENTITY,
  escHtml,
  resolveSiteOrigin,
  absoluteUrl,
  serializeJsonLd,
  buildGroceryStoreJsonLd,
  buildBreadcrumbJsonLd,
  buildProductJsonLd,
  buildFaqJsonLd
} from '../server/seo.js';

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

function parseRoute(req) {
  const host = String((req.headers && req.headers.host) || 'localhost:3000');
  const url = new URL(req.url || '/', `http://${host}`);
  const qType = url.searchParams.get('type');
  const qSlug = url.searchParams.get('slug');
  if (qType) {
    return {
      type: qType,
      slug: String(qSlug || '').trim().toLowerCase(),
      searchQuery: String(url.searchParams.get('q') || '').trim()
    };
  }
  const cleanPath = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
  if (cleanPath === '/shop') {
    return { type: 'shop', slug: '', searchQuery: String(url.searchParams.get('q') || '').trim() };
  }
  const catMatch = cleanPath.match(/^\/category\/([a-z0-9-]+)$/i);
  if (catMatch) {
    return { type: 'category', slug: catMatch[1].toLowerCase(), searchQuery: '' };
  }
  const prodMatch = cleanPath.match(/^\/product\/([a-z0-9-]+)$/i);
  if (prodMatch) {
    return { type: 'product', slug: prodMatch[1].toLowerCase(), searchQuery: '' };
  }
  return { type: 'not_found', slug: '', searchQuery: '' };
}

function sendHtml(res, status, html, cacheControl = 'public, max-age=180, stale-while-revalidate=1800') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.end(html);
}

function renderLayout({ origin, title, description, canonicalPath, ogType = 'website', ogImage = '/assets/images/slide-1-grains.png', robots = 'index, follow', schemas = [], bodyHtml }) {
  const canonicalUrl = absoluteUrl(origin, canonicalPath);
  const fullImage = absoluteUrl(origin, ogImage);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#089048">
  <meta name="robots" content="${escHtml(robots)}">
  <title>${escHtml(title)}</title>
  <meta name="description" content="${escHtml(description)}">
  <link rel="canonical" href="${escHtml(canonicalUrl)}">
  <meta property="og:site_name" content="GoOrganic Store">
  <meta property="og:locale" content="en_IN">
  <meta property="og:type" content="${escHtml(ogType)}">
  <meta property="og:title" content="${escHtml(title)}">
  <meta property="og:description" content="${escHtml(description)}">
  <meta property="og:url" content="${escHtml(canonicalUrl)}">
  <meta property="og:image" content="${escHtml(fullImage)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escHtml(title)}">
  <meta name="twitter:description" content="${escHtml(description)}">
  <meta name="twitter:image" content="${escHtml(fullImage)}">
  <link rel="icon" type="image/png" href="/media/go%20favicon%20icon.png">
  <link rel="apple-touch-icon" href="/media/go%20favicon%20icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Lobster+Two:ital,wght@0,400;0,700;1,400;1,700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/src/shared/styles/base.css?v=3">
  <link rel="stylesheet" href="/src/shared/styles/legal.css?v=1">
  <style>
    .seo-wrap{width:min(1180px,calc(100% - 32px));margin:28px auto 60px;}
    .seo-crumb{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;color:var(--muted);margin-bottom:18px;}
    .seo-crumb a{color:var(--forest);font-weight:600;text-decoration:none;}
    .seo-crumb a:hover{text-decoration:underline;}
    .seo-chips{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 26px;}
    .seo-chip{display:inline-flex;align-items:center;gap:6px;padding:7px 13px;border-radius:8px;border:1px solid var(--line);background:#fff;color:var(--ink);font-size:13px;font-weight:600;text-decoration:none;}
    .seo-chip:hover,.seo-chip.active{background:var(--forest);border-color:var(--forest);color:#fff;}
    .seo-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px;}
    .seo-card{display:flex;flex-direction:column;background:var(--paper);border:1px solid var(--line);border-radius:14px;overflow:hidden;text-decoration:none;color:inherit;transition:transform .16s ease,border-color .16s ease;}
    .seo-card:hover{transform:translateY(-2px);border-color:var(--forest);}
    .seo-card-media{aspect-ratio:4/3;background:#FFF8ED;display:flex;align-items:center;justify-content:center;overflow:hidden;}
    .seo-card-media img{width:100%;height:100%;object-fit:contain;padding:12px;}
    .seo-card-body{padding:14px;display:flex;flex-direction:column;gap:6px;flex:1;}
    .seo-card-cat{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#4f6841;}
    .seo-card-title{font-size:16px;font-weight:700;color:var(--ink);margin:0;line-height:1.3;}
    .seo-card-meta{font-size:13px;color:var(--muted);}
    .seo-card-price{margin-top:auto;padding-top:8px;display:flex;align-items:baseline;gap:8px;font-size:16px;font-weight:700;color:var(--forest);}
    .seo-card-mrp{font-size:13px;color:var(--muted);text-decoration:line-through;font-weight:400;}
    .seo-product-hero{display:grid;grid-template-columns:minmax(260px,420px) 1fr;gap:32px;background:var(--paper);border:1px solid var(--line);border-radius:18px;padding:24px;align-items:start;}
    .seo-product-media{aspect-ratio:1/1;background:#FFF8ED;border-radius:14px;overflow:hidden;display:flex;align-items:center;justify-content:center;}
    .seo-product-media img{width:100%;height:100%;object-fit:contain;padding:18px;}
    .seo-product-info h1{font-family:"Lobster Two",Georgia,serif;font-size:clamp(26px,3.2vw,38px);color:var(--forest);margin:8px 0 10px;}
    .seo-cta-row{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px;}
    .seo-btn-primary{display:inline-flex;align-items:center;justify-content:center;padding:12px 22px;border-radius:10px;background:var(--forest);color:#fff;font-weight:600;text-decoration:none;}
    .seo-btn-secondary{display:inline-flex;align-items:center;justify-content:center;padding:12px 18px;border-radius:10px;border:1px solid var(--line);background:#fff;color:var(--forest);font-weight:600;text-decoration:none;}
    .seo-aeo-box{margin-top:34px;background:#FFF8ED;border:1px solid var(--line);border-radius:14px;padding:22px;}
    .seo-aeo-box h2{font-family:"Lobster Two",Georgia,serif;font-size:22px;color:var(--forest);margin:0 0 14px;}
    .seo-faq-item{padding:12px 0;border-top:1px solid var(--line);}
    .seo-faq-item:first-of-type{border-top:0;}
    .seo-faq-item h3{font-size:15px;margin:0 0 4px;color:var(--ink);}
    .seo-faq-item p{margin:0;font-size:14px;color:#4a5549;line-height:1.6;}
    .seo-site-footer{background:#075C35;color:#FFF8ED;padding:34px 20px;margin-top:64px;}
    .seo-footer-inner{width:min(1180px,100%);margin:0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:20px;font-size:13px;}
    .seo-footer-links{display:flex;flex-wrap:wrap;gap:16px;}
    .seo-footer-links a{color:#FFF8ED;text-decoration:none;}
    .seo-footer-links a:hover{text-decoration:underline;}
    .seo-built-by{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:rgba(255, 248, 237,.78);text-decoration:none;}
    .seo-built-by:hover{color:#F4A261;}
    .seo-built-logo{width:17px;height:17px;border-radius:4px;object-fit:contain;display:block;flex-shrink:0;}
    @media (max-width:760px){.seo-product-hero{grid-template-columns:1fr;padding:16px;gap:18px;}}
    .seo-menu-btn{display:none;align-items:center;justify-content:center;width:40px;height:40px;border-radius:10px;border:1px solid #DCE8DF;background:#fff;color:var(--forest);margin-left:auto;margin-right:8px;cursor:pointer;}
    .seo-nav-backdrop{position:fixed;inset:0;background:rgba(7, 92, 53,.48);z-index:950;opacity:0;pointer-events:none;transition:opacity .2s ease;}
    .seo-nav-backdrop.open{opacity:1;pointer-events:auto;}
    .seo-side-head{display:none;}
    body.seo-nav-collapsed .seo-menu-btn{display:inline-flex;}
    body.seo-nav-collapsed .site-header nav{position:fixed;top:0;left:0;bottom:0;width:min(290px,82vw);background:#FFFFFF;border-right:1.5px solid #F0E6D8;box-shadow:12px 0 36px rgba(7, 92, 53,.2);z-index:1000;flex-direction:column;align-items:stretch;gap:4px;padding:0 0 24px;margin:0;transform:translateX(-104%);transition:transform .22s ease;overflow-y:auto;}
    body.seo-nav-collapsed .site-header nav.open{transform:translateX(0);}
    body.seo-nav-collapsed .seo-side-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;margin-bottom:8px;border-bottom:1px solid #F0E6D8;background:#FFF8ED;}
    body.seo-nav-collapsed .seo-side-head img{height:34px;}
    body.seo-nav-collapsed .site-header nav a{padding:11px 16px;margin:0 10px;border-radius:10px;font-size:15px;}
    .seo-side-close{width:34px;height:34px;border-radius:50%;border:1px solid #DCE8DF;background:#fff;color:var(--forest);font-size:20px;line-height:1;cursor:pointer;}
    @media (min-aspect-ratio:2/1){.seo-wrap,.seo-footer-inner{max-width:1360px;}}
    @media (max-width:640px){
      .site-header{height:64px;padding:0 12px;gap:6px;}
      .site-header .brand-logo-img{height:32px;max-width:128px;}
      .site-header .shop-cta{padding:8px 11px;gap:5px;font-size:11px;letter-spacing:0.3px;white-space:nowrap;border-radius:10px;line-height:1.1;}
      .site-header .shop-cta span{font-size:13px;}
      .seo-menu-btn{margin-right:4px;flex-shrink:0;}
      .seo-wrap{width:calc(100% - 24px);margin:18px auto 44px;}
      .seo-chips{flex-wrap:nowrap;overflow-x:auto;padding-bottom:6px;-webkit-overflow-scrolling:touch;}
      .seo-chip{flex-shrink:0;}
      .seo-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
      .seo-card-body{padding:10px;}
      .seo-card-title{font-size:14px;}
      .seo-cta-row{flex-direction:column;}
      .seo-btn-primary,.seo-btn-secondary{width:100%;}
    }
  </style>
  ${schemas.map((s) => `<script type="application/ld+json">${serializeJsonLd(s)}</script>`).join('\n  ')}
</head>
<body>
  <header class="site-header" id="seoHeader">
    <a class="brand" href="${escHtml(origin)}/" aria-label="GoOrganic home">
      <img class="brand-logo-img" src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic Store">
    </a>
    <button type="button" class="seo-menu-btn" id="seoMenuBtn" aria-label="Open menu" aria-controls="seoMainNav" aria-expanded="false">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
    </button>
    <div class="seo-nav-backdrop" id="seoNavBackdrop" hidden></div>
    <nav id="seoMainNav" aria-label="Catalogue navigation">
      <div class="seo-side-head">
        <img src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic Store">
        <button type="button" class="seo-side-close" id="seoNavClose" aria-label="Close menu">×</button>
      </div>
      <a href="${escHtml(origin)}/" class="nav-link">Home</a>
      <a href="/shop" class="nav-link active">Catalogue</a>
      <a href="/category/rice" class="nav-link">Heirloom Rice</a>
      <a href="/category/millets" class="nav-link">Millets</a>
      <a href="/category/oils" class="nav-link">Cold-Pressed Oils</a>
    </nav>
    <div class="header-actions">
      <a class="shop-cta" href="${escHtml(origin)}/home">Open Store App <span>↗</span></a>
    </div>
  </header>

  ${bodyHtml}

  <footer class="seo-site-footer">
    <div class="seo-footer-inner">
      <div>
        <strong>${escHtml(STORE_ENTITY.name)}</strong> · ${escHtml(STORE_ENTITY.address.streetAddress)}, ${escHtml(STORE_ENTITY.address.addressLocality)} – ${escHtml(STORE_ENTITY.address.postalCode)} · ${escHtml(STORE_ENTITY.telephone)}
      </div>
      <div class="seo-footer-links">
        <a href="/shop">All Products</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/terms">Terms</a>
        <a href="/cookies">Cookies</a>
        <a href="/refunds">Shipping &amp; Refunds</a>
        <a href="/sitemap.xml">Sitemap</a>
      </div>
      <a href="https://hath.co.in" target="_blank" rel="noopener noreferrer" class="seo-built-by">
        <img src="/media/hath-logo.png" alt="hath.co.in" class="seo-built-logo" width="17" height="17" loading="lazy">
        <span>Built by hath.co.in</span>
      </a>
    </div>
  </footer>
  <script>
    (function(){
      var h=document.getElementById('seoHeader'),n=document.getElementById('seoMainNav'),b=document.getElementById('seoMenuBtn'),c=document.getElementById('seoNavClose'),k=document.getElementById('seoNavBackdrop'),cw=0;
      if(!h||!n||!b)return;
      function toggle(o){n.classList.toggle('open',o);b.setAttribute('aria-expanded',String(o));if(k){k.hidden=!o;k.classList.toggle('open',o);}document.body.style.overflow=o?'hidden':'';}
      function sync(){
        var was=document.body.classList.contains('seo-nav-collapsed');
        if(was){document.body.classList.remove('seo-nav-collapsed');n.classList.remove('open');}
        var lw=0;Array.prototype.forEach.call(n.querySelectorAll('a.nav-link'),function(a){lw+=a.offsetWidth+28;});
        if(lw>0)cw=lw;
        var br=h.querySelector('.brand'),ac=h.querySelector('.header-actions');
        var need=(br?br.offsetWidth:120)+(ac?ac.offsetWidth:130)+(cw||n.scrollWidth)+56;
        var col=need>h.clientWidth||window.innerWidth<=768;
        document.body.classList.toggle('seo-nav-collapsed',col);
        if(!col)toggle(false);
      }
      b.onclick=function(){toggle(!n.classList.contains('open'));};
      if(c)c.onclick=function(){toggle(false);};
      if(k)k.onclick=function(){toggle(false);};
      document.addEventListener('keydown',function(e){if(e.key==='Escape')toggle(false);});
      sync();
      window.addEventListener('resize',sync);
      if(typeof ResizeObserver!=='undefined')new ResizeObserver(sync).observe(h);
    })();
  </script>
</body>
</html>`;
}

function productCardHtml(p) {
  const imgSrc = p.img || '/media/goorganic%20navigation%20icon.png';
  const hasDisc = p.originalPrice && Number(p.originalPrice) > Number(p.price);
  return `
    <a class="seo-card" href="/product/${encodeURIComponent(p.id)}">
      <div class="seo-card-media">
        <img src="${escHtml(imgSrc)}" alt="${escHtml(p.name)}${p.unit ? ` ${escHtml(p.unit)}` : ''} — GoOrganic Chennai" loading="lazy" decoding="async">
      </div>
      <div class="seo-card-body">
        <span class="seo-card-cat">${escHtml(p.categoryName || p.categoryId)}</span>
        <h2 class="seo-card-title">${escHtml(p.name)}</h2>
        <span class="seo-card-meta">${escHtml(p.unit || 'Standard pack')} · ${p.inStock === false ? 'Out of stock' : 'In stock'}</span>
        <div class="seo-card-price">
          <span>${formatInr(p.price)}</span>
          ${hasDisc ? `<span class="seo-card-mrp">${formatInr(p.originalPrice)}</span>` : ''}
        </div>
      </div>
    </a>
  `;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const origin = resolveSiteOrigin(req);
  const { type, slug, searchQuery } = parseRoute(req);
  const cfg = getSupabaseConfig();

  if (!cfg.hasAdmin && !cfg.hasPublic) {
    return sendHtml(
      res,
      503,
      renderLayout({
        origin,
        title: 'Store Catalogue Temporarily Unavailable — GoOrganic',
        description: STORE_ENTITY.description,
        canonicalPath: '/shop',
        robots: 'noindex, follow',
        bodyHtml: '<main class="seo-wrap"><h1>Store Catalogue Loading</h1><p>Please open <a href="/">GoOrganic Home</a>.</p></main>'
      }),
      'no-store'
    );
  }

  const useSecret = cfg.hasAdmin;
  const [catRows, prodRows] = await Promise.all([
    supabaseRest('categories', {
      query: {
        select: '*',
        is_active: 'eq.true',
        order: 'sort_order.asc,name.asc'
      },
      useSecret
    }),
    supabaseRest('products', {
      query: {
        select: 'id,category_id,name,description,unit,price_inr,original_price_inr,stock_qty,low_stock_threshold,in_stock,tag,image_url,is_featured,is_bestseller,is_new,is_traditional,is_active',
        is_active: 'eq.true',
        order: 'created_at.desc'
      },
      useSecret
    })
  ]);

  const categories = (Array.isArray(catRows) ? catRows : []).map(mapDbCategory);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const products = (Array.isArray(prodRows) ? prodRows : []).map((row) => mapDbProduct(row, catMap));

  if (type === 'shop') {
    const q = searchQuery.toLowerCase();
    const visibleProducts = q
      ? products.filter((p) => `${p.name} ${p.categoryName} ${p.unit} ${p.desc}`.toLowerCase().includes(q))
      : products;

    const faqs = [
      {
        question: 'Where does GoOrganic deliver from?',
        answer:
          'GoOrganic operates from Anna Nagar West Extension, Chennai (No. GA/580, School Road, Opp. SBOA School, Chennai 600101) with local doorstep delivery and store pickup.'
      },
      {
        question: 'What are the delivery charges on GoOrganic Store?',
        answer: 'Orders of ₹500 or above qualify for free delivery; orders below ₹500 carry a flat ₹50 delivery fee.'
      },
      {
        question: 'What organic products are available in the GoOrganic catalogue?',
        answer: `GoOrganic stocks ${products.length} products across ${categories.length} collections including heirloom Tamil rice, native millets, cold-pressed oils, wild honey, spices, and herbal essentials.`
      }
    ];

    const schemas = [
      buildGroceryStoreJsonLd(origin),
      buildBreadcrumbJsonLd(origin, [
        { name: 'Home', path: '/' },
        { name: 'Shop All Products', path: '/shop' }
      ]),
      buildFaqJsonLd(faqs)
    ];

    const bodyHtml = `
      <section class="legal-hero">
        <div class="legal-hero-inner">
          <p class="eyebrow">THE GOORGANIC PANTRY · CHENNAI</p>
          <h1>${q ? `Search Results for "${escHtml(searchQuery)}"` : 'Organic Groceries, Heirloom Rice & Traditional Staples'}</h1>
          <p>Browse ${visibleProducts.length} chemical-free essentials across ${categories.length} traditional collections from GoOrganic, Anna Nagar, Chennai. Free delivery on orders ₹500+.</p>
        </div>
      </section>
      <main class="seo-wrap">
        <nav class="seo-crumb" aria-label="Breadcrumb">
          <a href="${escHtml(origin)}/">Home</a><span>/</span><span>Shop All Products (${visibleProducts.length})</span>
        </nav>
        <div class="seo-chips" aria-label="Browse collections">
          <a class="seo-chip active" href="/shop">All Collections (${products.length})</a>
          ${categories.filter((c) => !c.parentId).map((c) => `<a class="seo-chip" href="/category/${encodeURIComponent(c.id)}">${escHtml(c.name)}</a>`).join('')}
        </div>
        <div class="seo-grid">
          ${visibleProducts.slice(0, 120).map(productCardHtml).join('')}
        </div>
        <section class="seo-aeo-box">
          <h2>Frequently Asked Questions</h2>
          ${faqs.map((f) => `<div class="seo-faq-item"><h3>${escHtml(f.question)}</h3><p>${escHtml(f.answer)}</p></div>`).join('')}
        </section>
      </main>
    `;

    return sendHtml(
      res,
      200,
      renderLayout({
        origin,
        title: q
          ? `${searchQuery} — Organic Groceries | GoOrganic Chennai`
          : 'All Organic Groceries, Heirloom Rice & Millets | GoOrganic Store Chennai',
        description: `Browse ${products.length} organic groceries across ${categories.length} collections in Chennai: Karuppu Kavuni rice, native millets, wood-pressed oils, wild honey & spices.`,
        canonicalPath: '/shop',
        robots: q ? 'noindex, follow' : 'index, follow',
        schemas,
        bodyHtml
      })
    );
  }

  if (type === 'category') {
    const category = categories.find((c) => c.id === slug);
    if (!category) {
      return sendHtml(
        res,
        404,
        renderLayout({
          origin,
          title: 'Collection Not Found — GoOrganic Store',
          description: 'This organic grocery collection could not be found.',
          canonicalPath: '/shop',
          robots: 'noindex, follow',
          bodyHtml: '<main class="seo-wrap"><h1>Collection Not Found</h1><p>Browse all active collections in our <a href="/shop">GoOrganic Store Catalogue</a>.</p></main>'
        }),
        'no-store'
      );
    }

    const scopeIds = getCategoryScopeIds(categories, category.id);
    const catProducts = products.filter((p) => scopeIds.has(p.categoryId));
    const parentCategory = category.parentId ? categories.find((c) => c.id === category.parentId) || null : null;
    const childCategories = categories.filter((c) => c.parentId === category.id);
    const siblingCategories = parentCategory ? categories.filter((c) => c.parentId === parentCategory.id) : [];
    const inStockCount = catProducts.filter((p) => p.inStock !== false).length;
    const catDesc = category.desc || `Shop ${category.name} online from GoOrganic Store in Anna Nagar, Chennai. ${catProducts.length} chemical-free products with transparent pricing.`;
    const faqs = [
      {
        question: `How many ${category.name} products are available at GoOrganic?`,
        answer: `GoOrganic currently offers ${catProducts.length} ${category.name} items (${inStockCount} in stock) from our Anna Nagar West Extension store in Chennai.`
      },
      {
        question: `How fast is delivery for ${category.name} in Chennai?`,
        answer: 'Orders qualify for local doorstep delivery from Anna Nagar, Chennai, with free delivery on carts of ₹500 or more (₹50 below ₹500).'
      }
    ];

    const breadcrumbTrail = [
      { name: 'Home', path: '/' },
      { name: 'Shop', path: '/shop' },
      ...(parentCategory ? [{ name: parentCategory.name, path: `/category/${parentCategory.id}` }] : []),
      { name: category.name, path: `/category/${category.id}` }
    ];

    const schemas = [
      buildBreadcrumbJsonLd(origin, breadcrumbTrail),
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${category.name} — GoOrganic Store`,
        description: catDesc,
        url: absoluteUrl(origin, `/category/${category.id}`)
      },
      buildFaqJsonLd(faqs)
    ];

    const navSubcategories = childCategories.length ? childCategories : siblingCategories;
    const subChipsHtml = navSubcategories.length
      ? `<div class="seo-chips" aria-label="Subcategories">
          ${parentCategory ? `<a class="seo-chip" href="/category/${encodeURIComponent(parentCategory.id)}">All ${escHtml(parentCategory.name)}</a>` : `<a class="seo-chip active" href="/category/${encodeURIComponent(category.id)}">All ${escHtml(category.name)} (${catProducts.length})</a>`}
          ${navSubcategories.map((sub) => {
            const subCount = products.filter((p) => p.categoryId === sub.id).length;
            return `<a class="seo-chip${sub.id === category.id ? ' active' : ''}" href="/category/${encodeURIComponent(sub.id)}">${escHtml(sub.name)} (${subCount})</a>`;
          }).join('')}
        </div>`
      : '';

    const bodyHtml = `
      <section class="legal-hero">
        <div class="legal-hero-inner">
          <p class="eyebrow">${parentCategory ? `${escHtml(parentCategory.name)} · SUBCATEGORY` : 'COLLECTION · GOORGANIC CHENNAI'}</p>
          <h1>${escHtml(category.name)}</h1>
          <p>${escHtml(catDesc)}</p>
          <div class="seo-cta-row">
            <a class="seo-btn-primary" href="${escHtml(origin)}/home#category?cat=${encodeURIComponent(category.id)}">Shop ${escHtml(category.name)} in App ↗</a>
            ${parentCategory ? `<a class="seo-btn-secondary" href="/category/${encodeURIComponent(parentCategory.id)}">← ${escHtml(parentCategory.name)}</a>` : ''}
            <a class="seo-btn-secondary" href="/shop">All Collections</a>
          </div>
        </div>
      </section>
      <main class="seo-wrap">
        <nav class="seo-crumb" aria-label="Breadcrumb">
          <a href="${escHtml(origin)}/">Home</a><span>/</span><a href="/shop">Shop</a><span>/</span>
          ${parentCategory ? `<a href="/category/${encodeURIComponent(parentCategory.id)}">${escHtml(parentCategory.name)}</a><span>/</span>` : ''}
          <span>${escHtml(category.name)} (${catProducts.length})</span>
        </nav>
        ${subChipsHtml}
        ${childCategories.length && catProducts.length
          ? childCategories.map((sub) => {
              const subItems = catProducts.filter((p) => p.categoryId === sub.id);
              if (!subItems.length) return '';
              return `<section style="margin-bottom:28px;">
                <h2 style="font-family:'Lobster Two',serif;color:#075C35;margin:0 0 12px;">${escHtml(sub.name)} (${subItems.length})</h2>
                <div class="seo-grid">${subItems.map(productCardHtml).join('')}</div>
              </section>`;
            }).join('')
          : `<div class="seo-grid">
          ${catProducts.length ? catProducts.map(productCardHtml).join('') : '<p>No active products are currently assigned to this collection.</p>'}
        </div>`}
        <section class="seo-aeo-box">
          <h2>About Our ${escHtml(category.name)} Collection</h2>
          ${faqs.map((f) => `<div class="seo-faq-item"><h3>${escHtml(f.question)}</h3><p>${escHtml(f.answer)}</p></div>`).join('')}
        </section>
      </main>
    `;

    return sendHtml(
      res,
      200,
      renderLayout({
        origin,
        title: `Buy ${category.name} Online in Chennai — GoOrganic Store`,
        description: catDesc.slice(0, 158),
        canonicalPath: `/category/${category.id}`,
        ogImage: category.img || '/assets/images/slide-1-grains.png',
        schemas,
        bodyHtml
      })
    );
  }

  if (type === 'product') {
    const product = products.find((p) => p.id === slug);
    if (!product) {
      return sendHtml(
        res,
        404,
        renderLayout({
          origin,
          title: 'Product Not Found — GoOrganic Store',
          description: 'This product is no longer listed in the active GoOrganic catalogue.',
          canonicalPath: '/shop',
          robots: 'noindex, follow',
          bodyHtml: '<main class="seo-wrap"><h1>Product Not Found</h1><p>Explore other staples in our <a href="/shop">GoOrganic Store Catalogue</a>.</p></main>'
        }),
        'no-store'
      );
    }

    const related = products.filter((p) => p.categoryId === product.categoryId && p.id !== product.id).slice(0, 8);
    const hasDisc = product.originalPrice && Number(product.originalPrice) > Number(product.price);
    const prodDesc = product.desc || `Buy ${product.name}${product.unit ? ` (${product.unit})` : ''} at ${formatInr(product.price)} from GoOrganic Store, Anna Nagar, Chennai.`;
    const faqs = [
      {
        question: `What is the price and pack size of ${product.name}?`,
        answer: `${product.name} (${product.unit || 'standard pack'}) is priced at ${formatInr(product.price)} at GoOrganic Store${hasDisc ? ` (MRP ${formatInr(product.originalPrice)})` : ''}.`
      },
      {
        question: `Is ${product.name} available for home delivery in Chennai?`,
        answer: `${product.inStock === false ? 'Currently out of stock.' : 'Yes, in stock for doorstep delivery from Anna Nagar, Chennai and store pickup.'} Orders ₹500+ get free delivery.`
      }
    ];

    const schemas = [
      buildBreadcrumbJsonLd(origin, [
        { name: 'Home', path: '/' },
        { name: 'Shop', path: '/shop' },
        { name: product.categoryName || product.categoryId, path: `/category/${product.categoryId}` },
        { name: product.name, path: `/product/${product.id}` }
      ]),
      buildProductJsonLd(origin, product),
      buildFaqJsonLd(faqs)
    ];

    const bodyHtml = `
      <main class="seo-wrap">
        <nav class="seo-crumb" aria-label="Breadcrumb">
          <a href="${escHtml(origin)}/">Home</a><span>/</span>
          <a href="/shop">Shop</a><span>/</span>
          <a href="/category/${encodeURIComponent(product.categoryId)}">${escHtml(product.categoryName || product.categoryId)}</a><span>/</span>
          <span>${escHtml(product.name)}</span>
        </nav>

        <article class="seo-product-hero">
          <div class="seo-product-media">
            <img src="${escHtml(product.img || '/media/goorganic%20navigation%20icon.png')}" alt="${escHtml(product.name)}${product.unit ? ` ${escHtml(product.unit)}` : ''} — GoOrganic Chennai" fetchpriority="high">
          </div>
          <div class="seo-product-info">
            <span class="seo-card-cat">${escHtml(product.categoryName || product.categoryId)}</span>
            <h1>${escHtml(product.name)}</h1>
            <p class="seo-card-meta">${escHtml(product.unit || 'Standard pack')} · SKU ${escHtml(product.id)} · <strong>${product.inStock === false ? 'Out of stock' : 'In stock'}</strong></p>
            <div class="seo-card-price" style="font-size:26px;">
              <span>${formatInr(product.price)}</span>
              ${hasDisc ? `<span class="seo-card-mrp">${formatInr(product.originalPrice)}</span>` : ''}
            </div>
            <p style="font-size:15px;line-height:1.7;color:#394338;margin-top:14px;">${escHtml(prodDesc)}</p>
            <div class="seo-cta-row">
              <a class="seo-btn-primary" href="${escHtml(origin)}/home#product?id=${encodeURIComponent(product.id)}">Add to Cart &amp; Order ↗</a>
              <a class="seo-btn-secondary" href="/category/${encodeURIComponent(product.categoryId)}">More in ${escHtml(product.categoryName || product.categoryId)}</a>
            </div>
          </div>
        </article>

        <section class="seo-aeo-box">
          <h2>Quick Facts &amp; Delivery Details</h2>
          ${faqs.map((f) => `<div class="seo-faq-item"><h3>${escHtml(f.question)}</h3><p>${escHtml(f.answer)}</p></div>`).join('')}
        </section>

        ${related.length ? `
          <section style="margin-top:38px;">
            <h2 style="font-family:'Lobster Two',Georgia,serif;font-size:24px;color:var(--forest);margin-bottom:16px;">Similar Items in ${escHtml(product.categoryName || product.categoryId)}</h2>
            <div class="seo-grid">${related.map(productCardHtml).join('')}</div>
          </section>
        ` : ''}
      </main>
    `;

    return sendHtml(
      res,
      200,
      renderLayout({
        origin,
        title: `${product.name}${product.unit ? ` (${product.unit})` : ''} — Buy Online | GoOrganic Chennai`,
        description: prodDesc.slice(0, 158),
        canonicalPath: `/product/${product.id}`,
        ogType: 'product',
        ogImage: product.img || '/media/goorganic%20navigation%20icon.png',
        schemas,
        bodyHtml
      })
    );
  }

  return sendHtml(
    res,
    404,
    renderLayout({
      origin,
      title: 'Page Not Found — GoOrganic Store',
      description: STORE_ENTITY.description,
      canonicalPath: '/shop',
      robots: 'noindex, follow',
      bodyHtml: '<main class="seo-wrap"><h1>Page Not Found</h1><p>Return to <a href="/">GoOrganic Home</a> or browse our <a href="/shop">Full Catalogue</a>.</p></main>'
    }),
    'no-store'
  );
}
