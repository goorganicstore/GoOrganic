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
    .map((f) => `family=${encodeURIComponent(f)}:wght@400;500;600;700`);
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
    const disp = config.theme.displayFont || 'Playfair Display';
    const body = config.theme.bodyFont || 'DM Sans';
    const radius = Number(config.theme.borderRadiusPx ?? 16);
    fontStyle.textContent = `
      body { font-family: "${body}", sans-serif; }
      h1, h2, h3, .brand-mark, .hero-h1 { font-family: "${disp}", Georgia, serif; }
      .hero-pill-btn, .shop-card, .cat-card, .product-card, .footer-card { border-radius: ${radius}px; }
    `;
  }

  // 3. Brand & page titles
  const isHomePage = Boolean(document.getElementById('appHeader'));
  if (config.brand) {
    document.title = isHomePage
      ? (config.brand.homeTitle || document.title)
      : (config.brand.indexTitle || document.title);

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

  // 4. Header nav & CTA (index.html)
  if (config.header && !isHomePage) {
    const loginBtn = document.getElementById('loginNavBtn');
    if (loginBtn && loginBtn.getAttribute('href') === '#login') {
      loginBtn.innerHTML = `${escapeHtml(config.header.ctaText || 'Login')} <span>↗</span>`;
    }
    const nav = document.getElementById('mainNav');
    if (nav && Array.isArray(config.header.navLinks)) {
      const links = nav.querySelectorAll('a');
      config.header.navLinks.forEach((item, idx) => {
        const a = links[idx];
        if (!a) return;
        a.textContent = item.label;
        a.setAttribute('href', item.href);
        a.hidden = item.visible === false;
      });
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
        bgSlides[idx].style.backgroundImage = `url('${slide.bgImage}')`;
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
          why.style.backgroundImage = `url('${config.whySection.bgImage}')`;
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

    if (config.glanceSection) {
      setVisible('#glance', config.glanceSection.visible !== false);
      setText('#glance .eyebrow', config.glanceSection.eyebrow);
      setText('#glance h2', config.glanceSection.title);
      const statCards = document.querySelectorAll('#glance .number-card, #glance .stat-box');
      (config.glanceSection.stats || []).forEach((s, idx) => {
        if (!statCards[idx]) return;
        const num = statCards[idx].querySelector('.num, .stat-num, strong');
        const lbl = statCards[idx].querySelector('.lbl, .stat-label, p, span:last-child');
        if (num) num.textContent = s.value;
        if (lbl) lbl.textContent = s.label;
      });
    }

    if (config.journalSection) {
      setVisible('#journal', config.journalSection.visible !== false);
      setText('#journal .eyebrow', config.journalSection.eyebrow);
      setText('#journal h2', config.journalSection.title);
    }

    if (config.testimonialsSection) {
      setVisible('#testimonials', config.testimonialsSection.visible !== false);
      setText('#testimonials .eyebrow', config.testimonialsSection.eyebrow);
      setText('#testimonials h2', config.testimonialsSection.title);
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
      const el = document.getElementById(`heroSlide${idx}`);
      if (el && slide.bgImage) {
        el.style.backgroundImage = `url('${slide.bgImage}')`;
      }
    });
    const sec = config.storefront.sections || {};
    setVisible('.home-categories-section', sec.categoriesVisible !== false);
    setText('.home-categories-section h2', sec.categoriesTitle);
    setVisible('.home-featured-section', sec.featuredVisible !== false);
    setText('.home-featured-section h2', sec.featuredTitle);
    setVisible('.home-bestsellers-section', sec.bestsellersVisible !== false);
    setText('.home-bestsellers-section h2', sec.bestsellersTitle);
    setVisible('.home-collections-section', sec.collectionsVisible !== false);
    setText('.home-collections-section h2', sec.collectionsTitle);
    setVisible('.home-journal-section', sec.journalVisible !== false);
    setText('.home-journal-section h2', sec.journalTitle);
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
