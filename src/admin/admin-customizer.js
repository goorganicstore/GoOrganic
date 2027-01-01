import { escapeHtml } from '../shared/lib/sanitize.js';
import {
  DEFAULT_SITE_CONFIG,
  THEME_PRESETS,
  fetchSiteConfig,
  saveSiteConfig,
  resetSiteConfig
} from '../shared/lib/site-config.js';
import { getStorefrontOrigin } from './admin-route-guard.js';
import { uploadAdminImage } from './admin-data.js';

const SUBTABS = [
  { id: 'promo', label: 'Promo Banner' },
  { id: 'hero', label: 'Hero Images & Slides' },
  { id: 'sections', label: 'Sections & Copy' },
  { id: 'theme', label: 'Theme & Contact' }
];

function getPath(obj, path) {
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null || typeof cur[k] !== 'object') {
      cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    }
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function isSupabaseStorageUrl(url) {
  return String(url || '').includes('/storage/v1/object/');
}

export function createCustomizerController({ showToast }) {
  const state = {
    tab: 'promo',
    config: structuredClone(DEFAULT_SITE_CONFIG),
    loaded: false,
    saving: false,
    uploadingPath: ''
  };

  async function ensureLoaded(onUpdate) {
    if (state.loaded) return;
    state.loaded = true;
    state.config = await fetchSiteConfig();
    if (onUpdate) onUpdate();
  }

  function renderField(label, path, type = 'text', placeholder = '') {
    const val = getPath(state.config, path);
    if (type === 'checkbox') {
      return `
        <label class="admin-checkbox-inline">
          <input type="checkbox" data-cfg-path="${escapeHtml(path)}" ${val ? 'checked' : ''}>
          <span>${escapeHtml(label)}</span>
        </label>
      `;
    }
    if (type === 'textarea') {
      return `
        <label class="admin-field is-full">
          <span>${escapeHtml(label)}</span>
          <textarea rows="2" data-cfg-path="${escapeHtml(path)}" placeholder="${escapeHtml(placeholder)}">${escapeHtml(val ?? '')}</textarea>
        </label>
      `;
    }
    return `
      <label class="admin-field">
        <span>${escapeHtml(label)}</span>
        <input type="${type}" data-cfg-path="${escapeHtml(path)}" value="${escapeHtml(val ?? '')}" placeholder="${escapeHtml(placeholder)}">
      </label>
    `;
  }

  function renderPromoTab() {
    return `
      <div class="admin-panel">
        <div class="admin-panel-head">
          <h2>Seasonal / Offer Banner</h2>
          ${renderField('Show banner on homepage', 'campaign.enabled', 'checkbox')}
        </div>
        <p class="admin-subtext" style="margin:-8px 0 16px;">
          Use this banner to highlight festive sales, free-delivery thresholds, or new harvest arrivals.
        </p>
        <div class="admin-form-grid">
          ${renderField('Label (e.g. SEASONAL HARVEST)', 'campaign.eyebrow')}
          ${renderField('Offer Headline', 'campaign.title')}
          ${renderField('Button Text', 'campaign.ctaText')}
          ${renderField('Offer Details', 'campaign.text', 'textarea')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Newsletter &amp; Footer Promo</h2></div>
        <div class="admin-form-grid">
          ${renderField('Newsletter Heading', 'footer.newsletterTitle')}
          ${renderField('Newsletter Description', 'footer.newsletterSubtitle')}
          ${renderField('Subscribe Button Label', 'footer.newsletterButton')}
          ${renderField('Search Bar Placeholder', 'storefront.searchPlaceholder')}
        </div>
      </div>
    `;
  }

  function renderSlideImageField(label, path, altText, placeholder) {
    const val = String(getPath(state.config, path) || '').trim();
    const isSupabase = isSupabaseStorageUrl(val);
    const isUploading = state.uploadingPath === path;
    return `
      <div class="admin-slide-media-row">
        <img class="admin-img-preview" src="${escapeHtml(val)}" alt="${escapeHtml(altText)}">
        <div class="admin-slide-media-meta">
          <div class="admin-slide-badges">
            <span class="admin-pill ${isSupabase ? 'admin-pill-green' : 'admin-pill-muted'}">
              ${isSupabase ? 'Supabase Storage' : 'Default / Custom URL'}
            </span>
          </div>
          <label class="admin-field">
            <span>${escapeHtml(label)}</span>
            <input type="text" data-cfg-path="${escapeHtml(path)}" value="${escapeHtml(val)}" placeholder="${escapeHtml(placeholder)}">
          </label>
          <div class="admin-slide-upload-row">
            <label class="admin-btn admin-btn-secondary admin-btn-sm admin-upload-label ${isUploading ? 'is-disabled' : ''}">
              <span>${isUploading ? 'Uploading to Supabase…' : 'Upload to Supabase Storage'}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-upload-cfg-img="${escapeHtml(path)}" ${isUploading ? 'disabled' : ''}>
            </label>
            <span class="admin-subtext">Stored in Supabase <code>site-assets</code> &amp; synced to <code>site_config</code> (max 4 MB).</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderHeroTab() {
    const slides = state.config.landingHero.slides || [];
    const homeSlides = state.config.storefront.heroSlides || [];
    return `
      <div class="admin-panel">
        <div class="admin-panel-head">
          <h2>Main Landing Hero Slides</h2>
          ${renderField('Show hero section', 'landingHero.visible', 'checkbox')}
        </div>
        <div class="admin-stack">
          ${slides.map((s, i) => `
            <div class="admin-subcard">
              <div class="admin-slide-header">
                <div class="admin-subcard-title">Slide ${i + 1}</div>
              </div>
              ${renderSlideImageField(
                'Slide Image URL (Supabase Storage)',
                `landingHero.slides.${i}.bgImage`,
                `Slide ${i + 1} preview`,
                'https://.../storage/v1/object/public/site-assets/...'
              )}
              <div class="admin-form-grid" style="margin-top:12px;">
                ${renderField('Badge Text', `landingHero.slides.${i}.badge`)}
                ${renderField('Headline', `landingHero.slides.${i}.headline`, 'textarea')}
                ${renderField('Description', `landingHero.slides.${i}.subheadline`, 'textarea')}
                ${renderField('Primary Button Text', `landingHero.slides.${i}.ctaText`)}
                ${renderField('Secondary Link Text', `landingHero.slides.${i}.secondaryText`)}
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Shop Page Hero Banners</h2></div>
        <div class="admin-stack">
          ${homeSlides.map((s, i) => `
            <div class="admin-subcard">
              <div class="admin-slide-header">
                <div class="admin-subcard-title">Shop Banner ${i + 1}</div>
              </div>
              ${renderSlideImageField(
                'Banner Image URL (Supabase Storage)',
                `storefront.heroSlides.${i}.bgImage`,
                `Shop banner ${i + 1} preview`,
                'https://.../storage/v1/object/public/site-assets/...'
              )}
              <div class="admin-form-grid" style="margin-top:12px;">
                ${renderField('Badge Text', `storefront.heroSlides.${i}.badge`)}
                ${renderField('CTA Button Text', `storefront.heroSlides.${i}.ctaText`)}
                ${renderField('Banner Title', `storefront.heroSlides.${i}.title`)}
                ${renderField('Banner Subtitle', `storefront.heroSlides.${i}.subtitle`, 'textarea')}
                ${renderField('Value Pills (comma-separated)', `storefront.heroSlides.${i}.pillsText`)}
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Why GoOrganic Section Background</h2></div>
        ${renderSlideImageField(
          'Background Image URL (Supabase Storage)',
          'whySection.bgImage',
          'Why GoOrganic section background preview',
          'https://.../storage/v1/object/public/site-assets/...'
        )}
      </div>
    `;
  }

  function renderSectionsTab() {
    return `
      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Shop Page Sections</h2></div>
        <div class="admin-form-grid">
          ${renderField('Show Categories Strip', 'storefront.sections.categoriesVisible', 'checkbox')}
          ${renderField('Categories Heading', 'storefront.sections.categoriesTitle')}
          ${renderField('Show Featured Picks', 'storefront.sections.featuredVisible', 'checkbox')}
          ${renderField('Featured Heading', 'storefront.sections.featuredTitle')}
          ${renderField('Show Bestsellers', 'storefront.sections.bestsellersVisible', 'checkbox')}
          ${renderField('Bestsellers Heading', 'storefront.sections.bestsellersTitle')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head">
          <h2>Brand Story (About Section)</h2>
          ${renderField('Show About section', 'about.visible', 'checkbox')}
        </div>
        <div class="admin-form-grid">
          ${renderField('Section Label', 'about.eyebrow')}
          ${renderField('Tagline Signature', 'about.signature')}
          ${renderField('Story Headline', 'about.title', 'textarea')}
          ${renderField('Story Paragraph 1', 'about.paragraph1', 'textarea')}
          ${renderField('Story Paragraph 2', 'about.paragraph2', 'textarea')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Homepage Sections Visibility</h2></div>
        <div class="admin-form-grid">
          ${renderField('Show Categories Carousel', 'categoriesSection.visible', 'checkbox')}
          ${renderField('Show Why GoOrganic', 'whySection.visible', 'checkbox')}
          ${renderField('Show Featured Products', 'featuredSection.visible', 'checkbox')}
          ${renderField('Show FAQ', 'faqSection.visible', 'checkbox')}
        </div>
      </div>
    `;
  }

  function renderThemeTab() {
    return `
      <div class="admin-panel">
        <div class="admin-panel-head">
          <h2>Store Theme</h2>
          <span class="admin-subtext">Pick a seasonal look for the entire storefront</span>
        </div>
        <div class="admin-preset-grid">
          ${Object.entries(THEME_PRESETS).map(([key, preset]) => `
            <button type="button" class="admin-preset-btn" data-preset="${escapeHtml(key)}">
              <span class="admin-preset-swatches">
                <i style="background:${preset.colors.forest}"></i>
                <i style="background:${preset.colors.leaf}"></i>
                <i style="background:${preset.colors.gold}"></i>
                <i style="background:${preset.colors.cream}"></i>
              </span>
              <strong>${escapeHtml(preset.label)}</strong>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="admin-panel">
        <div class="admin-panel-head"><h2>Store Contact &amp; Location</h2></div>
        <div class="admin-form-grid">
          ${renderField('Store Name', 'footer.storeTitle')}
          ${renderField('Support Email', 'footer.email', 'email')}
          ${renderField('Primary Phone', 'footer.phonePrimary')}
          ${renderField('Secondary Phone', 'footer.phoneSecondary')}
          ${renderField('Store Address', 'footer.addressHtml', 'textarea')}
          ${renderField('About Blurb (Footer)', 'footer.aboutDesc', 'textarea')}
        </div>
      </div>
    `;
  }

  function render(onUpdate) {
    ensureLoaded(onUpdate);
    const previewUrl = getStorefrontOrigin();
    let tabBody = '';
    if (state.tab === 'promo') tabBody = renderPromoTab();
    else if (state.tab === 'hero') tabBody = renderHeroTab();
    else if (state.tab === 'sections') tabBody = renderSectionsTab();
    else tabBody = renderThemeTab();

    return `
      <div class="admin-customizer-bar">
        <div class="admin-subtabs" role="tablist">
          ${SUBTABS.map((t) => `
            <button type="button" class="admin-subtab ${state.tab === t.id ? 'active' : ''}" data-customizer-tab="${t.id}">
              ${escapeHtml(t.label)}
            </button>
          `).join('')}
        </div>
        <div class="admin-toolbar-group">
          <a class="admin-btn admin-btn-secondary admin-btn-sm" href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener">Preview Store ↗</a>
          <button type="button" class="admin-btn admin-btn-danger admin-btn-sm" id="resetUiConfigBtn">Reset Defaults</button>
          <button type="button" class="admin-btn admin-btn-primary admin-btn-sm" id="saveUiConfigBtn" ${state.saving ? 'disabled' : ''}>
            ${state.saving ? 'Publishing…' : 'Save & Publish'}
          </button>
        </div>
      </div>

      <div class="admin-stack">${tabBody}</div>
    `;
  }

  function bind(root, rerender) {
    root.querySelectorAll('[data-customizer-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.customizerTab;
        rerender();
      });
    });

    root.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = THEME_PRESETS[btn.dataset.preset];
        if (!preset) return;
        state.config.theme.colors = { ...preset.colors };
        showToast(`Selected ${preset.label} — click Save & Publish to apply`);
        rerender();
      });
    });

    root.querySelectorAll('[data-cfg-path]').forEach((input) => {
      const handler = () => {
        const path = input.dataset.cfgPath;
        const val = input.type === 'checkbox' ? input.checked : input.value;
        setPath(state.config, path, val);
      };
      input.addEventListener('input', handler);
      input.addEventListener('change', handler);
    });

    root.querySelectorAll('[data-upload-cfg-img]').forEach((fileInput) => {
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (file.size > 4 * 1024 * 1024) {
          showToast('Image must be 4 MB or smaller for upload.');
          fileInput.value = '';
          return;
        }
        const cfgPath = fileInput.dataset.uploadCfgImg;
        state.uploadingPath = cfgPath;
        rerender();
        try {
          const uploaded = await uploadAdminImage(file, 'site-assets');
          setPath(state.config, cfgPath, uploaded.url);
          const saved = await saveSiteConfig(state.config);
          state.uploadingPath = '';
          state.config = saved.config;
          showToast(
            saved.ok
              ? 'Uploaded to Supabase Storage & published live!'
              : (saved.error || 'Uploaded image, but could not save to Supabase DB')
          );
          rerender();
        } catch (err) {
          state.uploadingPath = '';
          showToast(err.message || 'Image upload failed');
          rerender();
        }
      });
    });

    root.querySelector('#saveUiConfigBtn')?.addEventListener('click', async () => {
      state.saving = true;
      rerender();
      const result = await saveSiteConfig(state.config);
      state.saving = false;
      state.config = result.config;
      showToast(result.ok ? 'Published changes to live storefront!' : (result.error || 'Could not publish changes (API unavailable)'));
      rerender();
    });

    root.querySelector('#resetUiConfigBtn')?.addEventListener('click', async () => {
      state.config = await resetSiteConfig();
      showToast('Restored default storefront');
      rerender();
    });
  }

  return { render, bind };
}
