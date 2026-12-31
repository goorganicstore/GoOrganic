/**
 * Lightweight client SEO & GA4 loader.
 * - Normalizes canonical, og:url, og:image, and twitter:image across subdomains and staging/local hosts.
 * - Loads Google Analytics 4 only when GA4_MEASUREMENT_ID is configured on the server.
 */
(async function initSeoRuntime() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  try {
    const hostname = (window.location.hostname || '').toLowerCase();
    const isProdStoreDomain =
      hostname === 'goorganic.co.in' ||
      hostname === 'www.goorganic.co.in' ||
      hostname === 'shop.goorganic.co.in' ||
      hostname === 'store.goorganic.co.in' ||
      hostname === 'delivery.goorganic.co.in';
    const isProdAdminDomain = hostname === 'admin.goorganic.co.in';

    let targetOrigin = window.location.origin;
    if (isProdStoreDomain) {
      targetOrigin = 'https://goorganic.co.in';
    } else if (isProdAdminDomain) {
      targetOrigin = 'https://admin.goorganic.co.in';
    } else if (/^(?:admin|shop|store|delivery|www)\./i.test(hostname) && !isProdAdminDomain) {
      const stripped = hostname.replace(/^(?:shop|store|delivery|www)\./i, '');
      const port = window.location.port ? `:${window.location.port}` : '';
      targetOrigin = `${window.location.protocol}//${stripped}${port}`;
    }

    const replaceProdOrigin = (rawUrl) => {
      if (!rawUrl) return rawUrl;
      if (rawUrl.startsWith('https://goorganic.co.in')) {
        return rawUrl.replace('https://goorganic.co.in', targetOrigin);
      }
      if (rawUrl.startsWith('https://admin.goorganic.co.in')) {
        return rawUrl.replace('https://admin.goorganic.co.in', isProdAdminDomain ? 'https://admin.goorganic.co.in' : window.location.origin);
      }
      return rawUrl;
    };

    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      const current = canonical.getAttribute('href') || '';
      const next = replaceProdOrigin(current);
      if (next && next !== current) canonical.setAttribute('href', next);
    }

    for (const selector of [
      'meta[property="og:url"]',
      'meta[property="og:image"]',
      'meta[name="twitter:image"]'
    ]) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const current = el.getAttribute('content') || '';
      const next = replaceProdOrigin(current);
      if (next && next !== current) el.setAttribute('content', next);
    }
  } catch {
    // Ignore canonical/OG normalization failures.
  }

  // Keep signed-in customers seamlessly in the store app when browsing legal pages
  try {
    const hasSession = Boolean(
      localStorage.getItem('goorganic-supabase-session') ||
      localStorage.getItem('goorganic-user') ||
      localStorage.getItem('goorganic-dev-session')
    );
    if (hasSession && document.querySelector('.legal-main')) {
      document.querySelectorAll('.site-header a.shop-cta[href="/#login"]').forEach((cta) => {
        cta.setAttribute('href', '/home');
        cta.innerHTML = 'Back to Shop <span>↗</span>';
      });
      document.querySelectorAll('.site-header a.brand[href="/"], .site-header nav a[href="/"], .legal-footer-links a[href="/"]').forEach((link) => {
        link.setAttribute('href', '/home');
      });
    }
  } catch {
    // Ignore storage access restrictions
  }

  try {
    const res = await fetch('/api/public-config', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const cfg = await res.json().catch(() => null);
    const id = cfg && cfg.ga4MeasurementId ? String(cfg.ga4MeasurementId).trim() : '';
    if (!id || !/^G-[A-Z0-9]{4,20}$/i.test(id)) return;

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);

    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
    window.gtag('js', new Date());
    window.gtag('config', id, { anonymize_ip: true });
  } catch {
    // Analytics is optional; fail silently.
  }
})();
