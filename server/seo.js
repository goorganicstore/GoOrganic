/**
 * Server-side SEO helpers: canonical origin resolution, safe escaping,
 * and Schema.org JSON-LD builders grounded in verified GoOrganic store data.
 */

export const STORE_ENTITY = Object.freeze({
  name: 'GoOrganic Store',
  legalName: 'GoOrganic',
  description:
    'Traditional heirloom Tamil rice, native millets, cold-pressed wood-chekku oils, wild forest honey, and chemical-free organic pantry staples in Anna Nagar, Chennai.',
  telephone: '+91-73587-07173',
  altTelephone: '044-615-0609',
  email: 'organicstorego@gmail.com',
  priceRange: '₹₹',
  address: {
    streetAddress: 'No. GA/580, School Road, Anna Nagar West Extension, Opp. SBOA School',
    addressLocality: 'Chennai',
    addressRegion: 'Tamil Nadu',
    postalCode: '600101',
    addressCountry: 'IN'
  },
  sameAs: [
    'https://www.facebook.com/goorganicstore',
    'https://www.instagram.com/gotoorganic/',
    'https://www.youtube.com/channel/UCSdhKdz5SrCZdSu9moZMQAQ'
  ]
});

export function escHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escXml(str) {
  return escHtml(str);
}

export function resolveRawHost(req) {
  return String((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || 'localhost:3000')
    .split(',')[0]
    .trim();
}

export function isAdminHost(req) {
  const hostname = resolveRawHost(req).split(':')[0].toLowerCase();
  return hostname === 'admin.localhost' || hostname.startsWith('admin.');
}

export function normalizeStorefrontHost(host) {
  const clean = String(host || '').trim();
  const [rawName, ...portParts] = clean.split(':');
  const stripped = String(rawName || '')
    .toLowerCase()
    .replace(/^(?:admin|www|shop|store|delivery)\./i, '');
  if (!stripped) return clean;
  return portParts.length ? `${stripped}:${portParts.join(':')}` : stripped;
}

export function resolveSiteOrigin(req) {
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  const configured = String(
    process.env.SITE_URL ||
    process.env.PUBLIC_SITE_URL ||
    (isProd ? (process.env.FRONTEND_URL || '') : '')
  ).trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const host = normalizeStorefrontHost(resolveRawHost(req));
  const protoHeader = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim().toLowerCase();
  const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
  const proto = protoHeader || (isLocal ? 'http' : 'https');
  return `${proto}://${host}`;
}

export function absoluteUrl(origin, pathname = '/') {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const raw = String(pathname || '/');
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${cleanOrigin}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

export function serializeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

export function buildGroceryStoreJsonLd(origin) {
  return {
    '@context': 'https://schema.org',
    '@type': 'GroceryStore',
    '@id': `${origin}/#store`,
    name: STORE_ENTITY.name,
    description: STORE_ENTITY.description,
    url: `${origin}/`,
    logo: `${origin}/media/goorganic%20navigation%20icon.png`,
    image: `${origin}/assets/images/slide-1-grains.png`,
    telephone: STORE_ENTITY.telephone,
    email: STORE_ENTITY.email,
    priceRange: STORE_ENTITY.priceRange,
    address: {
      '@type': 'PostalAddress',
      ...STORE_ENTITY.address
    },
    areaServed: {
      '@type': 'City',
      name: 'Chennai'
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
        opens: '09:30',
        closes: '21:00'
      }
    ],
    sameAs: STORE_ENTITY.sameAs
  };
}

export function buildBreadcrumbJsonLd(origin, crumbs) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(origin, crumb.path)
    }))
  };
}

export function buildProductJsonLd(origin, product) {
  const url = absoluteUrl(origin, `/product/${encodeURIComponent(product.id)}`);
  const imgUrl = product.img ? absoluteUrl(origin, product.img) : `${origin}/media/goorganic%20navigation%20icon.png`;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    sku: product.id,
    description: product.desc || `${product.name}${product.unit ? ` (${product.unit})` : ''} from ${STORE_ENTITY.name}, Anna Nagar, Chennai.`,
    category: product.categoryName || product.categoryId,
    image: [imgUrl],
    brand: {
      '@type': 'Brand',
      name: 'GoOrganic'
    },
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'INR',
      price: String(Number(product.price || 0)),
      availability: product.inStock === false
        ? 'https://schema.org/OutOfStock'
        : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: {
        '@type': 'Organization',
        name: STORE_ENTITY.name
      },
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: Number(product.price || 0) >= 500 ? '0' : '50',
          currency: 'INR'
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'IN',
          addressRegion: 'TN'
        }
      }
    }
  };
}

export function buildFaqJsonLd(entries) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: entries.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: entry.answer
      }
    }))
  };
}
