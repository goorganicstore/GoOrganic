import { escapeHtml } from './sanitize.js';
import { readCachedSiteConfig, fetchSiteConfig } from './site-config.js';

function setText(selector, value) {
  if (value == null) return;
  const el = document.querySelector(selector);
  if (el) el.textContent = String(value);
}

function setVisible(selector, visible) {
  const el = document.querySelector(selector);
  if (el) el.hidden = !visible;
}

function ensureGoogleFonts(displayFont, bodyFont) {
  const families = [displayFont, bodyFont]
    .filter(Boolean)
    .map((f) => {
      if (String(f).trim().toLowerCase() === 'lobster two') {
        return `family=${encodeURIComponent(f)}:ital,wght@0,400;0,700;1,400;1,700`;
      }
      return `family=${encodeURIComponent(f)}:wght@400;500;600;700`;
    });
  if (!families.length) return;
  let link = document.getElementById('goorganicDynamicFonts');
  if (!link) {
    link = document.createElement('link');
    link.id = 'goorganicDynamicFonts';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  link.href = `https://fonts.googleapis.com/css2?${families.join('&')}&display=swap`;
}

function formatHeadlineLines(text) {
  const lines = String(text || '').split('\n');
  return lines.map((line) => escapeHtml(line)).join('<br>');
}

function toSafeCssUrl(url) {
  const clean = String(url || '').replace(/[\r\n'"]/g, '').trim();
  return clean ? `url('${clean}')` : '';
}

export function applySiteConfig(config) {
  if (!config || typeof config !== 'object') return;
  const rootStyle = document.documentElement.style;

  // 1. Theme CSS variables
  const colors = config.theme && config.theme.colors;
  if (colors) {
    for (const [token, value] of Object.entries(colors)) {
      if (value) rootStyle.setProperty(`--${token}`, value);
    }
  }

  // 2. Typography & layout tokens
  if (config.theme) {
    ensureGoogleFonts(config.theme.displayFont, config.theme.bodyFont);
    if (config.theme.bodyFont) {
      document.body.style.fontFamily = `"${config.theme.bodyFont}", sans-serif`;
    }
    if (config.theme.baseFontSizePx) {
      document.body.style.fontSize = `${Number(config.theme.baseFontSizePx)}px`;
    }
    let fontStyle = document.getElementById('goorganicDynamicTypography');
    if (!fontStyle) {
      fontStyle = document.createElement('style');
      fontStyle.id = 'goorganicDynamicTypography';
      document.head.appendChild(fontStyle);
    }
    const disp = config.theme.displayFont || 'Lobster Two';
    const body = config.theme.bodyFont || 'DM Sans';
    const radius = Number(config.theme.borderRadiusPx ?? 16);
    fontStyle.textContent = `
      body { font-family: "${body}", sans-serif; }
      h1, h2, h3, h4, .brand-mark, .hero-h1, .section-head h2, .page-hero h2, .product-page-title, .category-page-hero__title { font-family: "${disp}", Georgia, cursive, serif; }
      .hero-pill-btn, .shop-card, .cat-card, .product-card, .footer-card { border-radius: ${radius}px; }
    `;
  }

  // 3. Brand & page titles
  const isHomePage = Boolean(document.getElementById('appHeader'));
  if (config.brand) {
    const rawTitle = isHomePage
      ? (config.brand.homeTitle || document.title)
      : (config.brand.indexTitle || document.title);
    document.title = String(rawTitle || 'GoOrganic').replace(/\s*[—–-]\s*Goodness,?\s*grown.*$/i, '').trim() || 'GoOrganic';

    document.querySelectorAll('.brand-name').forEach((el) => {
      const small = el.querySelector('small');
      if (small) {
        el.childNodes[0].textContent = config.brand.name || 'goorganic';
      } else {
        el.textContent = config.brand.name || 'goorganic';
      }
    });
    const footerLogo = document.querySelector('.footer-logo .logo-text');
    if (footerLogo) {
      const sub = config.brand.footerSubtitle || 'STORE';
      footerLogo.innerHTML = `${escapeHtml(config.brand.name || 'goorganic')}<small>${escapeHtml(sub)}</small>`;
    }
  }

  // 4. Header CTA (index.html)
  if (config.header && !isHomePage) {
    const loginBtn = document.getElementById('loginNavBtn');
    if (loginBtn && loginBtn.getAttribute('href') === '#login') {
      loginBtn.innerHTML = `${escapeHtml(config.header.ctaText || 'Login')} <span>↗</span>`;
    }
  }

  // 5. Campaign Banner (index.html)
  if (config.campaign) {
    const camp = document.getElementById('campaignSection');
    if (camp) {
      camp.hidden = !config.campaign.enabled;
      const eyebrow = camp.querySelector('.eyebrow');
      if (eyebrow) eyebrow.textContent = config.campaign.eyebrow || '';
      setText('#campaignTitle', config.campaign.title);
      setText('#campaignText', config.campaign.text);
      const cta = camp.querySelector('.text-link');
      if (cta && config.campaign.ctaText) cta.textContent = config.campaign.ctaText;
    }
  }

  // 6. Landing Hero Slides (index.html)
  if (config.landingHero && !isHomePage) {
    setVisible('#hero', config.landingHero.visible !== false);
    const bgSlides = document.querySelectorAll('#heroBgLayers .hero-bg-slide');
    const panes = document.querySelectorAll('#heroSlidesWrapper .hero-slide-pane');
    (config.landingHero.slides || []).forEach((slide, idx) => {
      if (bgSlides[idx] && slide.bgImage) {
        bgSlides[idx].style.backgroundImage = toSafeCssUrl(slide.bgImage);
      }
      const pane = panes[idx];
      if (!pane) return;
      const badgeText = pane.querySelector('.hero-badge span:last-child, .hero-badge');
      if (badgeText && slide.badge) badgeText.textContent = slide.badge;
      const h1 = pane.querySelector('.hero-h1');
      if (h1 && slide.headline) h1.innerHTML = formatHeadlineLines(slide.headline);
      const sub = pane.querySelector('.hero-subheadline');
      if (sub && slide.subheadline) sub.textContent = slide.subheadline;
      const btn = pane.querySelector('.hero-pill-btn');
      if (btn && slide.ctaText) btn.innerHTML = `${escapeHtml(slide.ctaText)} <span>↗</span>`;
      const sec = pane.querySelector('.hero-text-link');
      if (sec) {
        if (slide.secondaryText) sec.textContent = slide.secondaryText;
        if (slide.secondaryHref) sec.setAttribute('href', slide.secondaryHref);
      }
    });
  }

  // 7. Landing Sections (index.html)
  if (!isHomePage) {
    if (config.about) {
      setVisible('#about', config.about.visible !== false);
      setText('#about .eyebrow', config.about.eyebrow);
      setText('#about h2', config.about.title);
      const ps = document.querySelectorAll('#about .layer-secondary > p');
      if (ps[0] && config.about.paragraph1) ps[0].textContent = config.about.paragraph1;
      if (ps[1] && config.about.paragraph2) ps[1].textContent = config.about.paragraph2;
      const cta = document.querySelector('#about .under-link');
      if (cta && config.about.ctaText) cta.innerHTML = `${escapeHtml(config.about.ctaText)} <span>↗</span>`;
      setText('#about .signature', config.about.signature);
    }

    if (config.categoriesSection) {
      setVisible('#categories', config.categoriesSection.visible !== false);
      setText('#categories .eyebrow', config.categoriesSection.eyebrow);
      setText('#categories h2', config.categoriesSection.title);
    }

    if (config.whySection) {
      const why = document.getElementById('whyGoOrganic');
      if (why) {
        why.hidden = config.whySection.visible === false;
        if (config.whySection.bgImage) {
          why.style.backgroundImage = toSafeCssUrl(config.whySection.bgImage);
        }
        setText('#whyGoOrganic .eyebrow', config.whySection.eyebrow);
        setText('#whyGoOrganic h2', config.whySection.title);
        const cards = why.querySelectorAll('.why-card, .pillar-card');
        (config.whySection.cards || []).forEach((c, idx) => {
          if (!cards[idx]) return;
          const h3 = cards[idx].querySelector('h3');
          const p = cards[idx].querySelector('p');
          if (h3) h3.textContent = c.title;
          if (p) p.textContent = c.desc;
        });
      }
    }

    if (config.featuredSection) {
      setVisible('#featured', config.featuredSection.visible !== false);
      setText('#featured .eyebrow', config.featuredSection.eyebrow);
      setText('#featured h2', config.featuredSection.title);
      const cta = document.getElementById('featuredShopCta');
      if (cta && config.featuredSection.ctaText) {
        cta.innerHTML = `${escapeHtml(config.featuredSection.ctaText)} <span>↗</span>`;
      }
    }

    if (config.faqSection) {
      setVisible('.faq-section', config.faqSection.visible !== false);
      setText('.faq-section .eyebrow', config.faqSection.eyebrow);
      setText('.faq-section h2', config.faqSection.title);
    }
  }

  // 8. Storefront (home.html)
  if (config.storefront && isHomePage) {
    const searchInput = document.getElementById('appSearchInput');
    if (searchInput && config.storefront.searchPlaceholder) {
      searchInput.placeholder = config.storefront.searchPlaceholder;
    }
    const slides = config.storefront.heroSlides || [];
    slides.forEach((slide, idx) => {
      const el = document.getElementById(`heroSlide${idx}`)
        || document.querySelector(`#heroBgLayers .hero-bg-slide[data-slide="${idx}"]`);
      if (el && slide.bgImage) {
        el.style.backgroundImage = toSafeCssUrl(slide.bgImage);
      }
      const pane = document.querySelector(`#heroSlidesWrapper .hero-slide-pane[data-slide="${idx}"]`);
      if (pane) {
        const badgeEl = pane.querySelector('.home-hero-badge');
        const titleEl = pane.querySelector('.home-hero-title');
        const subEl = pane.querySelector('.home-hero-sub');
        const pillsEl = pane.querySelector('.home-hero-pills');
        const ctaEl = pane.querySelector('.home-hero-cta');
        if (badgeEl && slide.badge) badgeEl.textContent = slide.badge;
        if (titleEl && slide.title) titleEl.textContent = slide.title;
        if (subEl && slide.subtitle) subEl.textContent = slide.subtitle;
        if (ctaEl && slide.ctaText) ctaEl.textContent = slide.ctaText;
        if (pillsEl && slide.pillsText != null) {
          const items = String(slide.pillsText).split(',').map((s) => s.trim()).filter(Boolean);
          if (items.length) {
            pillsEl.innerHTML = '';
            items.forEach((txt) => {
              const span = document.createElement('span');
              span.textContent = txt;
              pillsEl.appendChild(span);
            });
          }
        }
      }
    });
    const sec = config.storefront.sections || {};
    setVisible('.home-categories-section', sec.categoriesVisible !== false);
    setText('.home-categories-section h2', sec.categoriesTitle);
    setVisible('.home-featured-section', sec.featuredVisible !== false);
    setText('.home-featured-section h2', sec.featuredTitle);
    setVisible('.home-bestsellers-section', sec.bestsellersVisible !== false);
    setText('.home-bestsellers-section h2', sec.bestsellersTitle);
  }

  // 9. Footer & Newsletter (both pages)
  if (config.footer) {
    setText('.newsletter-text h3', config.footer.newsletterTitle);
    setText('.newsletter-text p', config.footer.newsletterSubtitle);
    const nlInput = document.querySelector('#newsletterForm input');
    if (nlInput && config.footer.newsletterPlaceholder) {
      nlInput.placeholder = config.footer.newsletterPlaceholder;
    }
    const nlBtn = document.querySelector('#newsletterForm button');
    if (nlBtn && config.footer.newsletterButton) {
      nlBtn.innerHTML = `${escapeHtml(config.footer.newsletterButton)} <span>→</span>`;
    }
    setText('.footer-desc', config.footer.aboutDesc);
    setText('.footer-info .map-link b', config.footer.storeTitle);
    const addrP = document.querySelector('.footer-info .map-link p');
    if (addrP && config.footer.addressHtml) {
      addrP.innerHTML = config.footer.addressHtml;
    }
    const primaryPhone = document.querySelector('.footer-info a[href^="tel:"]:not(.alt-phone)');
    if (primaryPhone && config.footer.phonePrimary) {
      primaryPhone.textContent = config.footer.phonePrimary;
      primaryPhone.href = `tel:${config.footer.phonePrimary.replace(/\s+/g, '')}`;
    }
    const secPhone = document.querySelector('.footer-info a.alt-phone');
    if (secPhone && config.footer.phoneSecondary) {
      secPhone.textContent = config.footer.phoneSecondary;
      secPhone.href = `tel:${config.footer.phoneSecondary.replace(/\s+/g, '')}`;
    }
    const emailLink = document.querySelector('.footer-info a[href^="mailto:"]');
    if (emailLink && config.footer.email) {
      emailLink.textContent = config.footer.email;
      emailLink.href = `mailto:${config.footer.email}`;
    }
    setText('.footer-bottom p, .footer-copyright', config.footer.copyright);
  }

  // 10. Custom CSS Override
  let customStyle = document.getElementById('goorganicCustomCss');
  if (!customStyle) {
    customStyle = document.createElement('style');
    customStyle.id = 'goorganicCustomCss';
    document.head.appendChild(customStyle);
  }
  customStyle.textContent = String(config.customCss || '');
}

// Apply cached config immediately, then sync from server
applySiteConfig(readCachedSiteConfig());
fetchSiteConfig().then(applySiteConfig);
