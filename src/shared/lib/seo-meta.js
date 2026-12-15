/**
 * Lightweight client SEO & GA4 loader.
 * - Normalizes canonical/og:url to active origin when previewed on staging/local hosts.
 * - Loads Google Analytics 4 only when GA4_MEASUREMENT_ID is configured on the server.
 */
(async function initSeoRuntime() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  try {
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical && window.location.hostname !== 'goorganic.co.in') {
      const current = canonical.getAttribute('href') || '';
      if (current.startsWith('https://goorganic.co.in')) {
        canonical.setAttribute('href', current.replace('https://goorganic.co.in', window.location.origin));
      }
    }
  } catch {
    // Ignore canonical normalization failures.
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
