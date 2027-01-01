/**
 * shop-app.js
 * GoOrganic — Post-login shopping SPA (vanilla JS)
 * Depends on: shop-data.js (GOORGANIC_CATEGORIES, GOORGANIC_PRODUCTS, DEMO_ORDERS, ShopApp)
 *
 * Binds to existing home.html markup (camelCase IDs). Does NOT replace
 * #appHeader or #floatingNav innerHTML.
 */
'use strict';

/* ============================================================
   0. GUARDS & SHORTCUTS
   ============================================================ */

if (typeof ShopApp === 'undefined') {
  console.error('[GoOrganic] shop-data.js must load before shop-app.js');
}

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const uiIcon = (name, size, cls) => (window.GoOrganicIcons ? window.GoOrganicIcons.svg(name, size, cls) : '');

const FREE_DELIVERY_MIN = 500;
const DELIVERY_FEE = 50;
const VIEWS = ['home', 'shop', 'category', 'product', 'wishlist', 'cart', 'history', 'help', 'profile'];
const STORAGE = {
  shopView: 'goo-shop-view',
  browsed: 'goo-browsed'
};

/** Local UI flags (ShopApp remains source of truth for cart/wishlist/filters/user). */
const UI = {
  shopViewMode: sessionStorage.getItem(STORAGE.shopView) || 'grid',
  shopPage: 1,
  shopPageSize: (() => {
    const stored = sessionStorage.getItem('goorganic-shop-page-size');
    if (stored === null || stored === '') return 24;
    const raw = Number(stored);
    return [24, 50, 100, 0].includes(raw) ? raw : 24;
  })(),
  profileSection: 'personal',
  currentCategoryId: null,
  categorySearch: '',
  categorySort: 'default',
  categoryInStock: false,
  currentProductId: null,
  lastBrowseView: 'home',
  orderStatusFilter: 'All',
  expandedOrderIds: new Set(),
  checkoutCoords: null,
  lastPaymentOutcome: null,
  filtersBuilt: false,
  expandedShopCategoryParents: new Set(),
  expandedDropdownCategoryParents: new Set(),
  priceTouched: false,
  helpBuilt: false,
  activeFaqCat: '',
  helpTicketsLoaded: false,
  hero: { index: 0, timer: null, paused: false, touchX: null },
  eventsBound: false
};

/* ============================================================
   1. HELPERS
   ============================================================ */

const FALLBACK_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#FFF8ED"/><circle cx="200" cy="145" r="46" fill="#E8F5EC"/><path d="M200 118c18 10 26 28 18 46-12 6-28 2-36-10 2-18 8-28 18-36z" fill="#36A968"/></svg>');

function safeImgUrl(url) {
  const clean = String(url || '').trim();
  return clean || FALLBACK_IMG;
}

function whenBackendReady() {
  if (window.GoOrganicBackend) return Promise.resolve(window.GoOrganicBackend);
  return new Promise(resolve => {
    window.addEventListener('goorganic:backend-ready', e => resolve(e.detail), { once: true });
  });
}

let LIVE_ORDERS = [];
let LIVE_ADDRESSES = [];
let LIVE_NOTIF_PREFS = { order: true, offers: true, newsletter: false };

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(n) {
  return typeof ShopApp !== 'undefined' && ShopApp.money
    ? ShopApp.money(n)
    : '₹' + Number(n).toLocaleString('en-IN');
}

function deliveryCharge(subtotal) {
  return subtotal >= FREE_DELIVERY_MIN ? 0 : DELIVERY_FEE;
}

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getInitials(name) {
  const parts = String(name || 'G').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'G';
  return parts.map(p => p[0]).join('').toUpperCase().slice(0, 2);
}

function findProduct(id) {
  return ShopApp._findProduct(id) || GOORGANIC_PRODUCTS.find(p => p.id === id);
}

function getScopedPriceBoundsProducts() {
  if (typeof ShopApp !== 'undefined' && typeof ShopApp.getFilteredProducts === 'function' && ShopApp.filters) {
    const f = ShopApp.filters;
    const prevMin = f.priceMin;
    const prevMax = f.priceMax;
    f.priceMin = 0;
    f.priceMax = Number.MAX_SAFE_INTEGER;
    try {
      const scoped = ShopApp.getFilteredProducts();
      if (scoped && scoped.length) return scoped;
    } finally {
      f.priceMin = prevMin;
      f.priceMax = prevMax;
    }
  }
  return GOORGANIC_PRODUCTS;
}

function productPriceBounds() {
  const list = getScopedPriceBoundsProducts();
  if (!list.length) return { min: 0, max: 0 };
  const prices = list.map(p => Number(p.price) || 0);
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  return {
    min: Math.floor(rawMin / 10) * 10,
    max: Math.ceil(rawMax / 10) * 10
  };
}

function hasDiscount(p) {
  return !!(p.originalPrice && p.originalPrice > p.price);
}

function discountPct(p) {
  if (!hasDiscount(p)) return 0;
  return Math.round(((p.originalPrice - p.price) / p.originalPrice) * 100);
}

function resolveCategoryId(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  const byId = GOORGANIC_CATEGORIES.find(c => c.id === v || c.id === value);
  if (byId) return byId.id;
  const byName = GOORGANIC_CATEGORIES.find(c => c.name.toLowerCase() === v);
  return byName ? byName.id : null;
}

function trackBrowse(productId) {
  let list = [];
  try { list = JSON.parse(sessionStorage.getItem(STORAGE.browsed) || '[]'); } catch (e) { list = []; }
  list = [productId, ...list.filter(id => id !== productId)].slice(0, 12);
  sessionStorage.setItem(STORAGE.browsed, JSON.stringify(list));
}

function getCustomerOrders() {
  return Array.isArray(LIVE_ORDERS)
    ? [...LIVE_ORDERS].sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)))
    : [];
}

function statusClass(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('deliver')) return 'delivered';
  if (s.includes('out for') || s.includes('ship')) return 'shipped';
  if (s.includes('cancel')) return 'cancelled';
  if (s.includes('pending')) return 'pending';
  return 'processing';
}

function openOverlay(el) {
  if (!el) return;
  el.hidden = false;
  el.removeAttribute('hidden');
  el.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function unlockScrollIfNoModal() {
  if (![
    'checkoutModalOverlay',
    'orderConfirmOverlay',
    'filterDrawerOverlay',
    'filterDrawer',
    'sideNavDrawer'
  ].some(id => {
    const node = document.getElementById(id);
    if (!node) return false;
    return (id === 'sideNavDrawer' || id === 'filterDrawer')
      ? node.classList.contains('open')
      : !node.hidden;
  })) {
    document.body.style.overflow = '';
  }
}

function closeOverlay(el) {
  if (!el) return;
  el.hidden = true;
  el.setAttribute('hidden', '');
  el.classList.remove('open');
  unlockScrollIfNoModal();
}

/* ============================================================
   2. TOAST
   Prefer #appToast (home.html). Fall back to ShopApp.toast / ToastSystem.
   CSS bridge note: .app-toast.show.toast-success|error|info
   ============================================================ */

function showToast(msg, type) {
  type = type || 'success';
  const el = document.getElementById('appToast');
  if (el) {
    el.className = 'app-toast show toast-' + type;
    el.textContent = msg;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.classList.remove('show');
    }, 3000);
    return;
  }
  if (typeof ShopApp !== 'undefined' && ShopApp.toast) {
    ShopApp.toast(msg, type);
  }
}

/* ============================================================
   3. AUTH GUARD
   ============================================================ */

function hasOAuthCallbackParams() {
  const qs = new URLSearchParams(window.location.search);
  return qs.has('code') || window.location.hash.includes('access_token=');
}

function authGuard() {
  if (hasOAuthCallbackParams()) return true;
  const raw = localStorage.getItem('goorganic-user');
  if (!raw) {
    window.location.href = getCanonicalStoreOrigin() + '/#login';
    return false;
  }
  try {
    JSON.parse(raw);
  } catch (e) {
    window.location.href = getCanonicalStoreOrigin() + '/#login';
    return false;
  }
  return true;
}

function setAvatarInitials() {
  const user = ShopApp.currentUser || {};
  const initials = getInitials(user.name || user.fullName || 'G');
  const small = document.getElementById('avatarInitials');
  const large = document.getElementById('profileAvatarLarge');
  if (small) small.textContent = initials;
  if (large) large.textContent = initials;
  const nameEl = document.getElementById('profileDisplayName');
  const fullName = user.name || user.fullName || 'Member';
  if (nameEl) {
    nameEl.textContent = fullName;
    nameEl.setAttribute('title', fullName);
  }
}

/* ============================================================
   4. NAVIGATION & HASH ROUTING
   ============================================================ */

function parseHash() {
  const raw = (location.hash || '#home').replace(/^#/, '');
  const [pathPart, queryPart] = raw.split('?');
  const view = (pathPart || 'home').toLowerCase();
  const params = {};
  if (queryPart) {
    queryPart.split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || '');
    });
  }
  // Also support #shop?cat=oils already handled; support leftover search params after hash
  return { view: VIEWS.includes(view) ? view : 'home', params };
}

function getCanonicalStoreOrigin() {
  const host = (window.location.hostname || '').toLowerCase();
  if (
    host === 'goorganic.co.in' ||
    host === 'www.goorganic.co.in' ||
    host === 'shop.goorganic.co.in' ||
    host === 'store.goorganic.co.in'
  ) {
    return 'https://goorganic.co.in';
  }
  if (/^(?:www|shop|store)\./i.test(host)) {
    const stripped = host.replace(/^(?:www|shop|store)\./i, '');
    const port = window.location.port ? ':' + window.location.port : '';
    return window.location.protocol + '//' + stripped + port;
  }
  return window.location.origin;
}

function syncDynamicSeo({ canonicalPath = '/shop', description = '', schema = null } = {}) {
  try {
    const origin = getCanonicalStoreOrigin();
    const canonicalUrl = canonicalPath ? origin + canonicalPath : '';
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl && canonicalUrl) {
      canonicalEl.setAttribute('href', canonicalUrl);
    }
    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl && canonicalUrl) {
      ogUrlEl.setAttribute('content', canonicalUrl);
    }
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl && description) {
      descEl.setAttribute('content', String(description).slice(0, 158));
    }
    const existingSchema = document.getElementById('dynamicSeoJsonLd');
    if (schema) {
      const node = existingSchema || document.createElement('script');
      node.type = 'application/ld+json';
      node.id = 'dynamicSeoJsonLd';
      node.textContent = JSON.stringify(schema);
      if (!existingSchema) document.head.appendChild(node);
    } else if (existingSchema) {
      existingSchema.remove();
    }
  } catch {
    // Ignore SEO DOM update failures.
  }
}

function navigate(viewName, opts) {
  opts = opts || {};
  const normalized = viewName === 'track' ? 'history' : viewName;
  const view = VIEWS.includes(normalized) ? normalized : 'home';
  const targetId = 'view-' + view;

  $$('.view').forEach(el => el.classList.remove('active'));
  const target = document.getElementById(targetId);
  if (target) target.classList.add('active');

  $$('.fnav-item[data-view]').forEach(item => {
    item.classList.toggle('active', item.getAttribute('data-view') === view);
  });
  $$('.side-nav-item[data-view]').forEach(item => {
    item.classList.toggle('active', item.getAttribute('data-view') === view);
  });
  const navCatBtn = document.getElementById('navCategoriesBtn');
  if (navCatBtn) navCatBtn.classList.toggle('active', view === 'category');

  const prevView = ShopApp.activeView;
  if (prevView && prevView !== 'product') {
    UI.lastBrowseView = prevView;
  }

  ShopApp.activeView = view;

  if (!opts.skipHash) {
    let hash = '#' + view;
    if (opts.cat) hash += '?cat=' + encodeURIComponent(opts.cat);
    else if (opts.pid) hash += '?id=' + encodeURIComponent(opts.pid);
    if (location.hash !== hash) {
      if (opts.pushHistory) history.pushState(null, '', hash);
      else history.replaceState(null, '', hash);
    } else if (opts.forceHash) {
      location.hash = hash;
    }
  }

  closeCatDropdown();
  closeSideNav();

  switch (view) {
    case 'home':
      syncDynamicSeo({
        canonicalPath: '/shop',
        description: 'Shop traditional Tamil heirloom rice, native millets, wood-pressed oils, wild honey & organic pantry staples from GoOrganic Store, Anna Nagar, Chennai.'
      });
      renderHome();
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      break;
    case 'shop':
      syncDynamicSeo({
        canonicalPath: '/shop',
        description: 'Browse all organic groceries, prices, and traditional pantry essentials from GoOrganic Store, Chennai.'
      });
      renderShop();
      break;
    case 'category':
      renderCategoryPage(opts.cat || UI.currentCategoryId);
      break;
    case 'product':
      renderProductPage(opts.pid || UI.currentProductId);
      break;
    case 'wishlist': renderWishlist(); break;
    case 'cart': renderCart(); break;
    case 'history':
      renderHistory();
      if (typeof window.__syncCustomerOrders === 'function') {
        window.__syncCustomerOrders();
      }
      break;
    case 'help': renderHelp(); break;
    case 'profile': renderProfile(); break;
  }

  if (view !== 'home') {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }
}

function applyNavDataset(el) {
  if (!el) return;
  const view = el.getAttribute('data-nav') || el.getAttribute('data-view');
  if (!view || !VIEWS.includes(view)) return;

  const filter = el.getAttribute('data-filter');
  const category = el.getAttribute('data-category');

  // Reset shop filters when navigating with intent
  if (view === 'category') {
    const id = params.cat ? (resolveCategoryId(params.cat) || params.cat) : UI.currentCategoryId;
    if (id && GOORGANIC_CATEGORIES.some(c => c.id === id)) {
      UI.currentCategoryId = id;
      navigate('category', { cat: id, skipHash: true });
      return;
    }
    navigate('home', { skipHash: true });
    return;
  }
  if (view === 'shop') {
    resetShopFiltersSoft();
    if (filter === 'discounted') ShopApp.filters.discounted = true;
    if (filter === 'new') ShopApp.filters.isNew = true;
    if (filter === 'traditional') ShopApp.filters.traditional = true;
    if (category) {
      const id = resolveCategoryId(category);
      if (id) ShopApp.filters.categories = [id];
    }
  }

  navigate(view, category ? { cat: resolveCategoryId(category) || category } : {});
}

function resetShopFiltersSoft() {
  UI.priceTouched = false;
  UI.shopPage = 1;
  ShopApp.filters.categories = [];
  ShopApp.filters.brands = [];
  ShopApp.filters.unitTypes = [];
  ShopApp.filters.search = '';
  ShopApp.filters.inStock = false;
  ShopApp.filters.discounted = false;
  ShopApp.filters.isNew = false;
  ShopApp.filters.traditional = false;
  ShopApp.filters.featured = false;
  ShopApp.filters.bestseller = false;
  ShopApp.filters.sort = 'default';
  const bounds = productPriceBounds();
  ShopApp.filters.priceMin = bounds.min;
  ShopApp.filters.priceMax = bounds.max;
  syncFilterControlsFromState();
}

function routeFromHash() {
  const { view, params } = parseHash();
  if (view === 'product') {
    if (params.id && findProduct(params.id)) {
      UI.currentProductId = params.id;
      navigate('product', { pid: params.id, skipHash: true });
      return;
    }
    navigate('home', { skipHash: true });
    return;
  }
  if (view === 'category') {
    const id = params.cat ? (resolveCategoryId(params.cat) || params.cat) : UI.currentCategoryId;
    if (id && GOORGANIC_CATEGORIES.some(c => c.id === id)) {
      UI.currentCategoryId = id;
      navigate('category', { cat: id, skipHash: true });
      return;
    }
    navigate('home', { skipHash: true });
    return;
  }
  if (view === 'shop') {
    if (params.cat) {
      const id = resolveCategoryId(params.cat);
      if (id) {
        ShopApp.filters.categories = [id];
      }
    }
    if (params.q) ShopApp.filters.search = params.q;
    if (params.filter === 'discounted') ShopApp.filters.discounted = true;
    if (params.filter === 'new') ShopApp.filters.isNew = true;
    if (params.filter === 'traditional') ShopApp.filters.traditional = true;
  }
  navigate(view, { skipHash: true });
}

/* Override ShopApp.navigate so any residual calls go through our SPA router */
ShopApp.navigate = function (viewName) {
  navigate(viewName);
};

/* ============================================================
   5. PRODUCT CARDS
   ============================================================ */

function productTagsHTML(p) {
  const tags = [];
  if (p.tag) tags.push('<span class="pcard-tag">' + esc(p.tag) + '</span>');
  if (p.isNew) tags.push('<span class="pcard-tag pcard-tag--new">NEW</span>');
  if (!p.inStock) tags.push('<span class="pcard-tag pcard-tag--oos">OUT OF STOCK</span>');
  return tags.length
    ? '<div class="product-card-app__tags">' + tags.join('') + '</div>'
    : '';
}

function priceRowHTML(p, priceClass, mrpClass, discClass) {
  const disc = hasDiscount(p);
  return (
    '<div class="product-card-app__price-row">' +
      '<span class="' + priceClass + '">' + money(p.price) + '</span>' +
      (disc ? '<span class="' + mrpClass + '">' + money(p.originalPrice) + '</span>' : '') +
      (disc ? '<span class="' + discClass + '">' + discountPct(p) + '% off</span>' : '') +
    '</div>'
  );
}

function renderCardCartControlHTML(p, layout = 'grid') {
  const oos = p.inStock === false;
  const qty = Number(ShopApp.cart[p.id] || 0);
  const btnCls = layout === 'list' ? 'btn-primary' : 'product-card-app__add-btn';
  if (oos) {
    return '<button type="button" class="' + btnCls + '" data-cart-control="' + esc(p.id) + '" data-layout="' + layout + '" disabled>Out of Stock</button>';
  }
  const cartControl = qty > 0
    ? '<div class="cart-btn-stepper' + (layout === 'list' ? ' is-list' : '') + '">' +
        '<button type="button" class="cart-btn-stepper__step" data-card-delta="-1" data-pid="' + esc(p.id) + '" aria-label="Decrease quantity in cart">−</button>' +
        '<span class="cart-btn-stepper__label">' + uiIcon('check', 13) + ' Added · ' + qty + '</span>' +
        '<button type="button" class="cart-btn-stepper__step" data-card-delta="1" data-pid="' + esc(p.id) + '" aria-label="Add one more" title="Add more">+</button>' +
      '</div>'
    : '<button type="button" class="' + btnCls + '" data-add-id="' + esc(p.id) + '">Add to Cart</button>';

  return (
    '<div class="product-card-actions' + (layout === 'list' ? ' is-list' : '') + '" data-cart-control="' + esc(p.id) + '" data-layout="' + layout + '">' +
      cartControl +
      '<button type="button" class="product-card-app__buy-btn' + (layout === 'list' ? ' is-list' : '') + '" data-buy-now-id="' + esc(p.id) + '">Buy Now →</button>' +
    '</div>'
  );
}

function productCardHTML(p) {
  const wished = ShopApp.isInWishlist(p.id);
  const oos = p.inStock === false;
  return (
    '<article class="product-card-app' + (oos ? ' is-oos' : '') + '" data-product-id="' + esc(p.id) + '">' +
      '<div class="product-card-app__img-wrap" data-open-product="' + esc(p.id) + '">' +
        '<img class="product-card-app__img" src="' + esc(safeImgUrl(p.img)) + '" alt="' + esc(p.name) + (p.unit ? ' (' + esc(p.unit) + ')' : '') + '" loading="lazy" decoding="async">' +
        productTagsHTML(p) +
        '<button type="button" class="product-card-app__wishlist' + (wished ? ' active' : '') + '" data-wish-id="' + esc(p.id) + '" aria-label="Toggle wishlist" aria-pressed="' + wished + '">' + uiIcon('heart', 16) + '</button>' +
      '</div>' +
      '<div class="product-card-app__body">' +
        '<h3 class="product-card-app__name" data-open-product="' + esc(p.id) + '">' + esc(p.name) + '</h3>' +
        '<p class="product-card-app__unit">' + esc(p.unit) + ' · ' + esc(p.categoryName) + '</p>' +
        priceRowHTML(p, 'product-card-app__price', 'product-card-app__mrp', 'product-card-app__discount') +
        renderCardCartControlHTML(p, 'grid') +
      '</div>' +
    '</article>'
  );
}

function productListItemHTML(p) {
  const wished = ShopApp.isInWishlist(p.id);
  const oos = p.inStock === false;
  const disc = hasDiscount(p);
  return (
    '<article class="product-list-item' + (oos ? ' is-oos' : '') + '" data-product-id="' + esc(p.id) + '">' +
      '<img class="product-list-item__img" src="' + esc(safeImgUrl(p.img)) + '" alt="' + esc(p.name) + (p.unit ? ' (' + esc(p.unit) + ')' : '') + '" loading="lazy" decoding="async" data-open-product="' + esc(p.id) + '">' +
      '<div class="product-list-item__info">' +
        '<h3 class="product-list-item__name" data-open-product="' + esc(p.id) + '">' + esc(p.name) + '</h3>' +
        '<p class="product-list-item__desc">' + esc((p.desc || '').slice(0, 120)) + ((p.desc || '').length > 120 ? '…' : '') + '</p>' +
        '<div class="product-list-item__tags">' + esc(p.categoryName) + ' · ' + esc(p.unit) +
          (p.tag ? ' · ' + esc(p.tag) : '') +
          (oos ? ' · Out of stock' : '') +
        '</div>' +
      '</div>' +
      '<div class="product-list-item__price-col">' +
        '<span class="product-list-item__price">' + money(p.price) + '</span>' +
        (disc ? '<span class="product-list-item__mrp">' + money(p.originalPrice) + '</span>' : '') +
        (disc ? '<span class="product-list-item__discount">' + discountPct(p) + '% off</span>' : '') +
      '</div>' +
      '<div class="product-list-item__actions">' +
        '<button type="button" class="product-list-item__wish-btn' + (wished ? ' active' : '') + '" data-wish-id="' + esc(p.id) + '" aria-label="Toggle wishlist">' + uiIcon('heart', 16) + '</button>' +
        renderCardCartControlHTML(p, 'list') +
      '</div>' +
    '</article>'
  );
}

/* ============================================================
   6. HEADER SEARCH
   ============================================================ */

function syncSearchInputs(val) {
  const clean = String(val || '');
  const headerInput = document.getElementById('appSearchInput');
  const headerClear = document.getElementById('searchClear');
  const shopInput = document.getElementById('shopSearchInput');
  const shopClear = document.getElementById('shopSearchClear');

  if (headerInput && headerInput.value !== clean) headerInput.value = clean;
  if (headerClear) headerClear.hidden = !clean.trim();
  if (shopInput && shopInput.value !== clean) shopInput.value = clean;
  if (shopClear) shopClear.hidden = !clean.trim();
}

function bindHeaderSearch() {
  const input = document.getElementById('appSearchInput');
  const clearBtn = document.getElementById('searchClear');
  const box = document.getElementById('searchSuggestions');
  if (!input || !box) return;

  const SearchApi = window.GoOrganicSearch;
  let activeIndex = -1;

  function hideSuggestions() {
    activeIndex = -1;
    box.hidden = true;
    box.setAttribute('hidden', '');
    box.classList.remove('open');
    box.innerHTML = '';
  }

  function openBox(html) {
    activeIndex = -1;
    box.innerHTML = html;
    box.hidden = false;
    box.removeAttribute('hidden');
    box.classList.add('open');
  }

  function matchesFor(q) {
    if (SearchApi) return SearchApi.searchProducts(GOORGANIC_PRODUCTS, q);
    const query = q.trim().toLowerCase();
    if (!query) return [];
    return GOORGANIC_PRODUCTS.filter(p =>
      p.name.toLowerCase().includes(query) ||
      p.categoryName.toLowerCase().includes(query) ||
      (p.tag || '').toLowerCase().includes(query) ||
      (p.desc || '').toLowerCase().includes(query)
    );
  }

  function catMatchesFor(q) {
    if (SearchApi) return SearchApi.searchCategories(GOORGANIC_CATEGORIES, q, { limit: 3 });
    const query = q.trim().toLowerCase();
    if (!query) return [];
    return GOORGANIC_CATEGORIES.filter(c => c.name.toLowerCase().includes(query)).slice(0, 3);
  }

  function renderEmptyPrompt() {
    const recent = SearchApi ? SearchApi.readRecentSearches() : [];
    const quickCats = GOORGANIC_CATEGORIES.slice(0, 6);
    if (!recent.length && !quickCats.length) {
      hideSuggestions();
      return;
    }
    let html = '';
    if (recent.length) {
      html +=
        '<div class="search-suggestions__head-row">' +
          '<span class="search-suggestions__section-label">Recent Searches</span>' +
          '<button type="button" class="search-suggestions__clear-recent" id="clearRecentSearchBtn">Clear</button>' +
        '</div>' +
        '<div class="search-suggest-chips">' +
          recent.map(term => (
            '<button type="button" class="search-suggest-chip" data-recent-term="' + esc(term) + '">' + esc(term) + '</button>'
          )).join('') +
        '</div>';
    }
    if (quickCats.length) {
      html +=
        '<div class="search-suggestions__section-label">Popular Collections</div>' +
        '<div class="search-suggest-chips">' +
          quickCats.map(c => (
            '<button type="button" class="search-suggest-chip" data-suggest-cat="' + esc(c.id) + '">' + esc(c.name) + '</button>'
          )).join('') +
        '</div>';
    }
    openBox(html);
  }

  function highlight(text, q) {
    return SearchApi ? SearchApi.highlightMatch(text, q) : esc(text);
  }

  function renderResultsDropdown(q) {
    const clean = q.trim();
    if (!clean) {
      renderEmptyPrompt();
      return;
    }

    const catHits = catMatchesFor(clean);
    const prodHits = matchesFor(clean);
    const topProds = prodHits.slice(0, 6);

    if (!catHits.length && !topProds.length) {
      openBox(
        '<div class="search-suggest-empty">' +
          '<p>No products matching <strong>“' + esc(clean) + '”</strong></p>' +
          '<button type="button" class="search-suggest-footer search-suggestion-item" data-browse-all="1">Browse all organic products →</button>' +
        '</div>'
      );
      return;
    }

    let html = '';
    if (catHits.length) {
      html += '<div class="search-suggestions__section-label">Collections</div>';
      html += catHits.map(c => (
        '<button type="button" class="search-suggestion-item" data-suggest-cat="' + esc(c.id) + '">' +
          '<span class="search-suggestion-item__icon">' + uiIcon('leaf', 16) + '</span>' +
          '<span class="search-suggest-meta">' +
            '<span class="search-suggestion-item__name">' + highlight(c.name, clean) + '</span>' +
            '<span class="search-suggest-sub">Shop collection</span>' +
          '</span>' +
          '<span class="search-suggestion-item__price">Explore →</span>' +
        '</button>'
      )).join('');
    }

    if (topProds.length) {
      html += '<div class="search-suggestions__section-label">Products</div>';
      html += topProds.map(p => {
        const hasMrp = hasDiscount(p);
        const oos = p.inStock === false;
        const inCartQty = Number(ShopApp.cart[p.id] || 0);
        const quickLabel = inCartQty > 0 ? '✓ ' + inCartQty + ' · +1' : '+ Add';
        return (
          '<div class="search-suggestion-item" role="button" tabindex="-1" data-suggest-id="' + esc(p.id) + '">' +
            '<img class="search-suggestion-item__thumb" src="' + esc(safeImgUrl(p.img)) + '" alt="">' +
            '<span class="search-suggest-meta">' +
              '<span class="search-suggestion-item__name">' + highlight(p.name, clean) + '</span>' +
              '<span class="search-suggest-sub">' + esc([p.unit, p.categoryName].filter(Boolean).join(' · ')) + (oos ? ' · Out of stock' : '') + '</span>' +
            '</span>' +
            '<span class="search-suggest-price-wrap">' +
              '<span class="search-suggestion-item__price">' + money(p.price) + '</span>' +
              (hasMrp ? '<span class="search-suggest-mrp">' + money(p.originalPrice) + '</span>' : '') +
            '</span>' +
            (!oos ? '<button type="button" class="search-suggest-quick-add' + (inCartQty > 0 ? ' is-in-cart' : '') + '" data-suggest-add="' + esc(p.id) + '">' + quickLabel + '</button>' : '') +
          '</div>'
        );
      }).join('');
    }

    if (prodHits.length > 0) {
      html +=
        '<button type="button" class="search-suggest-footer search-suggestion-item" data-view-all-search="' + esc(clean) + '">' +
          'View all ' + prodHits.length + ' result' + (prodHits.length === 1 ? '' : 's') + ' for “' + esc(clean) + '” →' +
        '</button>';
    }

    openBox(html);
  }

  function applySearchToShop(q) {
    const clean = q.trim();
    if (!clean) return;
    if (SearchApi) SearchApi.recordRecentSearch(clean);
    ShopApp.filters.search = clean;
    syncSearchInputs(clean);
    hideSuggestions();
    navigate('shop');
  }

  function setFocusedOption(idx) {
    const items = Array.from(box.querySelectorAll('.search-suggestion-item'));
    if (!items.length) return;
    activeIndex = ((idx % items.length) + items.length) % items.length;
    items.forEach((el, i) => el.classList.toggle('focused', i === activeIndex));
    items[activeIndex].scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('focus', () => {
    renderResultsDropdown(input.value);
  });

  input.addEventListener('input', () => {
    const q = input.value;
    if (clearBtn) clearBtn.hidden = !q.trim();
    renderResultsDropdown(q);
  });

  input.addEventListener('keydown', e => {
    const items = Array.from(box.querySelectorAll('.search-suggestion-item'));
    if (e.key === 'ArrowDown' && !box.hidden && items.length) {
      e.preventDefault();
      setFocusedOption(activeIndex + 1);
      return;
    }
    if (e.key === 'ArrowUp' && !box.hidden && items.length) {
      e.preventDefault();
      setFocusedOption(activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
      return;
    }
    if (e.key === 'Escape') {
      hideSuggestions();
      input.blur();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();

    if (activeIndex >= 0 && items[activeIndex]) {
      items[activeIndex].click();
      return;
    }

    const q = input.value.trim();
    const matches = matchesFor(q);
    hideSuggestions();
    if (!q) return;

    const exact = GOORGANIC_PRODUCTS.find(p => p.name.toLowerCase() === q.toLowerCase());
    if (exact) {
      if (SearchApi) SearchApi.recordRecentSearch(exact.name);
      openProductPage(exact.id);
      return;
    }
    if (matches.length === 1) {
      if (SearchApi) SearchApi.recordRecentSearch(q);
      openProductPage(matches[0].id);
      return;
    }
    applySearchToShop(q);
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      syncSearchInputs('');
      if (ShopApp.filters.search) {
        ShopApp.filters.search = '';
        renderShopProducts();
      }
      renderEmptyPrompt();
      input.focus();
    });
  }

  box.addEventListener('click', e => {
    const addBtn = e.target.closest('[data-suggest-add]');
    if (addBtn) {
      e.stopPropagation();
      const pid = addBtn.getAttribute('data-suggest-add');
      if (pid) ShopApp.addToCart(pid, 1);
      return;
    }

    if (e.target.closest('#clearRecentSearchBtn')) {
      if (SearchApi) SearchApi.clearRecentSearches();
      renderEmptyPrompt();
      return;
    }

    const recentBtn = e.target.closest('[data-recent-term]');
    if (recentBtn) {
      const term = recentBtn.getAttribute('data-recent-term') || '';
      syncSearchInputs(term);
      applySearchToShop(term);
      return;
    }

    const catBtn = e.target.closest('[data-suggest-cat]');
    if (catBtn) {
      const catId = catBtn.getAttribute('data-suggest-cat');
      hideSuggestions();
      if (catId) selectCategory(catId);
      return;
    }

    const viewAllBtn = e.target.closest('[data-view-all-search]');
    if (viewAllBtn) {
      applySearchToShop(viewAllBtn.getAttribute('data-view-all-search') || '');
      return;
    }

    if (e.target.closest('[data-browse-all]')) {
      syncSearchInputs('');
      clearAllFilters();
      hideSuggestions();
      navigate('shop');
      return;
    }

    const prodRow = e.target.closest('[data-suggest-id]');
    if (prodRow) {
      const pid = prodRow.getAttribute('data-suggest-id');
      if (SearchApi && input.value.trim()) SearchApi.recordRecentSearch(input.value.trim());
      hideSuggestions();
      openProductPage(pid);
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    e.preventDefault();
    input.focus();
    input.select();
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#appSearchWrap') && !e.target.closest('#appSearchInput')) {
      hideSuggestions();
    }
  });
}

/* ============================================================
   7. CATEGORIES DROPDOWN (floating nav)
   ============================================================ */

function formatOrderDateIN(raw) {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getOrderedCategories() {
  const tops = GOORGANIC_CATEGORIES.filter(c => !c.parentId);
  const childrenByParent = new Map();
  const knownTopIds = new Set(tops.map(c => c.id));
  const orphans = [];

  for (const c of GOORGANIC_CATEGORIES) {
    if (!c.parentId) continue;
    if (knownTopIds.has(c.parentId)) {
      if (!childrenByParent.has(c.parentId)) childrenByParent.set(c.parentId, []);
      childrenByParent.get(c.parentId).push(c);
    } else {
      orphans.push(c);
    }
  }

  const ordered = [];
  for (const top of tops) {
    ordered.push(top);
    const kids = childrenByParent.get(top.id) || [];
    for (const kid of kids) ordered.push(kid);
  }
  for (const orphan of orphans) ordered.push(orphan);
  return ordered;
}

function getCategoryCountMap() {
  const direct = {};
  for (let i = 0; i < GOORGANIC_PRODUCTS.length; i++) {
    const cid = GOORGANIC_PRODUCTS[i].categoryId;
    direct[cid] = (direct[cid] || 0) + 1;
  }
  const counts = { ...direct };
  for (const c of GOORGANIC_CATEGORIES) {
    if (c.parentId) {
      counts[c.parentId] = (counts[c.parentId] || 0) + (direct[c.id] || 0);
    }
  }
  return counts;
}

function populateCatDropdown(filterTerm = '') {
  const grid = document.getElementById('catDropdownGrid');
  const countEl = document.getElementById('catDropdownCount');
  if (!grid) return;
  grid.classList.add('cat-dropdown__grid');
  const clean = String(filterTerm || '').trim();
  const ordered = getOrderedCategories();
  const catNameById = new Map(GOORGANIC_CATEGORIES.map(c => [c.id, c.name]));
  const childMap = new Map();
  ordered.forEach(c => {
    if (c.parentId) {
      const arr = childMap.get(c.parentId) || [];
      arr.push(c);
      childMap.set(c.parentId, arr);
    }
  });
  const activeSubParentId = ShopApp.activeView === 'category' && UI.currentCategoryId
    ? ((GOORGANIC_CATEGORIES.find(x => x.id === UI.currentCategoryId) || {}).parentId || null)
    : null;

  let list;
  if (!clean) {
    list = ordered.filter(c => {
      if (!c.parentId) return true;
      return UI.expandedDropdownCategoryParents.has(c.parentId) || activeSubParentId === c.parentId;
    });
  } else if (window.GoOrganicSearch) {
    const matched = window.GoOrganicSearch.searchCategories(ordered, clean);
    const matchedIds = new Set(matched.map(c => c.id));
    list = ordered.filter(c => matchedIds.has(c.id) || (c.parentId && matchedIds.has(c.parentId)));
  } else {
    const ql = clean.toLowerCase();
    list = ordered.filter(c => {
      const parentName = c.parentId ? (catNameById.get(c.parentId) || '') : '';
      return c.name.toLowerCase().includes(ql) || parentName.toLowerCase().includes(ql);
    });
  }
  const counts = getCategoryCountMap();
  if (countEl) {
    countEl.textContent = list.length + ' of ' + GOORGANIC_CATEGORIES.length + ' collections';
  }
  if (!list.length) {
    grid.innerHTML = '<p class="empty-note" style="grid-column:1/-1;padding:16px;text-align:center;">' +
      (GOORGANIC_CATEGORIES.length ? 'No collections matching “' + esc(clean) + '”.' : 'No categories available yet.') +
      '</p>';
    return;
  }
  const allProductsCard = !clean || 'all products'.includes(clean.toLowerCase())
    ? '<button type="button" class="cat-dir-item cat-dir-item--all" data-all-products-cat="1">' +
        '<span class="cat-dir-icon">' + uiIcon('leaf', 16) + '</span>' +
        '<span class="cat-dir-name">All Products</span>' +
        '<span class="cat-dir-count">' + GOORGANIC_PRODUCTS.length + '</span>' +
      '</button>'
    : '';
  grid.innerHTML = allProductsCard + list.map(c => {
    const n = counts[c.id] || 0;
    const isActive = ShopApp.activeView === 'category' && UI.currentCategoryId === c.id;
    const dotColor = c.color || '#36A968';
    const parentName = c.parentId ? (catNameById.get(c.parentId) || '') : '';
    const children = !c.parentId ? (childMap.get(c.id) || []) : [];
    const isOpen = children.length > 0 && (UI.expandedDropdownCategoryParents.has(c.id) || activeSubParentId === c.id);
    return (
      '<button type="button" class="cat-dir-item' + (c.parentId ? ' is-subcat' : '') + (isActive ? ' is-active' : '') + '" data-cat-id="' + esc(c.id) + '">' +
        '<span class="cat-dir-dot" style="background:' + esc(dotColor) + '"></span>' +
        '<span class="cat-dir-name">' + (c.parentId ? '<span class="cat-dir-subprefix">↳</span> ' : '') + esc(c.name) + (parentName ? '<small class="cat-dir-parent"> in ' + esc(parentName) + '</small>' : '') + '</span>' +
        (!clean && children.length ? '<span role="button" tabindex="0" class="cat-dir-sub-toggle" data-toggle-drop-cat="' + esc(c.id) + '" aria-expanded="' + isOpen + '" title="Show or hide subcategories">' + (isOpen ? '▾' : '▸') + ' ' + children.length + '</span>' : '') +
        '<span class="cat-dir-count">' + n + '</span>' +
      '</button>'
    );
  }).join('');

  const sideCatList = document.getElementById('sideNavCategoriesList');
  if (sideCatList && !clean) {
    sideCatList.innerHTML =
      '<button type="button" class="side-nav-cat-link" data-all-products-cat="1">All Products (' + GOORGANIC_PRODUCTS.length + ')</button>' +
      list.map(c => {
        const n = counts[c.id] || 0;
        const children = !c.parentId ? (childMap.get(c.id) || []) : [];
        const isOpen = children.length > 0 && (UI.expandedDropdownCategoryParents.has(c.id) || activeSubParentId === c.id);
        return (
          '<button type="button" class="side-nav-cat-link' + (c.parentId ? ' is-subcat' : '') + '" data-cat-id="' + esc(c.id) + '">' +
            '<span>' + (c.parentId ? '↳ ' : '') + esc(c.name) + '</span>' +
            '<span class="side-nav-cat-meta">' +
              (children.length ? '<span role="button" tabindex="0" class="cat-dir-sub-toggle" data-toggle-drop-cat="' + esc(c.id) + '" aria-expanded="' + isOpen + '">' + (isOpen ? '▾' : '▸') + ' ' + children.length + '</span>' : '') +
              '<span>' + n + '</span>' +
            '</span>' +
          '</button>'
        );
      }).join('');
  }
}

function openSideNav() {
  const drawer = document.getElementById('sideNavDrawer');
  const backdrop = document.getElementById('sideNavBackdrop');
  const btn = document.getElementById('sideNavToggleBtn');
  if (!drawer) return;
  closeCatDropdown();
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  if (backdrop) {
    backdrop.hidden = false;
    backdrop.classList.add('open');
  }
  if (btn) btn.setAttribute('aria-expanded', 'true');
  document.body.style.overflow = 'hidden';
}

function closeSideNav() {
  const drawer = document.getElementById('sideNavDrawer');
  const backdrop = document.getElementById('sideNavBackdrop');
  const btn = document.getElementById('sideNavToggleBtn');
  if (drawer) {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  }
  if (backdrop) {
    backdrop.classList.remove('open');
    backdrop.hidden = true;
  }
  if (btn) btn.setAttribute('aria-expanded', 'false');
  unlockScrollIfNoModal();
}

function initResponsiveSideNav() {
  const nav = document.getElementById('floatingNav');
  const inner = nav ? nav.querySelector('.floating-nav-inner') : null;
  if (!nav || !inner) return;

  let cachedIntrinsicWidth = 0;

  const measureAndSync = () => {
    const wasCollapsed = document.body.classList.contains('nav-collapsed-mode');
    if (wasCollapsed) {
      nav.style.visibility = 'hidden';
      nav.style.display = 'block';
    }

    const left = inner.querySelector('.fnav-left');
    const right = inner.querySelector('.fnav-right');
    const childrenWidth = (left ? left.scrollWidth : 0) + (right ? right.scrollWidth : 0) + 32;
    if (childrenWidth > 120) cachedIntrinsicWidth = childrenWidth;
    const availableWidth = nav.clientWidth || window.innerWidth;

    if (wasCollapsed) {
      nav.style.display = '';
      nav.style.visibility = '';
    }

    const requiredWidth = cachedIntrinsicWidth || inner.scrollWidth;
    const shouldCollapse = requiredWidth > availableWidth - 8 || window.innerWidth <= 768;
    document.body.classList.toggle('nav-collapsed-mode', shouldCollapse);
    if (!shouldCollapse) {
      const drawer = document.getElementById('sideNavDrawer');
      if (drawer && drawer.classList.contains('open')) closeSideNav();
    }
  };

  const toggleBtn = document.getElementById('sideNavToggleBtn');
  const closeBtn = document.getElementById('sideNavCloseBtn');
  const backdrop = document.getElementById('sideNavBackdrop');
  const catsToggle = document.getElementById('sideNavCatsToggle');
  const catsList = document.getElementById('sideNavCategoriesList');

  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = '1';
    toggleBtn.addEventListener('click', () => {
      const drawer = document.getElementById('sideNavDrawer');
      if (drawer && drawer.classList.contains('open')) closeSideNav();
      else openSideNav();
    });
  }
  if (closeBtn && !closeBtn.dataset.bound) {
    closeBtn.dataset.bound = '1';
    closeBtn.addEventListener('click', closeSideNav);
  }
  if (backdrop && !backdrop.dataset.bound) {
    backdrop.dataset.bound = '1';
    backdrop.addEventListener('click', closeSideNav);
  }
  if (catsToggle && catsList && !catsToggle.dataset.bound) {
    catsToggle.dataset.bound = '1';
    catsToggle.addEventListener('click', () => {
      const nextHidden = !catsList.hidden;
      catsList.hidden = nextHidden;
      catsToggle.setAttribute('aria-expanded', String(!nextHidden));
    });
  }

  measureAndSync();
  window.addEventListener('resize', measureAndSync);
  window.addEventListener('orientationchange', () => setTimeout(measureAndSync, 80));
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(measureAndSync);
    ro.observe(document.documentElement);
  }
}

function openCatDropdown() {
  const drop = document.getElementById('catDropdown');
  const btn = document.getElementById('navCategoriesBtn');
  if (!drop) return;
  const searchEl = document.getElementById('catDropSearchInput');
  populateCatDropdown(searchEl ? searchEl.value : '');
  drop.hidden = false;
  drop.removeAttribute('hidden');
  drop.classList.add('open');
  if (btn) btn.setAttribute('aria-expanded', 'true');
  if (searchEl) setTimeout(() => searchEl.focus(), 20);
}

function closeCatDropdown() {
  const drop = document.getElementById('catDropdown');
  const btn = document.getElementById('navCategoriesBtn');
  if (!drop) return;
  drop.hidden = true;
  drop.setAttribute('hidden', '');
  drop.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleCatDropdown() {
  const drop = document.getElementById('catDropdown');
  if (!drop) return;
  if (drop.classList.contains('open') && !drop.hidden) closeCatDropdown();
  else openCatDropdown();
}

function selectCategory(catId) {
  closeCatDropdown();
  const id = resolveCategoryId(catId) || catId;
  if (!id) return;
  UI.currentCategoryId = id;
  UI.categorySearch = '';
  UI.categorySort = 'default';
  UI.categoryInStock = false;
  ShopApp.filters.categories = [id];
  ShopApp.filters.search = '';
  syncFilterControlsFromState();
  navigate('category', { cat: id, pushHistory: true });
}

function getCategoryFilteredProducts(catId) {
  const scopeIds = ShopApp.getCategoryScopeIds(catId);
  let list = GOORGANIC_PRODUCTS.filter(p => scopeIds.has(p.categoryId));
  const q = String(UI.categorySearch || '').trim();
  if (q) {
    if (window.GoOrganicSearch) {
      list = window.GoOrganicSearch.searchProducts(list, q);
    } else {
      const ql = q.toLowerCase();
      list = list.filter(p =>
        (p.name || '').toLowerCase().includes(ql) ||
        (p.unit || '').toLowerCase().includes(ql) ||
        (p.tag || '').toLowerCase().includes(ql) ||
        (p.desc || '').toLowerCase().includes(ql)
      );
    }
  }
  if (UI.categoryInStock) {
    list = list.filter(p => p.inStock !== false);
  }
  switch (UI.categorySort) {
    case 'price-asc':
      list.sort((a, b) => a.price - b.price);
      break;
    case 'price-desc':
      list.sort((a, b) => b.price - a.price);
      break;
    case 'name-asc':
      list.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case 'new':
      list = list.filter(p => p.isNew).concat(list.filter(p => !p.isNew));
      break;
    default:
      if (!q) {
        list.sort((a, b) => {
          const ao = a.sortOrder != null ? a.sortOrder : Number.MAX_SAFE_INTEGER;
          const bo = b.sortOrder != null ? b.sortOrder : Number.MAX_SAFE_INTEGER;
          if (ao !== bo) return ao - bo;
          return ((b.isFeatured ? 2 : 0) + (b.isBestseller ? 1 : 0)) - ((a.isFeatured ? 2 : 0) + (a.isBestseller ? 1 : 0));
        });
      }
  }
  return list;
}

function renderCategoryProductsGrid(catId) {
  const wrap = document.getElementById('catPageProducts');
  const countNote = document.getElementById('catPageResultCount');
  if (!wrap) return;
  const scopeIds = ShopApp.getCategoryScopeIds(catId);
  const totalInCat = GOORGANIC_PRODUCTS.filter(p => scopeIds.has(p.categoryId)).length;
  const results = getCategoryFilteredProducts(catId);
  if (countNote) {
    countNote.textContent = 'Showing ' + results.length + ' of ' + totalInCat + (totalInCat === 1 ? ' item' : ' items');
  }
  if (!results.length) {
    wrap.innerHTML =
      '<div class="empty-state">' +
        '<div class="empty-icon">' + uiIcon('leaf', 26) + '</div>' +
        '<p>' + (totalInCat === 0 ? 'No items listed in this collection yet.' : 'No items match your search or stock filter in this category.') + '</p>' +
        (totalInCat > 0 ? '<button type="button" class="btn-outline btn-sm" id="catPageResetFiltersBtn">Reset Filters</button>' : '') +
      '</div>';
    const resetBtn = document.getElementById('catPageResetFiltersBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        UI.categorySearch = '';
        UI.categoryInStock = false;
        UI.categorySort = 'default';
        renderCategoryPage(catId);
      });
    }
    return;
  }
  const childCats = GOORGANIC_CATEGORIES.filter(c => c.parentId === catId);
  if (childCats.length) {
    const groups = [];
    for (const sub of childCats) {
      const subItems = results.filter(p => p.categoryId === sub.id);
      if (subItems.length) {
        groups.push({ cat: sub, items: subItems });
      }
    }
    const childIdSet = new Set(childCats.map(c => c.id));
    const directItems = results.filter(p => !childIdSet.has(p.categoryId));
    if (directItems.length) {
      const parentCat = GOORGANIC_CATEGORIES.find(c => c.id === catId);
      groups.push({
        cat: {
          id: catId,
          name: parentCat ? 'More from ' + parentCat.name : 'Other Items',
          desc: '',
          img: parentCat ? parentCat.img : ''
        },
        items: directItems,
        isDirect: true
      });
    }
    wrap.innerHTML = groups.map(group => {
      const countTxt = group.items.length + (group.items.length === 1 ? ' item' : ' items');
      const itemsHtml = UI.shopViewMode === 'list'
        ? '<div class="products-list">' + group.items.map(productListItemHTML).join('') + '</div>'
        : '<div class="products-grid">' + group.items.map(productCardHTML).join('') + '</div>';
      return (
        '<section class="cat-subcat-group" id="subcat-sec-' + esc(group.cat.id) + '" aria-label="' + esc(group.cat.name) + '">' +
          '<div class="cat-subcat-group__head">' +
            '<div class="cat-subcat-group__title-wrap">' +
              (group.cat.img ? '<img class="cat-subcat-group__img" src="' + esc(safeImgUrl(group.cat.img)) + '" alt="" loading="lazy">' : '') +
              '<div>' +
                '<div class="cat-subcat-group__title-row">' +
                  '<h3>' + esc(group.cat.name) + '</h3>' +
                  '<span class="cat-subcat-group__count">' + countTxt + '</span>' +
                '</div>' +
                (group.cat.desc ? '<p class="cat-subcat-group__desc">' + esc(group.cat.desc) + '</p>' : '') +
              '</div>' +
            '</div>' +
            (!group.isDirect
              ? '<button type="button" class="text-link cat-subcat-group__link" data-cat-switch="' + esc(group.cat.id) + '">View only ' + esc(group.cat.name) + ' →</button>'
              : '') +
          '</div>' +
          itemsHtml +
        '</section>'
      );
    }).join('');
    wrap.querySelectorAll('[data-cat-switch]').forEach(btn => {
      btn.addEventListener('click', () => selectCategory(btn.getAttribute('data-cat-switch')));
    });
    ShopApp._updateWishlistUI();
    return;
  }

  wrap.innerHTML = UI.shopViewMode === 'list'
    ? '<div class="products-list">' + results.map(productListItemHTML).join('') + '</div>'
    : '<div class="products-grid">' + results.map(productCardHTML).join('') + '</div>';
  ShopApp._updateWishlistUI();
}

function renderCategoryPage(catId) {
  const container = document.getElementById('categoryPageBody');
  if (!container) return;
  const id = resolveCategoryId(catId) || catId;
  const cat = GOORGANIC_CATEGORIES.find(c => c.id === id) || GOORGANIC_CATEGORIES[0];
  if (!cat) {
    container.innerHTML = '<div class="empty-state"><p>Category not found.</p><button type="button" class="btn-primary" id="catFallbackShopBtn">Back to Shop</button></div>';
    document.getElementById('catFallbackShopBtn')?.addEventListener('click', () => navigate('shop'));
    return;
  }

  UI.currentCategoryId = cat.id;
  syncDynamicSeo({
    canonicalPath: '/category/' + encodeURIComponent(cat.id),
    description: cat.desc || ('Shop ' + cat.name + ' online from GoOrganic Store, Anna Nagar, Chennai.'),
    schema: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: cat.name + ' — GoOrganic Store',
      description: cat.desc || ('Buy ' + cat.name + ' online in Chennai.'),
      url: window.location.origin + '/category/' + encodeURIComponent(cat.id)
    }
  });
  const scopeIds = ShopApp.getCategoryScopeIds(cat.id);
  const allCatProducts = GOORGANIC_PRODUCTS.filter(p => scopeIds.has(p.categoryId));
  const inStockCount = allCatProducts.filter(p => p.inStock !== false).length;
  const parentCat = cat.parentId ? GOORGANIC_CATEGORIES.find(c => c.id === cat.parentId) || null : null;
  const childCats = GOORGANIC_CATEGORIES.filter(c => c.parentId === cat.id);
  const siblingCats = parentCat ? GOORGANIC_CATEGORIES.filter(c => c.parentId === parentCat.id) : [];
  const subSectionCats = childCats.length ? childCats : siblingCats;
  const counts = getCategoryCountMap();

  const subcardsHtml = subSectionCats.length
    ? '<section class="category-subcats-block" aria-label="Subcategories">' +
        '<div class="category-subcats-head">' +
          '<h2>' + (parentCat ? 'More inside ' + esc(parentCat.name) : 'Subcategories inside ' + esc(cat.name)) + '</h2>' +
          (parentCat ? '<button type="button" class="text-link" data-cat-switch="' + esc(parentCat.id) + '">All ' + esc(parentCat.name) + ' ↗</button>' : '') +
        '</div>' +
        '<div class="category-subcats-grid">' +
          subSectionCats.map(sub => {
            const subCount = counts[sub.id] || 0;
            const isCurr = sub.id === cat.id;
            return (
              '<button type="button" class="category-subcat-card' + (isCurr ? ' active' : '') + '" data-cat-switch="' + esc(sub.id) + '">' +
                '<img src="' + esc(safeImgUrl(sub.img || cat.img)) + '" alt="' + esc(sub.name) + '">' +
                '<div>' +
                  '<strong>' + esc(sub.name) + '</strong>' +
                  '<span>' + subCount + (subCount === 1 ? ' item' : ' items') + '</span>' +
                '</div>' +
              '</button>'
            );
          }).join('') +
        '</div>' +
      '</section>'
    : '';

  container.innerHTML =
    '<div class="product-page-bar">' +
      '<button type="button" class="product-page-back" id="catPageBackBtn">← All Collections &amp; Shop</button>' +
      '<nav class="product-page-breadcrumb" aria-label="Breadcrumb">' +
        '<button type="button" class="breadcrumb-link" data-cat-crumb="home">Home</button>' +
        '<span>/</span>' +
        '<button type="button" class="breadcrumb-link" data-cat-crumb="shop">Shop</button>' +
        '<span>/</span>' +
        (parentCat
          ? '<button type="button" class="breadcrumb-link" data-cat-switch="' + esc(parentCat.id) + '">' + esc(parentCat.name) + '</button><span>/</span>'
          : '') +
        '<span>' + esc(cat.name) + '</span>' +
      '</nav>' +
    '</div>' +

    '<section class="category-page-hero">' +
      '<div class="category-page-hero__media">' +
        '<img src="' + esc(safeImgUrl(cat.img)) + '" alt="' + esc(cat.name) + '">' +
      '</div>' +
      '<div class="category-page-hero__copy">' +
        '<p class="eyebrow">' + (parentCat ? esc(parentCat.name.toUpperCase()) + ' &middot; SUBCATEGORY' : 'COLLECTION') + '</p>' +
        '<h1>' + esc(cat.name) + '</h1>' +
        (cat.desc ? '<p class="category-page-hero__desc">' + esc(cat.desc) + '</p>' : '') +
        '<div class="category-page-hero__stats">' +
          '<span><strong>' + allCatProducts.length + '</strong> available ' + (allCatProducts.length === 1 ? 'item' : 'items') + '</span>' +
          '<span>&middot;</span>' +
          '<span><strong>' + inStockCount + '</strong> in stock now</span>' +
        '</div>' +
      '</div>' +
    '</section>' +

    subcardsHtml +

    '<div class="category-page-switcher" aria-label="Switch collection">' +
      '<button type="button" class="category-switch-chip" data-all-products-cat="1">All Products (' + GOORGANIC_PRODUCTS.length + ')</button>' +
      GOORGANIC_CATEGORIES.filter(c => !c.parentId).map(c => (
        '<button type="button" class="category-switch-chip' + (c.id === cat.id || (parentCat && parentCat.id === c.id) ? ' active' : '') + '" data-cat-switch="' + esc(c.id) + '">' +
          esc(c.name) +
        '</button>'
      )).join('') +
    '</div>' +

    '<div class="shop-toolbar category-page-toolbar">' +
      '<div class="toolbar-left">' +
        '<span class="result-count" id="catPageResultCount">Showing ' + allCatProducts.length + ' items</span>' +
      '</div>' +
      '<div class="toolbar-right">' +
        '<div class="shop-search-wrap">' +
          '<input type="search" id="catPageSearchInput" placeholder="Search in ' + esc(cat.name) + '…" value="' + esc(UI.categorySearch) + '" autocomplete="off">' +
          '<button type="button" class="shop-search-clear" id="catPageSearchClear"' + (UI.categorySearch ? '' : ' hidden') + ' aria-label="Clear search">×</button>' +
        '</div>' +
        '<label class="cat-instock-toggle">' +
          '<input type="checkbox" id="catPageInStock"' + (UI.categoryInStock ? ' checked' : '') + '> In Stock Only' +
        '</label>' +
        '<select id="catPageSortSelect" class="sort-select" aria-label="Sort products">' +
          '<option value="default"' + (UI.categorySort === 'default' ? ' selected' : '') + '>Sort: Featured</option>' +
          '<option value="price-asc"' + (UI.categorySort === 'price-asc' ? ' selected' : '') + '>Price: Low to High</option>' +
          '<option value="price-desc"' + (UI.categorySort === 'price-desc' ? ' selected' : '') + '>Price: High to Low</option>' +
          '<option value="new"' + (UI.categorySort === 'new' ? ' selected' : '') + '>New Arrivals</option>' +
          '<option value="name-asc"' + (UI.categorySort === 'name-asc' ? ' selected' : '') + '>Name: A–Z</option>' +
        '</select>' +
        '<div class="view-toggle" role="group" aria-label="View mode">' +
          '<button type="button" class="view-btn' + (UI.shopViewMode === 'grid' ? ' active' : '') + '" id="catViewGrid" aria-label="Grid view">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>' +
          '</button>' +
          '<button type="button" class="view-btn' + (UI.shopViewMode === 'list' ? ' active' : '') + '" id="catViewList" aria-label="List view">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="products-container" id="catPageProducts"></div>';

  renderCategoryProductsGrid(cat.id);

  document.getElementById('catPageBackBtn')?.addEventListener('click', () => {
    resetShopFiltersSoft();
    navigate('shop');
  });
  container.querySelectorAll('[data-cat-crumb]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-cat-crumb');
      if (target === 'shop') resetShopFiltersSoft();
      navigate(target);
    });
  });
  container.querySelectorAll('[data-cat-switch]').forEach(btn => {
    btn.addEventListener('click', () => selectCategory(btn.getAttribute('data-cat-switch')));
  });

  const searchIn = document.getElementById('catPageSearchInput');
  const searchClear = document.getElementById('catPageSearchClear');
  if (searchIn) {
    searchIn.addEventListener('input', () => {
      UI.categorySearch = searchIn.value;
      if (searchClear) searchClear.hidden = !searchIn.value.trim();
      renderCategoryProductsGrid(cat.id);
    });
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      UI.categorySearch = '';
      if (searchIn) {
        searchIn.value = '';
        searchIn.focus();
      }
      searchClear.hidden = true;
      renderCategoryProductsGrid(cat.id);
    });
  }
  document.getElementById('catPageInStock')?.addEventListener('change', e => {
    UI.categoryInStock = Boolean(e.target.checked);
    renderCategoryProductsGrid(cat.id);
  });
  document.getElementById('catPageSortSelect')?.addEventListener('change', e => {
    UI.categorySort = e.target.value || 'default';
    renderCategoryProductsGrid(cat.id);
  });
  const gridBtn = document.getElementById('catViewGrid');
  const listBtn = document.getElementById('catViewList');
  if (gridBtn) {
    gridBtn.addEventListener('click', () => {
      setShopViewMode('grid');
      gridBtn.classList.add('active');
      if (listBtn) listBtn.classList.remove('active');
      renderCategoryProductsGrid(cat.id);
    });
  }
  if (listBtn) {
    listBtn.addEventListener('click', () => {
      setShopViewMode('list');
      listBtn.classList.add('active');
      if (gridBtn) gridBtn.classList.remove('active');
      renderCategoryProductsGrid(cat.id);
    });
  }
}

/* ============================================================
   8. HOME — HERO, CATEGORIES, FEATURED, BESTSELLERS
   ============================================================ */

function goHeroSlide(index) {
  const slides = $$('#heroSlidesWrapper .hero-slide-pane');
  const bgs = $$('#heroBgLayers .hero-bg-slide');
  const dots = $$('#heroDots .hero-dot');
  const counter = document.getElementById('heroSlideCounter');
  if (!slides.length) return;
  const n = slides.length;
  UI.hero.index = ((index % n) + n) % n;

  slides.forEach((s, i) => s.classList.toggle('active', i === UI.hero.index));
  bgs.forEach((s, i) => s.classList.toggle('active', i === UI.hero.index));
  dots.forEach((d, i) => d.classList.toggle('active', i === UI.hero.index));
  if (counter) {
    const cur = String(UI.hero.index + 1).padStart(2, '0');
    const total = String(n).padStart(2, '0');
    counter.textContent = cur + ' / ' + total;
  }
}

function stopHeroAuto() {
  if (UI.hero.timer) {
    clearInterval(UI.hero.timer);
    UI.hero.timer = null;
  }
}

function startHeroAuto() {
  stopHeroAuto();
  UI.hero.timer = setInterval(() => goHeroSlide(UI.hero.index + 1), 3000);
}

function bindHeroCarousel() {
  const hero = document.getElementById('homeHero');
  if (!hero || hero.dataset.bound === '1') return;
  hero.dataset.bound = '1';

  const prev = document.getElementById('heroPrevBtn');
  const next = document.getElementById('heroNextBtn');
  const dots = document.getElementById('heroDots');

  function interact(deltaOrIndex, absolute) {
    UI.hero.paused = true;
    stopHeroAuto();
    if (absolute) goHeroSlide(deltaOrIndex);
    else goHeroSlide(UI.hero.index + deltaOrIndex);
    setTimeout(() => {
      UI.hero.paused = false;
      startHeroAuto();
    }, 4000);
  }

  if (prev) prev.addEventListener('click', () => interact(-1, false));
  if (next) next.addEventListener('click', () => interact(1, false));
  if (dots) {
    dots.addEventListener('click', e => {
      const dot = e.target.closest('.hero-dot');
      if (!dot) return;
      const idx = Number(dot.getAttribute('data-index'));
      if (!Number.isNaN(idx)) interact(idx, true);
    });
  }

  // Swipe
  hero.addEventListener('touchstart', e => {
    UI.hero.touchX = e.changedTouches[0].screenX;
  }, { passive: true });
  hero.addEventListener('touchend', e => {
    if (UI.hero.touchX == null) return;
    const dx = e.changedTouches[0].screenX - UI.hero.touchX;
    UI.hero.touchX = null;
    if (Math.abs(dx) < 40) return;
    interact(dx < 0 ? 1 : -1, false);
  }, { passive: true });

  goHeroSlide(0);
  startHeroAuto();

  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
    if (prefersReducedMotion()) stopHeroAuto();
    else startHeroAuto();
  });
}

function scrollTrack(el, dir) {
  if (!el) return;
  const amount = Math.max(220, Math.floor(el.clientWidth * 0.7));
  el.scrollBy({ left: dir * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

function renderHomeCategories() {
  const track = document.getElementById('homeCategoryTrack');
  const prev = document.getElementById('homeCatPrev');
  const next = document.getElementById('homeCatNext');
  if (!track) return;
  if (!GOORGANIC_CATEGORIES.length) {
    track.innerHTML = '<p class="empty-note">No categories added yet.</p>';
    if (prev) prev.hidden = true;
    if (next) next.hidden = true;
    return;
  }
  if (prev) prev.hidden = false;
  if (next) next.hidden = false;
  const counts = getCategoryCountMap();
  const activeCats = ShopApp.filters.categories || [];
  const allProductsHomeCard =
    '<button type="button" class="home-cat-card home-cat-card--all" data-all-products-cat="1" title="Browse all organic products">' +
      '<span class="home-cat-card__img-wrap home-cat-card__img-wrap--all">' +
        uiIcon('leaf', 28) +
      '</span>' +
      '<span class="home-cat-card__name">All Products</span>' +
      '<span class="home-cat-card__count">' + GOORGANIC_PRODUCTS.length + ' products</span>' +
    '</button>';
  const topCategories = GOORGANIC_CATEGORIES.filter(c => !c.parentId);
  const homeCats = topCategories.length ? topCategories : GOORGANIC_CATEGORIES;
  const subCountByParent = {};
  for (const c of GOORGANIC_CATEGORIES) {
    if (c.parentId) subCountByParent[c.parentId] = (subCountByParent[c.parentId] || 0) + 1;
  }
  track.innerHTML = allProductsHomeCard + homeCats.map(c => {
    const n = counts[c.id] || 0;
    const subCount = subCountByParent[c.id] || 0;
    const isActive = activeCats.includes(c.id);
    const countLabel = subCount > 0
      ? subCount + (subCount === 1 ? ' subcategory' : ' subcategories') + ' · ' + n + (n === 1 ? ' product' : ' products')
      : n + (n === 1 ? ' product' : ' products');
    return (
      '<button type="button" class="home-cat-card' + (isActive ? ' is-active' : '') + '" data-cat-id="' + esc(c.id) + '" title="' + esc(c.desc) + '">' +
        '<span class="home-cat-card__img-wrap">' +
          '<img src="' + esc(safeImgUrl(c.img)) + '" alt="' + esc(c.name) + '" loading="lazy">' +
        '</span>' +
        '<span class="home-cat-card__name">' + esc(c.name) + '</span>' +
        '<span class="home-cat-card__count">' + countLabel + '</span>' +
      '</button>'
    );
  }).join('');
}

function renderHomeFeatured() {
  const grid = document.getElementById('homeFeaturedGrid');
  if (!grid) return;
  const featured = GOORGANIC_PRODUCTS.filter(p => p.isFeatured);
  grid.innerHTML = featured.map(productCardHTML).join('') ||
    '<p class="empty-note">No featured products yet.</p>';
}

function renderHomeBestsellers() {
  const track = document.getElementById('bestsellerTrack');
  const prev = document.getElementById('bestsellerPrev');
  const next = document.getElementById('bestsellerNext');
  if (!track) return;
  track.classList.add('bestsellers-track');
  const list = GOORGANIC_PRODUCTS.filter(p => p.isBestseller);
  if (prev) prev.hidden = !list.length;
  if (next) next.hidden = !list.length;
  track.innerHTML = list.map(productCardHTML).join('') ||
    '<p class="empty-note">No bestsellers yet.</p>';
}

function renderHome() {
  renderHomeCategories();
  renderHomeFeatured();
  renderHomeBestsellers();
  bindHeroCarousel();
  ShopApp._updateWishlistUI();
}

/* ============================================================
   9. SHOP — FILTERS, SORT, GRID/LIST
   ============================================================ */

function syncFilterControlsFromState() {
  const f = ShopApp.filters;
  const bounds = productPriceBounds();

  $$('#filterCategoryList input[type="checkbox"][data-cat-id]').forEach(cb => {
    cb.checked = f.categories.includes(cb.getAttribute('data-cat-id'));
  });
  $$('#filterDrawerBody input[type="checkbox"][data-cat-id]').forEach(cb => {
    cb.checked = f.categories.includes(cb.getAttribute('data-cat-id'));
  });
  $$('#homeCategoryTrack .home-cat-card').forEach(card => {
    card.classList.toggle('is-active', f.categories.includes(card.getAttribute('data-cat-id')));
  });
  const clearCatBtn = document.getElementById('clearCatFiltersBtn');
  if (clearCatBtn) clearCatBtn.hidden = !f.categories.length;

  const minS = document.getElementById('priceMinSlider');
  const maxS = document.getElementById('priceMaxSlider');
  if (!UI.priceTouched) {
    f.priceMin = bounds.min;
    f.priceMax = bounds.max;
  } else {
    f.priceMin = Math.max(bounds.min, Math.min(bounds.max, Number(f.priceMin) || bounds.min));
    f.priceMax = Math.max(f.priceMin, Math.min(bounds.max, Number(f.priceMax) || bounds.max));
  }
  if (minS) {
    minS.min = bounds.min;
    minS.max = bounds.max;
    minS.value = f.priceMin;
  }
  if (maxS) {
    maxS.min = bounds.min;
    maxS.max = bounds.max;
    maxS.value = f.priceMax;
  }
  const minD = document.getElementById('priceMinDisplay');
  const maxD = document.getElementById('priceMaxDisplay');
  if (minD) minD.textContent = money(f.priceMin);
  if (maxD) maxD.textContent = money(f.priceMax);

  $$('.price-preset-btn[data-price-preset]').forEach(btn => {
    const raw = btn.getAttribute('data-price-preset') || '';
    const [a, b] = raw.split('-');
    const pMin = Math.max(bounds.min, Number(a) || 0);
    const pMax = b === 'max' ? bounds.max : Math.min(bounds.max, Number(b) || bounds.max);
    const isActive = UI.priceTouched && f.priceMin === pMin && f.priceMax === pMax;
    btn.classList.toggle('is-active', isActive);
  });

  $$('#shopSidebar input[data-brand-filter]').forEach(cb => {
    cb.checked = (f.brands || []).includes(cb.getAttribute('data-brand-filter'));
  });
  $$('#shopSidebar input[data-unit-filter]').forEach(cb => {
    cb.checked = (f.unitTypes || []).includes(cb.getAttribute('data-unit-filter'));
  });

  const map = {
    filterInStock: 'inStock',
    filterDiscounted: 'discounted',
    filterNew: 'isNew',
    filterTraditional: 'traditional',
    filterFeatured: 'featured',
    filterBestseller: 'bestseller'
  };
  Object.keys(map).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = !!f[map[id]];
  });

  syncSearchInputs(f.search || '');

  const sort = document.getElementById('sortSelect');
  if (sort) sort.value = f.sort || 'default';

  syncDrawerFilterMirrors();
}

function buildCategoryFilters(filterTerm = '') {
  const list = document.getElementById('filterCategoryList');
  if (!list) return;
  if (!GOORGANIC_CATEGORIES.length) {
    list.innerHTML = '<p class="empty-note" style="padding:8px 0;">No categories yet.</p>';
    return;
  }
  const clean = String(filterTerm || '').trim().toLowerCase();
  const counts = getCategoryCountMap();
  const active = ShopApp.filters.categories || [];
  const ordered = getOrderedCategories();
  const childMap = new Map();
  ordered.forEach(c => {
    if (c.parentId) {
      const arr = childMap.get(c.parentId) || [];
      arr.push(c);
      childMap.set(c.parentId, arr);
    }
  });

  const filtered = ordered.filter(c => {
    if (clean) return c.name.toLowerCase().includes(clean);
    if (!c.parentId) return true;
    const parentOpen = UI.expandedShopCategoryParents.has(c.parentId) || active.includes(c.id);
    return parentOpen;
  });
  if (!filtered.length) {
    list.innerHTML = '<p class="empty-note" style="padding:8px 0;">No matching categories.</p>';
    return;
  }
  list.innerHTML = filtered.map(c => {
    const count = counts[c.id] || 0;
    const checked = active.includes(c.id);
    const children = !c.parentId ? (childMap.get(c.id) || []) : [];
    const isOpen = children.length > 0 && (UI.expandedShopCategoryParents.has(c.id) || children.some(sub => active.includes(sub.id)));
    return (
      '<label class="filter-checkbox' + (c.parentId ? ' is-subcat' : '') + '">' +
        '<input type="checkbox" data-cat-id="' + esc(c.id) + '"' + (checked ? ' checked' : '') + '> ' +
        '<span>' + (c.parentId ? '↳ ' : '') + esc(c.name) + '</span>' +
        (!clean && children.length ? '<button type="button" class="filter-subcat-toggle" data-toggle-shop-cat="' + esc(c.id) + '" aria-expanded="' + isOpen + '" title="Show or hide subcategories">' + (isOpen ? '▾' : '▸') + ' ' + children.length + '</button>' : '') +
        '<span class="filter-checkbox__count">' + count + '</span>' +
      '</label>'
    );
  }).join('');
}

function initPriceSliders() {
  const bounds = productPriceBounds();
  // Snap to tens for slider UX
  const min = Math.floor(bounds.min / 10) * 10;
  const max = Math.ceil(bounds.max / 10) * 10;
  ShopApp.filters.priceMin = min;
  ShopApp.filters.priceMax = max;

  const minS = document.getElementById('priceMinSlider');
  const maxS = document.getElementById('priceMaxSlider');
  [minS, maxS].forEach(sl => {
    if (!sl) return;
    sl.min = min;
    sl.max = max;
    sl.step = 10;
  });
  if (minS) minS.value = min;
  if (maxS) maxS.value = max;
  const minD = document.getElementById('priceMinDisplay');
  const maxD = document.getElementById('priceMaxDisplay');
  if (minD) minD.textContent = money(min);
  if (maxD) maxD.textContent = money(max);
}

function readFiltersFromDOM() {
  // Multi-select: collect ALL checked category checkboxes
  const cats = $$('#filterCategoryList input[data-cat-id]:checked').map(cb => cb.getAttribute('data-cat-id'));
  ShopApp.filters.categories = cats;

  // Keep URL in sync without forcing a single-category hash
  if (ShopApp.activeView === 'shop') {
    const nextHash = cats.length === 1 ? '#shop?cat=' + encodeURIComponent(cats[0]) : '#shop';
    if (location.hash !== nextHash) {
      history.replaceState(null, '', nextHash);
    }
  }

  const minS = document.getElementById('priceMinSlider');
  const maxS = document.getElementById('priceMaxSlider');
  let pMin = minS ? Number(minS.value) : ShopApp.filters.priceMin;
  let pMax = maxS ? Number(maxS.value) : ShopApp.filters.priceMax;
  if (pMin > pMax) {
    const t = pMin; pMin = pMax; pMax = t;
    if (minS) minS.value = pMin;
    if (maxS) maxS.value = pMax;
  }
  ShopApp.filters.priceMin = pMin;
  ShopApp.filters.priceMax = pMax;

  const minD = document.getElementById('priceMinDisplay');
  const maxD = document.getElementById('priceMaxDisplay');
  if (minD) minD.textContent = money(pMin);
  if (maxD) maxD.textContent = money(pMax);

  ShopApp.filters.brands = $$('#shopSidebar input[data-brand-filter]:checked').map(cb => cb.getAttribute('data-brand-filter'));
  ShopApp.filters.unitTypes = $$('#shopSidebar input[data-unit-filter]:checked').map(cb => cb.getAttribute('data-unit-filter'));
  ShopApp.filters.inStock = !!(document.getElementById('filterInStock') || {}).checked;
  ShopApp.filters.discounted = !!(document.getElementById('filterDiscounted') || {}).checked;
  ShopApp.filters.isNew = !!(document.getElementById('filterNew') || {}).checked;
  ShopApp.filters.traditional = !!(document.getElementById('filterTraditional') || {}).checked;
  ShopApp.filters.featured = !!(document.getElementById('filterFeatured') || {}).checked;
  ShopApp.filters.bestseller = !!(document.getElementById('filterBestseller') || {}).checked;

  const shopSearch = document.getElementById('shopSearchInput');
  if (shopSearch) ShopApp.filters.search = shopSearch.value.trim();

  UI.shopPage = 1;
  const sort = document.getElementById('sortSelect');
  if (sort) ShopApp.filters.sort = sort.value || 'default';
}

function renderActiveFilterChips() {
  const wrap = document.getElementById('activeFilters');
  if (!wrap) return;
  const chips = [];
  const f = ShopApp.filters;
  const bounds = productPriceBounds();
  const minBound = Math.floor(bounds.min / 10) * 10;
  const maxBound = Math.ceil(bounds.max / 10) * 10;

  f.categories.forEach(id => {
    const cat = GOORGANIC_CATEGORIES.find(c => c.id === id);
    chips.push({ key: 'cat:' + id, label: cat ? cat.name : id });
  });
  const brandLabels = {
    prakruthivanam: 'Prakruthivanam',
    'annai-aravindh': 'Annai Aravindh',
    goorganic: 'GoOrganic Store Packed'
  };
  (f.brands || []).forEach(b => {
    chips.push({ key: 'brand:' + b, label: brandLabels[b] || b });
  });
  const unitLabels = {
    g: 'Grams (g)',
    kg: 'Kilograms (kg)',
    liquid: 'Litres / ml',
    pack: 'Packs & Units'
  };
  (f.unitTypes || []).forEach(u => {
    chips.push({ key: 'unit:' + u, label: unitLabels[u] || u });
  });
  if (UI.priceTouched && (f.priceMin > minBound || f.priceMax < maxBound)) {
    chips.push({ key: 'price', label: money(f.priceMin) + ' – ' + money(f.priceMax) });
  }
  if (f.search) chips.push({ key: 'search', label: '“' + f.search + '”' });
  if (f.inStock) chips.push({ key: 'inStock', label: 'In stock' });
  if (f.discounted) chips.push({ key: 'discounted', label: 'On offer' });
  if (f.isNew) chips.push({ key: 'isNew', label: 'New' });
  if (f.traditional) chips.push({ key: 'traditional', label: 'Traditional' });
  if (f.featured) chips.push({ key: 'featured', label: 'Featured' });
  if (f.bestseller) chips.push({ key: 'bestseller', label: 'Bestseller' });

  if (!chips.length) {
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  wrap.removeAttribute('hidden');
  wrap.innerHTML = chips.map(c => (
    '<button type="button" class="active-filter-chip" data-chip="' + esc(c.key) + '">' +
      esc(c.label) +
      '<span class="active-filter-chip__remove" aria-hidden="true">×</span>' +
    '</button>'
  )).join('');
}

function clearChip(key) {
  const f = ShopApp.filters;
  const bounds = productPriceBounds();
  const minBound = Math.floor(bounds.min / 10) * 10;
  const maxBound = Math.ceil(bounds.max / 10) * 10;

  if (key.startsWith('cat:')) {
    const id = key.slice(4);
    f.categories = f.categories.filter(c => c !== id);
  } else if (key.startsWith('brand:')) {
    const b = key.slice(6);
    f.brands = (f.brands || []).filter(x => x !== b);
  } else if (key.startsWith('unit:')) {
    const u = key.slice(5);
    f.unitTypes = (f.unitTypes || []).filter(x => x !== u);
  } else if (key === 'price') {
    UI.priceTouched = false;
    f.priceMin = minBound;
    f.priceMax = maxBound;
  } else if (key === 'search') {
    f.search = '';
  } else if (key === 'inStock') f.inStock = false;
  else if (key === 'discounted') f.discounted = false;
  else if (key === 'isNew') f.isNew = false;
  else if (key === 'traditional') f.traditional = false;
  else if (key === 'featured') f.featured = false;
  else if (key === 'bestseller') f.bestseller = false;

  UI.shopPage = 1;
  syncFilterControlsFromState();
  renderShopProducts();
}

function clearAllFilters() {
  resetShopFiltersSoft();
  renderShopProducts();
}

function setShopViewMode(mode) {
  UI.shopViewMode = mode === 'list' ? 'list' : 'grid';
  sessionStorage.setItem(STORAGE.shopView, UI.shopViewMode);
  const gridBtn = document.getElementById('viewGrid');
  const listBtn = document.getElementById('viewList');
  if (gridBtn) gridBtn.classList.toggle('active', UI.shopViewMode === 'grid');
  if (listBtn) listBtn.classList.toggle('active', UI.shopViewMode === 'list');
  const container = document.getElementById('productsContainer');
  if (container) {
    container.classList.toggle('is-list', UI.shopViewMode === 'list');
    container.classList.toggle('is-grid', UI.shopViewMode === 'grid');
  }
}

function buildPaginationPages(current, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = [1];
  if (current > 3) pages.push('…');
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  if (current < totalPages - 2) pages.push('…');
  pages.push(totalPages);
  return pages;
}

function renderShopProducts() {
  const container = document.getElementById('productsContainer');
  const countEl = document.getElementById('resultCount');
  const pagEl = document.getElementById('shopPagination');
  if (!container) return;

  const results = ShopApp.getFilteredProducts();
  const total = GOORGANIC_PRODUCTS.length;

  renderActiveFilterChips();
  setShopViewMode(UI.shopViewMode);

  if (!results.length) {
    if (countEl) {
      countEl.textContent = 'Showing 0 of ' + total + ' products';
    }
    if (pagEl) {
      pagEl.hidden = true;
      pagEl.innerHTML = '';
    }
    container.innerHTML = total === 0
      ? '<div class="empty-state">' +
          '<div class="empty-icon">' + uiIcon('leaf', 26) + '</div>' +
          '<h3>No products available yet</h3>' +
          '<p>Products added to the store catalogue will appear here.</p>' +
        '</div>'
      : '<div class="empty-state">' +
          '<div class="empty-icon">' + uiIcon('leaf', 26) + '</div>' +
          '<p>' + (ShopApp.filters.search ? 'No products matching “' + esc(ShopApp.filters.search) + '”.' : 'No products match your filters.') + '</p>' +
          '<button type="button" class="btn-primary" id="emptyClearFilters">Clear filters</button>' +
        '</div>';
    const btn = document.getElementById('emptyClearFilters');
    if (btn) btn.addEventListener('click', clearAllFilters);
    return;
  }

  const pageSize = UI.shopPageSize > 0 ? UI.shopPageSize : results.length;
  const totalPages = Math.max(1, Math.ceil(results.length / pageSize));
  UI.shopPage = Math.max(1, Math.min(totalPages, UI.shopPage || 1));
  const startIdx = (UI.shopPage - 1) * pageSize;
  const endIdx = Math.min(results.length, startIdx + pageSize);
  const pageItems = results.slice(startIdx, endIdx);

  if (countEl) {
    countEl.textContent = 'Showing ' + (startIdx + 1) + '–' + endIdx + ' of ' + results.length + (results.length !== total ? ' matching (' + total + ' total)' : ' products');
  }

  container.innerHTML = UI.shopViewMode === 'list'
    ? pageItems.map(productListItemHTML).join('')
    : '<div class="products-grid">' + pageItems.map(productCardHTML).join('') + '</div>';

  if (pagEl) {
    const pages = buildPaginationPages(UI.shopPage, totalPages);
    pagEl.hidden = false;
    pagEl.removeAttribute('hidden');
    pagEl.innerHTML =
      '<div class="shop-page-btns" role="navigation" aria-label="Product pages">' +
        (totalPages > 1
          ? '<button type="button" class="shop-page-btn" data-shop-page="' + (UI.shopPage - 1) + '"' + (UI.shopPage <= 1 ? ' disabled' : '') + '>← Prev</button>' +
            pages.map(p => p === '…'
              ? '<span class="shop-page-ellipsis" aria-hidden="true">…</span>'
              : '<button type="button" class="shop-page-btn' + (p === UI.shopPage ? ' is-active' : '') + '" data-shop-page="' + p + '"' + (p === UI.shopPage ? ' aria-current="page"' : '') + '>' + p + '</button>'
            ).join('') +
            '<button type="button" class="shop-page-btn" data-shop-page="' + (UI.shopPage + 1) + '"' + (UI.shopPage >= totalPages ? ' disabled' : '') + '>Next →</button>'
          : '<span class="shop-page-summary">Page 1 of 1</span>') +
      '</div>' +
      '<label class="shop-page-size">' +
        '<span>Show</span>' +
        '<select id="shopPageSizeSelect" aria-label="Products per page">' +
          '<option value="24"' + (UI.shopPageSize === 24 ? ' selected' : '') + '>24</option>' +
          '<option value="50"' + (UI.shopPageSize === 50 ? ' selected' : '') + '>50</option>' +
          '<option value="100"' + (UI.shopPageSize === 100 ? ' selected' : '') + '>100</option>' +
          '<option value="0"' + (UI.shopPageSize === 0 ? ' selected' : '') + '>All</option>' +
        '</select>' +
        '<span>per page</span>' +
      '</label>';

    pagEl.querySelectorAll('[data-shop-page]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextPage = Number(btn.getAttribute('data-shop-page'));
        if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage > totalPages) return;
        UI.shopPage = nextPage;
        renderShopProducts();
        const shopEl = document.getElementById('view-shop');
        if (shopEl) shopEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    const sizeSel = document.getElementById('shopPageSizeSelect');
    if (sizeSel) {
      sizeSel.addEventListener('change', () => {
        const val = Number(sizeSel.value);
        UI.shopPageSize = [24, 50, 100, 0].includes(val) ? val : 24;
        sessionStorage.setItem('goorganic-shop-page-size', String(UI.shopPageSize));
        UI.shopPage = 1;
        renderShopProducts();
        const shopEl = document.getElementById('view-shop');
        if (shopEl) shopEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  ShopApp._updateWishlistUI();
}

function syncDrawerFilterMirrors() {
  const body = document.getElementById('filterDrawerBody');
  const sidebar = document.getElementById('shopSidebar');
  if (!body || !sidebar) return;

  const cloneSource = sidebar.querySelector('.filter-category-list')
    ? sidebar
    : null;
  if (!cloneSource) return;

  const f = ShopApp.filters;
  const bounds = productPriceBounds();
  const presets = [
    { val: '0-100', label: 'Under ₹100', min: Math.max(bounds.min, 0), max: Math.min(bounds.max, 100) },
    { val: '100-250', label: '₹100 – ₹250', min: Math.max(bounds.min, 100), max: Math.min(bounds.max, 250) },
    { val: '250-500', label: '₹250 – ₹500', min: Math.max(bounds.min, 250), max: Math.min(bounds.max, 500) },
    { val: '500-max', label: '₹500+', min: Math.max(bounds.min, 500), max: bounds.max }
  ];

  body.innerHTML =
    '<div class="drawer-filters-mirror">' +
      '<div class="filter-group">' +
        '<h4>Categories</h4>' +
        '<input type="search" id="drawerCatSearch" class="sidebar-cat-search" placeholder="Filter categories…" autocomplete="off" aria-label="Filter categories">' +
        '<div class="filter-category-list" id="drawerCategoryList">' +
          (GOORGANIC_CATEGORIES.length
            ? getOrderedCategories().map(c => (
                '<label class="filter-checkbox' + (c.parentId ? ' is-subcat' : '') + '">' +
                  '<input type="checkbox" data-cat-id="' + esc(c.id) + '"' +
                    (f.categories.includes(c.id) ? ' checked' : '') + '> ' +
                  '<span>' + (c.parentId ? '↳ ' : '') + esc(c.name) + '</span>' +
                '</label>'
              )).join('')
            : '<p class="empty-note">No categories yet.</p>') +
        '</div>' +
      '</div>' +
      '<div class="filter-group">' +
        '<h4>Quick Price Range</h4>' +
        '<div class="price-presets-row">' +
          presets.map(p => (
            '<button type="button" class="price-preset-btn' + (UI.priceTouched && f.priceMin === p.min && f.priceMax === p.max ? ' is-active' : '') + '" data-drawer-preset="' + p.val + '">' + p.label + '</button>'
          )).join('') +
        '</div>' +
      '</div>' +
      '<div class="filter-group">' +
        '<h4>Brand &amp; Collection</h4>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-brand="prakruthivanam"' + ((f.brands || []).includes('prakruthivanam') ? ' checked' : '') + '> <span>Prakruthivanam</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-brand="annai-aravindh"' + ((f.brands || []).includes('annai-aravindh') ? ' checked' : '') + '> <span>Annai Aravindh</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-brand="goorganic"' + ((f.brands || []).includes('goorganic') ? ' checked' : '') + '> <span>GoOrganic Store Packed</span></label>' +
      '</div>' +
      '<div class="filter-group">' +
        '<h4>Pack Size</h4>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-unit="g"' + ((f.unitTypes || []).includes('g') ? ' checked' : '') + '> <span>Grams (g)</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-unit="kg"' + ((f.unitTypes || []).includes('kg') ? ' checked' : '') + '> <span>Kilograms (kg)</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-unit="liquid"' + ((f.unitTypes || []).includes('liquid') ? ' checked' : '') + '> <span>Litres / ml</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-unit="pack"' + ((f.unitTypes || []).includes('pack') ? ' checked' : '') + '> <span>Packs &amp; Units</span></label>' +
      '</div>' +
      '<div class="filter-group">' +
        '<h4>Availability &amp; tags</h4>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="inStock"' + (f.inStock ? ' checked' : '') + '> <span>In Stock Only</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="discounted"' + (f.discounted ? ' checked' : '') + '> <span>On Offer</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="featured"' + (f.featured ? ' checked' : '') + '> <span>Featured Picks</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="bestseller"' + (f.bestseller ? ' checked' : '') + '> <span>Bestsellers</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="isNew"' + (f.isNew ? ' checked' : '') + '> <span>New Arrivals</span></label>' +
        '<label class="filter-checkbox"><input type="checkbox" data-drawer-flag="traditional"' + (f.traditional ? ' checked' : '') + '> <span>Traditional Picks</span></label>' +
      '</div>' +
      '<div class="drawer-actions">' +
        '<button type="button" class="btn-primary full-width" id="drawerApplyFilters">Apply Filters</button>' +
        '<button type="button" class="btn-outline full-width" id="drawerClearFilters">Clear All</button>' +
      '</div>' +
    '</div>';

  const catSearch = document.getElementById('drawerCatSearch');
  if (catSearch) {
    catSearch.addEventListener('input', () => {
      const q = catSearch.value.trim().toLowerCase();
      $$('#drawerCategoryList .filter-checkbox').forEach(lbl => {
        const txt = lbl.textContent.toLowerCase();
        lbl.style.display = (!q || txt.includes(q)) ? '' : 'none';
      });
    });
  }
}

function openFilterDrawer() {
  syncDrawerFilterMirrors();
  const drawer = document.getElementById('filterDrawer');
  const overlay = document.getElementById('filterDrawerOverlay');
  if (drawer) {
    drawer.classList.remove('sidebar-drawer');
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
  }
  if (overlay) {
    overlay.hidden = false;
    overlay.removeAttribute('hidden');
    overlay.classList.remove('sidebar-drawer-overlay');
    overlay.classList.add('open');
    overlay.style.display = '';
  }
  document.body.style.overflow = 'hidden';
}

function closeFilterDrawer() {
  const drawer = document.getElementById('filterDrawer');
  const overlay = document.getElementById('filterDrawerOverlay');
  if (drawer) {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  }
  if (overlay) {
    overlay.hidden = true;
    overlay.setAttribute('hidden', '');
    overlay.classList.remove('open');
    overlay.style.display = '';
  }
  unlockScrollIfNoModal();
}

function ensureShopFiltersBuilt() {
  if (UI.filtersBuilt) {
    syncFilterControlsFromState();
    return;
  }
  buildCategoryFilters();
  initPriceSliders();
  UI.filtersBuilt = true;
  syncFilterControlsFromState();
}

function renderShop() {
  ensureShopFiltersBuilt();
  syncFilterControlsFromState();
  renderShopProducts();
}

/* ============================================================
   10. PRODUCT DETAIL PAGE (#view-product)
   ============================================================ */

function openImageZoomModal(src, alt) {
  if (!src) return;
  const existing = document.getElementById('imgZoomOverlay');
  if (existing) existing.remove();

  let scale = 1;
  const MIN_SCALE = 1;
  const MAX_SCALE = 3;

  const ov = document.createElement('div');
  ov.id = 'imgZoomOverlay';
  ov.className = 'img-zoom-overlay';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', alt ? ('Zoomed image: ' + alt) : 'Zoomed product image');

  ov.innerHTML =
    '<div class="img-zoom-toolbar">' +
      '<span class="img-zoom-title">' + esc(alt || 'Product Image') + '</span>' +
      '<div class="img-zoom-controls">' +
        '<button type="button" class="img-zoom-btn" data-zoom-act="out" aria-label="Zoom out">−</button>' +
        '<span class="img-zoom-pct" id="imgZoomPct">100%</span>' +
        '<button type="button" class="img-zoom-btn" data-zoom-act="in" aria-label="Zoom in">+</button>' +
        '<button type="button" class="img-zoom-btn img-zoom-reset" data-zoom-act="reset">Reset</button>' +
        '<button type="button" class="img-zoom-close" data-zoom-act="close" aria-label="Close zoom">&times;</button>' +
      '</div>' +
    '</div>' +
    '<div class="img-zoom-stage" id="imgZoomStage">' +
      '<img class="img-zoom-img" id="imgZoomImg" src="' + esc(src) + '" alt="' + esc(alt || 'Product image') + '">' +
    '</div>' +
    '<p class="img-zoom-hint">Click or tap image to zoom · Drag or scroll when zoomed</p>';

  document.body.appendChild(ov);
  document.body.style.overflow = 'hidden';

  const imgEl = ov.querySelector('#imgZoomImg');
  const pctEl = ov.querySelector('#imgZoomPct');
  const stageEl = ov.querySelector('#imgZoomStage');

  function applyScale(next) {
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(next * 100) / 100));
    if (imgEl) {
      imgEl.style.width = scale === 1 ? '' : (scale * 100) + '%';
      imgEl.style.maxWidth = scale === 1 ? '100%' : 'none';
      imgEl.style.maxHeight = scale === 1 ? '100%' : 'none';
      imgEl.classList.toggle('is-zoomed', scale > 1);
    }
    if (pctEl) pctEl.textContent = Math.round(scale * 100) + '%';
  }

  function closeModal() {
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
    ov.remove();
  }

  function onKey(e) {
    if (e.key === 'Escape') closeModal();
    else if (e.key === '+' || e.key === '=') applyScale(scale + 0.5);
    else if (e.key === '-') applyScale(scale - 0.5);
    else if (e.key === '0') applyScale(1);
  }
  document.addEventListener('keydown', onKey);

  ov.addEventListener('click', e => {
    const actBtn = e.target.closest && e.target.closest('[data-zoom-act]');
    if (actBtn) {
      const act = actBtn.getAttribute('data-zoom-act');
      if (act === 'in') applyScale(scale + 0.5);
      else if (act === 'out') applyScale(scale - 0.5);
      else if (act === 'reset') applyScale(1);
      else if (act === 'close') closeModal();
      return;
    }
    if (e.target === imgEl) {
      if (scale < 1.5) applyScale(1.75);
      else if (scale < 2.25) applyScale(2.5);
      else applyScale(1);
      return;
    }
    if (e.target === ov || e.target === stageEl) {
      closeModal();
    }
  });

  if (stageEl) {
    stageEl.addEventListener('wheel', e => {
      e.preventDefault();
      applyScale(scale + (e.deltaY < 0 ? 0.25 : -0.25));
    }, { passive: false });
  }
}

function renderProductPage(productId) {
  const container = document.getElementById('productPageBody');
  if (!container) return;

  const p = findProduct(productId);
  if (!p) {
    container.innerHTML =
      '<div class="product-page-missing">' +
        '<h2>Product not found</h2>' +
        '<p>This item may no longer be available in our catalogue.</p>' +
        '<button type="button" class="btn-primary" id="productBackBtn">← Back to Shop</button>' +
      '</div>';
    const backBtn = document.getElementById('productBackBtn');
    if (backBtn) backBtn.addEventListener('click', () => navigate('shop'));
    return;
  }

  trackBrowse(p.id);
  UI.currentProductId = p.id;
  syncDynamicSeo({
    canonicalPath: '/product/' + encodeURIComponent(p.id),
    description: p.desc || ('Buy ' + p.name + (p.unit ? ' (' + p.unit + ')' : '') + ' from GoOrganic Store, Chennai.'),
    schema: {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.name,
      sku: p.id,
      description: p.desc || p.name,
      image: p.img ? [new URL(p.img, window.location.origin).href] : undefined,
      offers: {
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: String(Number(p.price || 0)),
        availability: p.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock'
      }
    }
  });

  const wished = ShopApp.isInWishlist(p.id);
  const related = GOORGANIC_PRODUCTS
    .filter(x => x.categoryId === p.categoryId && x.id !== p.id)
    .slice(0, 8);
  const oos = p.inStock === false;
  const disc = hasDiscount(p);
  const descriptionText = (p.desc || '').trim()
    || 'Fresh organic produce and traditional pantry staples sourced from GoOrganic Anna Nagar.';

  container.innerHTML =
    '<div class="product-page-bar">' +
      '<button type="button" class="product-page-back" id="productPageBackBtn">' +
        uiIcon('arrow-left', 16) + ' Back to Products' +
      '</button>' +
      '<nav class="product-page-breadcrumb" aria-label="Breadcrumb">' +
        '<button type="button" class="breadcrumb-link" data-crumb-view="shop">Shop</button>' +
        '<span aria-hidden="true">/</span>' +
        '<button type="button" class="breadcrumb-link" data-crumb-cat="' + esc(p.categoryId) + '">' + esc(p.categoryName) + '</button>' +
        '<span aria-hidden="true">/</span>' +
        '<span>' + esc(p.name) + '</span>' +
      '</nav>' +
    '</div>' +

    '<div class="product-page-hero">' +
      '<div class="product-page-media">' +
        '<div class="product-page-img-frame" data-zoom-img role="button" tabindex="0" aria-label="Click to zoom product image">' +
          '<img class="product-page-img" src="' + esc(safeImgUrl(p.img)) + '" alt="' + esc(p.name) + '">' +
          '<span class="product-page-zoom-badge" aria-hidden="true">' + uiIcon('search', 13) + ' Zoom</span>' +
        '</div>' +
      '</div>' +

      '<div class="product-page-info">' +
        '<div class="product-page-tags">' +
          (p.tag ? '<span class="pcard-tag">' + esc(p.tag) + '</span>' : '') +
          (p.isNew ? '<span class="pcard-tag pcard-tag--new">NEW</span>' : '') +
          (p.isTraditional ? '<span class="pcard-tag">TRADITIONAL</span>' : '') +
        '</div>' +
        '<button type="button" class="product-page-cat-link" data-crumb-cat="' + esc(p.categoryId) + '">' + esc(p.categoryName) + '</button>' +
        '<h1 class="product-page-title">' + esc(p.name) + '</h1>' +
        '<p class="product-page-meta">' +
          esc(p.unit || 'Standard pack') +
          ' · <span class="product-page-stock ' + (oos ? 'is-oos' : 'is-in') + '">' +
            (oos ? 'Out of stock' : 'In stock') +
          '</span>' +
        '</p>' +

        '<div class="product-page-price-row">' +
          '<span class="product-page-price">' + money(p.price) + '</span>' +
          (disc ? '<span class="product-page-mrp">' + money(p.originalPrice) + '</span>' : '') +
          (disc ? '<span class="product-page-discount">' + discountPct(p) + '% off</span>' : '') +
        '</div>' +

        '<div class="product-page-desc-box">' +
          '<h2>Product Description</h2>' +
          '<p class="product-page-desc">' + esc(descriptionText) + '</p>' +
        '</div>' +

        '<div class="product-page-actions">' +
          '<div class="qty-selector" data-product-qty>' +
            '<button type="button" class="qty-btn" data-qty-delta="-1" aria-label="Decrease">−</button>' +
            '<span class="qty-value" id="productQtyValue">' + Math.max(1, Number(ShopApp.cart[p.id] || 0)) + '</span>' +
            '<button type="button" class="qty-btn" data-qty-delta="1" aria-label="Increase">+</button>' +
          '</div>' +
          (oos
            ? '<button type="button" class="btn-primary" disabled>Out of Stock</button>'
            : '<button type="button" class="btn-primary' + ((ShopApp.cart[p.id] || 0) > 0 ? ' is-added' : '') + '" id="productPageAddBtn" data-pid="' + esc(p.id) + '">' +
                ((ShopApp.cart[p.id] || 0) > 0
                  ? uiIcon('check', 15) + ' Added to Cart · ' + money(p.price * Number(ShopApp.cart[p.id]))
                  : 'Add to Cart · ' + money(p.price)) +
              '</button>' +
              '<button type="button" class="btn-buy-now" id="productPageBuyNowBtn" data-pid="' + esc(p.id) + '">Buy Now →</button>') +
          '<button type="button" class="btn-outline" id="productPageWishBtn" data-wish-id="' + esc(p.id) + '">' +
            uiIcon('heart', 16) + ' ' + (wished ? 'Wishlisted' : 'Wishlist') +
          '</button>' +
        '</div>' +
        '<div class="product-page-cart-note" id="productPageCartNote"' + ((ShopApp.cart[p.id] || 0) > 0 ? '' : ' hidden') + '>' +
          '<span>' + uiIcon('check', 14) + ' <strong>' + Number(ShopApp.cart[p.id] || 0) + '</strong> in your cart — adjust quantity with − / + above.</span>' +
          '<button type="button" class="text-link" id="productPageViewCartBtn">View Cart →</button>' +
        '</div>' +

        '<ul class="product-page-highlights">' +
          '<li>' + uiIcon('check', 15) + ' Grown without synthetic pesticides</li>' +
          '<li>' + uiIcon('check', 15) + ' Direct farmer sourcing &amp; quality check</li>' +
          '<li>' + uiIcon('check', 15) + ' Packed fresh at GoOrganic Anna Nagar</li>' +
        '</ul>' +
      '</div>' +
    '</div>' +

    (related.length
      ? '<section class="product-page-similar" aria-label="Similar Products">' +
          '<div class="product-similar-header">' +
            '<div>' +
              '<p class="eyebrow">FROM ' + esc(p.categoryName.toUpperCase()) + '</p>' +
              '<h2>Similar Products</h2>' +
            '</div>' +
            '<button type="button" class="btn-outline" data-crumb-cat="' + esc(p.categoryId) + '">View all in ' + esc(p.categoryName) + ' →</button>' +
          '</div>' +
          '<div class="products-grid product-similar-grid">' +
            related.map(productCardHTML).join('') +
          '</div>' +
        '</section>'
      : '');

  const backBtn = document.getElementById('productPageBackBtn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      const targetView = (UI.lastBrowseView && UI.lastBrowseView !== 'product') ? UI.lastBrowseView : 'shop';
      navigate(
        targetView,
        targetView === 'category' && UI.currentCategoryId
          ? { cat: UI.currentCategoryId, pushHistory: true }
          : { pushHistory: true }
      );
    });
  }

  container.querySelectorAll('[data-crumb-view]').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-crumb-view')));
  });

  container.querySelectorAll('[data-crumb-cat]').forEach(btn => {
    btn.addEventListener('click', () => selectCategory(btn.getAttribute('data-crumb-cat')));
  });

  const zoomFrame = container.querySelector('[data-zoom-img]');
  if (zoomFrame) {
    const triggerZoom = () => openImageZoomModal(safeImgUrl(p.img), p.name);
    zoomFrame.addEventListener('click', triggerZoom);
    zoomFrame.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerZoom();
      }
    });
  }

  let pendingQty = 1;
  const qtyEl = document.getElementById('productQtyValue');
  function refreshProductPageAddButton() {
    const addEl = document.getElementById('productPageAddBtn');
    const noteEl = document.getElementById('productPageCartNote');
    const inCartQty = Number(ShopApp.cart[p.id] || 0);
    const shownQty = inCartQty > 0 ? inCartQty : pendingQty;
    if (qtyEl) qtyEl.textContent = String(shownQty);
    if (addEl) {
      addEl.classList.toggle('is-added', inCartQty > 0);
      addEl.innerHTML = inCartQty > 0
        ? uiIcon('check', 15) + ' Added to Cart · ' + money(p.price * inCartQty)
        : 'Add to Cart · ' + money(p.price * pendingQty);
    }
    if (noteEl) {
      noteEl.hidden = inCartQty <= 0;
      const strong = noteEl.querySelector('strong');
      if (strong) strong.textContent = String(inCartQty);
    }
  }

  container.querySelectorAll('[data-qty-delta]').forEach(btn => {
    btn.addEventListener('click', () => {
      const d = Number(btn.getAttribute('data-qty-delta'));
      const inCartQty = Number(ShopApp.cart[p.id] || 0);
      const limit = cartStockLimit(p);

      if (inCartQty > 0) {
        const nextCartQty = inCartQty + d;
        if (nextCartQty <= 0) {
          pendingQty = 1;
          ShopApp.updateQty(p.id, 0);
        } else if (limit > 0 && nextCartQty > limit) {
          showToast('Maximum available quantity reached for this item', 'info');
        } else {
          ShopApp.updateQty(p.id, nextCartQty);
        }
      } else {
        const nextPending = Math.max(1, pendingQty + d);
        if (limit > 0 && nextPending > limit) {
          showToast('Maximum available quantity reached for this item', 'info');
          pendingQty = limit;
        } else {
          pendingQty = nextPending;
        }
      }
      refreshProductPageAddButton();
    });
  });

  const addBtn = document.getElementById('productPageAddBtn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const current = Number(ShopApp.cart[p.id] || 0);
      if (current > 0) {
        navigate('cart');
        return;
      }
      const limit = cartStockLimit(p);
      if (limit > 0 && pendingQty > limit) {
        ShopApp.addToCart(p.id, limit);
      } else {
        ShopApp.addToCart(p.id, pendingQty);
      }
      pendingQty = 1;
      refreshProductPageAddButton();
    });
  }

  const buyNowBtn = document.getElementById('productPageBuyNowBtn');
  if (buyNowBtn) {
    buyNowBtn.addEventListener('click', () => {
      const current = Number(ShopApp.cart[p.id] || 0);
      if (current <= 0) {
        const limit = cartStockLimit(p);
        ShopApp.addToCart(p.id, limit > 0 ? Math.min(pendingQty, limit) : pendingQty);
      }
      navigate('cart');
    });
  }

  const viewCartBtn = document.getElementById('productPageViewCartBtn');
  if (viewCartBtn) {
    viewCartBtn.addEventListener('click', () => navigate('cart'));
  }

  const wishBtn = document.getElementById('productPageWishBtn');
  if (wishBtn) {
    wishBtn.addEventListener('click', () => {
      const now = ShopApp.toggleWishlist(p.id);
      wishBtn.innerHTML = uiIcon('heart', 16) + ' ' + (now ? 'Wishlisted' : 'Wishlist');
      ShopApp._updateWishlistUI();
      if (ShopApp.activeView === 'wishlist') renderWishlist();
    });
  }

  ShopApp._updateWishlistUI();
}

function openProductPage(productId) {
  const p = findProduct(productId);
  if (!p) return;
  UI.currentProductId = p.id;
  navigate('product', { pid: p.id, pushHistory: true });
}

function openProductModal(productId) {
  openProductPage(productId);
}

function closeProductModal() {
  if (ShopApp.activeView === 'product') {
    const targetView = (UI.lastBrowseView && UI.lastBrowseView !== 'product') ? UI.lastBrowseView : 'shop';
    navigate(targetView);
  }
}

/* ============================================================
   11. WISHLIST
   ============================================================ */

function renderWishlist() {
  const grid = document.getElementById('wishlistGrid');
  const empty = document.getElementById('wishlistEmpty');
  const bar = document.getElementById('wishlistActionsBar');
  const count = document.getElementById('wishlistItemCount');
  if (!grid) return;

  const items = ShopApp.wishlist.map(findProduct).filter(Boolean);

  if (!items.length) {
    grid.innerHTML = '';
    if (empty) { empty.hidden = false; empty.removeAttribute('hidden'); }
    if (bar) { bar.hidden = true; bar.setAttribute('hidden', ''); }
    return;
  }

  if (empty) { empty.hidden = true; empty.setAttribute('hidden', ''); }
  if (bar) { bar.hidden = false; bar.removeAttribute('hidden'); }
  if (count) count.textContent = items.length + (items.length === 1 ? ' item saved' : ' items saved');
  grid.innerHTML = items.map(productCardHTML).join('');
  ShopApp._updateWishlistUI();
}

/* ============================================================
   12. CART & CHECKOUT
   ============================================================ */

function cartStockLimit(product) {
  if (!product || product.inStock === false) return 0;
  const qty = Number(product.stockQty);
  if (Number.isFinite(qty) && qty > 0) return Math.min(20, qty);
  return 20;
}

function renderCart() {
  const list = document.getElementById('cartItemsList');
  const empty = document.getElementById('cartEmpty');
  const summary = document.getElementById('cartSummaryCol');
  const layout = document.getElementById('cartLayout');
  const topBar = document.getElementById('cartTopBar');
  const topCount = document.getElementById('cartTopCount');
  if (!list) return;

  const entries = Object.entries(ShopApp.cart)
    .map(([id, qty]) => ({ product: findProduct(id), qty }))
    .filter(x => x.product && x.qty > 0);

  if (!entries.length) {
    list.innerHTML = '';
    if (empty) { empty.hidden = false; empty.removeAttribute('hidden'); }
    if (topBar) { topBar.hidden = true; topBar.setAttribute('hidden', ''); }
    if (summary) summary.style.display = 'none';
    if (layout) layout.classList.add('is-empty');
    updateCartSummary(0, 0, 0);
    return;
  }

  if (empty) { empty.hidden = true; empty.setAttribute('hidden', ''); }
  if (topBar) { topBar.hidden = false; topBar.removeAttribute('hidden'); }
  if (summary) summary.style.display = '';
  if (layout) layout.classList.remove('is-empty');

  const count = ShopApp.getCartCount();
  if (topCount) {
    topCount.textContent =
      entries.length + (entries.length === 1 ? ' product' : ' products') +
      ' · ' + count + (count === 1 ? ' unit' : ' units');
  }

  let totalSavings = 0;
  let hasOos = false;

  list.innerHTML = entries.map(({ product: p, qty }) => {
    const maxQty = cartStockLimit(p);
    const oos = p.inStock === false || maxQty === 0;
    if (oos) hasOos = true;
    const atLimit = !oos && qty >= maxQty;
    const disc = hasDiscount(p);
    if (disc) totalSavings += (p.originalPrice - p.price) * qty;
    const lineTotal = p.price * qty;

    return (
      '<div class="cart-item' + (oos ? ' is-oos' : '') + '" data-cart-id="' + esc(p.id) + '">' +
        '<img class="cart-item__img" src="' + esc(safeImgUrl(p.img)) + '" alt="' + esc(p.name) + '" data-open-product="' + esc(p.id) + '">' +
        '<div class="cart-item__info">' +
          '<h3 class="cart-item__name" data-open-product="' + esc(p.id) + '">' + esc(p.name) + '</h3>' +
          '<p class="cart-item__unit">' +
            esc(p.unit || 'Standard pack') + ' · ' + money(p.price) + ' each' +
            (disc ? ' <span class="cart-item__mrp">' + money(p.originalPrice) + '</span>' : '') +
          '</p>' +
          (oos
            ? '<p class="cart-item__stock-warn">Currently out of stock — remove or move to wishlist before checkout</p>'
            : (qty > maxQty
                ? '<p class="cart-item__stock-warn">Only ' + maxQty + ' unit(s) available in stock</p>'
                : '')) +
          '<div class="cart-item__actions">' +
            '<div class="qty-selector">' +
              '<button type="button" class="qty-btn" data-cart-delta="-1" data-id="' + esc(p.id) + '" aria-label="Decrease quantity">−</button>' +
              '<span class="qty-value">' + qty + '</span>' +
              '<button type="button" class="qty-btn" data-cart-delta="1" data-id="' + esc(p.id) + '" aria-label="Increase quantity"' + (oos || atLimit ? ' disabled' : '') + '>+</button>' +
            '</div>' +
            '<button type="button" class="cart-item__move-wish" data-move-wish="' + esc(p.id) + '">Move to Wishlist</button>' +
            '<button type="button" class="cart-item__remove" data-remove-id="' + esc(p.id) + '">Remove</button>' +
          '</div>' +
        '</div>' +
        '<div class="cart-item__price-col">' +
          '<span class="cart-item__price">' + money(lineTotal) + '</span>' +
          (disc ? '<span class="cart-item__savings">Save ' + money((p.originalPrice - p.price) * qty) + '</span>' : '') +
        '</div>' +
      '</div>'
    );
  }).join('');

  const checkoutBtn = document.getElementById('checkoutBtn');
  if (checkoutBtn) {
    checkoutBtn.disabled = hasOos;
    checkoutBtn.title = hasOos ? 'Remove out-of-stock items to proceed' : '';
  }

  const subtotal = ShopApp.getCartTotal();
  updateCartSummary(count, subtotal, totalSavings);
}

function updateCartSummary(count, subtotal, savings) {
  const delivery = deliveryCharge(subtotal);
  const total = subtotal + delivery;
  const itemEl = document.getElementById('summaryItemCount');
  const subEl = document.getElementById('summarySubtotal');
  const delEl = document.getElementById('summaryDelivery');
  const totEl = document.getElementById('summaryTotal');
  if (itemEl) itemEl.textContent = String(count);
  if (subEl) subEl.textContent = money(subtotal);
  if (delEl) delEl.textContent = delivery === 0 ? 'Free' : money(delivery);
  if (totEl) totEl.textContent = money(total);

  const savRow = document.getElementById('summarySavingsRow');
  const savEl = document.getElementById('summarySavings');
  if (savRow && savEl) {
    if (savings > 0) {
      savRow.hidden = false;
      savRow.removeAttribute('hidden');
      savEl.textContent = '−' + money(savings);
    } else {
      savRow.hidden = true;
      savRow.setAttribute('hidden', '');
    }
  }

  const freeText = document.getElementById('cartFreeDeliveryText');
  const freeFill = document.getElementById('cartFreeDeliveryFill');
  const freeBox = document.getElementById('cartFreeDeliveryBox');
  if (freeText && freeFill) {
    const pct = Math.min(100, Math.round((subtotal / FREE_DELIVERY_MIN) * 100));
    freeFill.style.width = pct + '%';
    if (subtotal >= FREE_DELIVERY_MIN) {
      freeText.innerHTML = uiIcon('check', 14) + ' <strong>Free delivery unlocked!</strong> Saving ₹50 delivery fee';
      if (freeBox) freeBox.classList.add('is-unlocked');
    } else {
      const rem = FREE_DELIVERY_MIN - subtotal;
      freeText.innerHTML = 'Add <strong>' + money(rem) + '</strong> more for <strong>Free Delivery</strong>';
      if (freeBox) freeBox.classList.remove('is-unlocked');
    }
  }

  updateCheckoutSubmitLabel(total);
}

function updateCheckoutSubmitLabel(total) {
  const checkoutTotal = document.getElementById('checkoutTotal');
  if (checkoutTotal) checkoutTotal.textContent = money(total);
  const submitBtn = document.getElementById('checkoutSubmitBtn');
  if (!submitBtn) return;
  const paymentEl = document.querySelector('#checkoutForm input[name="payment"]:checked');
  const method = paymentEl ? paymentEl.value : 'cod';
  submitBtn.innerHTML = (method === 'cod'
    ? 'Place Cash on Delivery Order · <span id="checkoutTotal">' + money(total) + '</span> ↗'
    : 'Pay <span id="checkoutTotal">' + money(total) + '</span> via Razorpay ↗');
}

function openCheckoutModal() {
  const entries = Object.entries(ShopApp.cart)
    .map(([id, qty]) => ({ product: findProduct(id), qty }))
    .filter(x => x.product && x.qty > 0);
  if (!entries.length) {
    showToast('Your cart is empty', 'error');
    return;
  }
  const oosItem = entries.find(x => x.product.inStock === false || x.qty > cartStockLimit(x.product));
  if (oosItem) {
    showToast('Please update stock or remove unavailable items in your cart first', 'error');
    navigate('cart');
    return;
  }

  const user = ShopApp.currentUser || {};
  const name = document.getElementById('coName');
  const phone = document.getElementById('coPhone');
  const email = document.getElementById('coEmail');
  const address = document.getElementById('coAddress');
  const firstAddr = LIVE_ADDRESSES[0] || null;
  if (name) name.value = (firstAddr && firstAddr.recipient_name) || user.name || user.fullName || '';
  if (phone) phone.value = (firstAddr && firstAddr.phone) || user.phone || user.mobile || '';
  if (email) email.value = user.email || '';

  const savedWrap = document.getElementById('coSavedAddresses');
  const saveWrap = document.getElementById('coSaveAddressWrap');
  const saveChk = document.getElementById('coSaveAddress');
  if (savedWrap) {
    const savedList = LIVE_ADDRESSES.slice(0, 2);
    if (savedList.length) {
      savedWrap.hidden = false;
      savedWrap.removeAttribute('hidden');
      savedWrap.innerHTML =
        '<span class="co-saved-label">Saved Addresses (' + savedList.length + '/2):</span>' +
        '<div class="co-saved-chips">' +
          savedList.map((a, idx) => {
            const full = [a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(', ');
            return '<button type="button" class="co-addr-chip' + (idx === 0 ? ' active' : '') + '" data-fill-address-id="' + esc(a.id) + '" data-fill-address="' + esc(full) + '">' +
              esc(a.label || ('Address ' + (idx + 1))) + (a.pincode ? ' · ' + esc(a.pincode) : '') +
            '</button>';
          }).join('') +
          '<button type="button" class="co-addr-chip" data-fill-address-id="__new__" data-fill-address="">+ Use different address</button>' +
        '</div>';
    } else {
      savedWrap.hidden = true;
      savedWrap.setAttribute('hidden', '');
      savedWrap.innerHTML = '';
    }
  }

  if (address) {
    const formattedFirst = firstAddr
      ? [firstAddr.line1, firstAddr.line2, firstAddr.city, firstAddr.pincode].filter(Boolean).join(', ')
      : '';
    address.value = user.address || formattedFirst || '';
  }
  if (saveWrap) {
    const showSave = LIVE_ADDRESSES.length < 2 && !firstAddr;
    saveWrap.hidden = !showSave;
    if (showSave) saveWrap.removeAttribute('hidden');
    else saveWrap.setAttribute('hidden', '');
    if (saveChk) saveChk.checked = true;
  }
  UI.checkoutCoords = null;
  if (address && !document.getElementById('coUseGpsBtn') && address.parentElement) {
    const gpsRow = document.createElement('div');
    gpsRow.className = 'gps-locate-row';
    gpsRow.innerHTML =
      '<span>Delivery Address</span>' +
      '<button type="button" class="gps-locate-btn" id="coUseGpsBtn">' +
        uiIcon('map-pin', 14) + ' Use Current GPS Location' +
      '</button>';
    address.parentElement.insertBefore(gpsRow, address);
    const noteEl = document.createElement('p');
    noteEl.className = 'gps-status-note';
    noteEl.id = 'coLocationStatus';
    noteEl.hidden = true;
    address.insertAdjacentElement('afterend', noteEl);
  }
  const coStatus = document.getElementById('coLocationStatus');
  if (coStatus) {
    coStatus.hidden = true;
    coStatus.setAttribute('hidden', '');
    coStatus.textContent = '';
  }

  const subtotal = ShopApp.getCartTotal();
  const delivery = deliveryCharge(subtotal);
  const total = subtotal + delivery;
  const count = ShopApp.getCartCount();
  const summaryEl = document.getElementById('coOrderSummary');
  if (summaryEl) {
    summaryEl.innerHTML =
      '<div class="co-summary-row"><span>' + count + ' item(s)</span><span>Subtotal ' + money(subtotal) + '</span></div>' +
      '<div class="co-summary-row"><span>Delivery: ' + (delivery === 0 ? 'Free' : money(delivery)) + '</span><strong>Total ' + money(total) + '</strong></div>';
  }

  updateCartSummary(count, subtotal, 0);
  openOverlay(document.getElementById('checkoutModalOverlay'));
}

function closeCheckoutModal() {
  closeOverlay(document.getElementById('checkoutModalOverlay'));
}

function carrotMascotHTML(mood, size) {
  if (window.GoOrganicIcons && typeof window.GoOrganicIcons.carrotMascot === 'function') {
    return window.GoOrganicIcons.carrotMascot(mood, size);
  }
  return '';
}

function renderPaymentOutcome(outcome) {
  UI.lastPaymentOutcome = outcome || null;
  const mascotEl = document.getElementById('paymentOutcomeMascot');
  const badgeEl = document.getElementById('paymentOutcomeBadge');
  const eyebrowEl = document.getElementById('paymentOutcomeEyebrow');
  const titleEl = document.getElementById('paymentOutcomeTitle');
  const subEl = document.getElementById('paymentOutcomeSubtitle');
  const idDisplay = document.getElementById('orderIdDisplay');
  const confirmMeta = document.getElementById('orderConfirmMeta');
  const reasonEl = document.getElementById('paymentOutcomeReason');
  const porterEl = document.getElementById('orderConfirmPorter');
  const actionsEl = document.getElementById('orderConfirmActions');

  const kind = (outcome && outcome.kind) || 'paid';
  const isSuccess = kind === 'paid' || kind === 'cod';
  const orderId = (outcome && outcome.orderId) || '';
  const paymentMethod = String((outcome && outcome.paymentMethod) || '').toUpperCase();
  const paymentStatus = String((outcome && outcome.paymentStatus) || (isSuccess ? 'paid' : 'failed'));
  const total = Number((outcome && outcome.total) || 0);
  const paymentId = (outcome && outcome.paymentId) || '';
  const reason = (outcome && outcome.reason) || '';

  if (mascotEl) mascotEl.innerHTML = carrotMascotHTML(isSuccess ? 'excited' : 'crying', 118);

  if (badgeEl) {
    badgeEl.className = 'payment-outcome-badge ' + (isSuccess ? 'is-paid' : 'is-failed');
    if (kind === 'cod') badgeEl.textContent = 'ORDER CONFIRMED · CASH ON DELIVERY';
    else if (kind === 'paid') badgeEl.textContent = 'PAYMENT RECEIVED · PAID';
    else if (kind === 'cancelled') badgeEl.textContent = 'PAYMENT CANCELLED';
    else badgeEl.textContent = 'PAYMENT UNSUCCESSFUL';
  }

  if (eyebrowEl) {
    eyebrowEl.textContent = isSuccess ? 'ORDER CONFIRMED' : 'PAYMENT NOT COMPLETED';
  }
  if (titleEl) {
    titleEl.innerHTML = isSuccess
      ? 'Yay! <em>Order Confirmed.</em>'
      : 'Oh no — payment <em>was not completed.</em>';
  }
  if (subEl) {
    subEl.textContent = isSuccess
      ? (kind === 'cod'
          ? 'Your Cash on Delivery order is confirmed and being packed.'
          : 'Your payment succeeded and our happy carrot is packing your harvest!')
      : (kind === 'cancelled'
          ? 'You closed payment before completion. Your cart items are still saved and no stock was held.'
          : 'Your payment could not be completed. Your cart items are safe.');
  }

  if (idDisplay) {
    idDisplay.textContent = orderId || 'No order reference';
    idDisplay.hidden = !orderId;
  }

  if (confirmMeta) {
    const fmtPay = (v) => (String(v || '').trim().toLowerCase() === 'cod' ? 'Cash on Delivery' : String(v || '').toUpperCase());
    const parts = [];
    if (total > 0) parts.push('Total: ' + money(total));
    if (paymentMethod) parts.push('Method: ' + fmtPay(paymentMethod));
    parts.push('Status: ' + fmtPay(paymentStatus));
    if (paymentId) parts.push('Ref: ' + paymentId);
    confirmMeta.textContent = parts.join(' · ');
    confirmMeta.className = 'order-confirm-meta ' + (isSuccess ? 'is-paid' : 'is-failed');
  }

  if (reasonEl) {
    if (!isSuccess && reason) {
      reasonEl.hidden = false;
      reasonEl.removeAttribute('hidden');
      reasonEl.textContent = reason;
    } else {
      reasonEl.hidden = true;
      reasonEl.setAttribute('hidden', '');
      reasonEl.textContent = '';
    }
  }

  if (porterEl) {
    porterEl.hidden = !isSuccess;
    if (isSuccess) porterEl.removeAttribute('hidden');
    else porterEl.setAttribute('hidden', '');
  }

  if (actionsEl) {
    if (isSuccess) {
      actionsEl.innerHTML =
        '<button type="button" class="btn-primary" id="goToHistoryBtn">View Order History →</button>' +
        (orderId ? '<button type="button" class="btn-outline" id="checkPaymentStatusBtn">Check Payment Status</button>' : '') +
        '<button type="button" class="btn-outline" id="continueShoppingBtn">Continue Shopping</button>';
    } else {
      actionsEl.innerHTML =
        '<button type="button" class="btn-primary" id="retryPaymentBtn">Try Payment Again</button>' +
        '<button type="button" class="btn-outline" id="retryCodBtn">Pay with Cash on Delivery</button>' +
        (orderId ? '<button type="button" class="btn-outline" id="checkPaymentStatusBtn">Check Payment Status</button>' : '') +
        '<button type="button" class="btn-outline" id="continueShoppingBtn">Back to Cart</button>';
    }
  }

  openOverlay(document.getElementById('orderConfirmOverlay'));
}

function showPaymentLoader(title, sub) {
  const ov = document.getElementById('paymentProcessingOverlay');
  if (!ov) return;
  const t = document.getElementById('paymentProcessingTitle');
  const s = document.getElementById('paymentProcessingSub');
  if (t && title) t.textContent = title;
  if (s && sub) s.textContent = sub;
  openOverlay(ov);
}

function hidePaymentLoader() {
  const ov = document.getElementById('paymentProcessingOverlay');
  if (ov) closeOverlay(ov);
}

function askInPageConfirm({
  title = 'Please Confirm',
  message = 'Are you sure?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false
} = {}) {
  return new Promise(resolve => {
    const ov = document.getElementById('appConfirmOverlay');
    const titleEl = document.getElementById('appConfirmTitle');
    const msgEl = document.getElementById('appConfirmMessage');
    const okBtn = document.getElementById('appConfirmOk');
    const cancelBtn = document.getElementById('appConfirmCancel');
    if (!ov || !okBtn || !cancelBtn) {
      resolve(false);
      return;
    }
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    okBtn.textContent = confirmLabel;
    cancelBtn.textContent = cancelLabel;
    okBtn.style.background = danger ? '#b42318' : '';
    okBtn.style.borderColor = danger ? '#b42318' : '';

    const cleanup = (result) => {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      ov.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      closeOverlay(ov);
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => { if (e.target === ov) cleanup(false); };
    const onKey = (e) => { if (e.key === 'Escape') cleanup(false); };

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    ov.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    openOverlay(ov);
  });
}

function normalizeIndianMobileLocal(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  let ten = '';
  if (/^(?:91)?([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else if (/^0([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else {
    return null;
  }
  if (/^([6-9])\1{9}$/.test(ten)) return null;
  return '+91' + ten;
}

async function placeOrder(formData) {
  const items = Object.entries(ShopApp.cart).map(([productId, qty]) => {
    const p = findProduct(productId);
    return {
      productId,
      qty: Math.max(0, parseInt(qty, 10) || 0),
      price: p ? p.price : 0,
      name: p ? p.name : productId
    };
  }).filter(i => i.qty > 0);

  if (!items.length) {
    showToast('Your cart is empty', 'error');
    return;
  }

  const safeName = String(formData.name || '').trim().slice(0, 80);
  const safeAddress = String(formData.address || '').trim().slice(0, 160);
  const normalizedPhone = normalizeIndianMobileLocal(formData.phone);
  if (!normalizedPhone) {
    showToast('Please enter a valid 10-digit Indian mobile number (starting with 6–9).', 'error');
    const phoneEl = document.getElementById('coPhone');
    if (phoneEl) phoneEl.focus();
    return;
  }
  const safePhone = normalizedPhone;
  const safeEmail = String(formData.email || '').trim().slice(0, 100);
  const pinMatch = safeAddress.match(/\b([1-9][0-9]{5})\b/);
  const paymentMethod = formData.payment === 'cod' ? 'cod' : 'upi';

  const submitBtn = document.querySelector('#checkoutForm button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  showPaymentLoader(
    paymentMethod === 'cod' ? 'Placing your Cash on Delivery order…' : 'Creating your order…',
    'Please wait, do not refresh or press Back.'
  );

  let created = {};
  let gatewayOrderId = '';

  try {
    const backend = await whenBackendReady();
    const deliveryPayload = {
      name: safeName,
      email: safeEmail,
      phone: safePhone,
      line1: safeAddress,
      city: 'Chennai'
    };
    if (pinMatch) deliveryPayload.pincode = pinMatch[1];
    if (UI.checkoutCoords && Number.isFinite(UI.checkoutCoords.lat) && Number.isFinite(UI.checkoutCoords.lng)) {
      deliveryPayload.coordinates = { lat: UI.checkoutCoords.lat, lng: UI.checkoutCoords.lng };
    }

    const res = await backend.createServerOrder({
      items: items.map(i => ({ productId: i.productId, quantity: i.qty })),
      paymentMethod,
      idempotencyKey: (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'idemp_' + Date.now(),
      deliveryAddress: deliveryPayload
    });

    const saveChk = document.getElementById('coSaveAddress');
    const saveWrap = document.getElementById('coSaveAddressWrap');
    if (saveChk && saveChk.checked && saveWrap && !saveWrap.hidden && LIVE_ADDRESSES.length < 2 && safeAddress) {
      const alreadySaved = LIVE_ADDRESSES.some(a =>
        [a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(', ').toLowerCase() === safeAddress.toLowerCase()
      );
      if (!alreadySaved) {
        backend.createAddress({
          label: LIVE_ADDRESSES.length === 0 ? 'Home' : 'Work',
          recipientName: safeName,
          phone: safePhone,
          line1: safeAddress,
          city: 'Chennai',
          pincode: pinMatch ? pinMatch[1] : '600101'
        }).then(createdAddr => {
          if (createdAddr) LIVE_ADDRESSES.unshift(createdAddr);
        }).catch(() => null);
      }
    }

    created = res.order || {};
    gatewayOrderId = res.gatewayOrderId || '';
    let confirmedOrderStatus = created.status || 'Processing';
    let confirmedPaymentStatus = created.paymentStatus || (paymentMethod === 'cod' ? 'cod' : 'pending');
    let confirmedPaymentMethod = paymentMethod.toUpperCase();
    let confirmedPaymentId = '';

    if (paymentMethod !== 'cod') {
      if (!res.gatewayConfigured || !res.gatewayOrderId || !res.razorpayKeyId) {
        throw new Error('Online payment gateway is not configured on the server.');
      }
      const verified = await backend.openRazorpayCheckout({
        keyId: res.razorpayKeyId,
        gatewayOrderId: res.gatewayOrderId,
        orderId: created.orderId,
        amountPaise: created.amountPaise,
        name: safeName,
        email: safeEmail,
        contact: safePhone,
        onGatewayOpen: () => hidePaymentLoader(),
        onVerifying: (msg) => showPaymentLoader(msg || 'Verifying your payment…', 'Please wait while we confirm your transaction…')
      });
      confirmedOrderStatus = verified.orderStatus || 'Processing';
      confirmedPaymentStatus = verified.paymentStatus || 'paid';
      confirmedPaymentMethod = String(verified.paymentMethod || paymentMethod).toUpperCase();
      confirmedPaymentId = verified.paymentId || '';
    }

    LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
    if (!LIVE_ORDERS.length && created.orderId) {
      LIVE_ORDERS.unshift({
        id: created.orderId,
        date: new Date().toISOString().slice(0, 10),
        status: confirmedOrderStatus,
        paymentStatus: confirmedPaymentStatus,
        paymentMethod: confirmedPaymentMethod,
        items: items.map(({ productId, qty, price }) => ({ productId, qty, price })),
        total: created.total || 0,
        deliveryAddress: safeAddress
      });
    }

    ShopApp.cart = {};
    ShopApp.saveCart();
    renderCart();
    if (ShopApp.activeView === 'shop') renderShopProducts();
    await backend.clearCartDb().catch(() => {});

    closeCheckoutModal();
    renderPaymentOutcome({
      kind: paymentMethod === 'cod' ? 'cod' : 'paid',
      orderId: created.orderId || '',
      gatewayOrderId,
      paymentId: confirmedPaymentId,
      paymentMethod: confirmedPaymentMethod,
      paymentStatus: confirmedPaymentStatus,
      total: created.total || 0
    });
    showToast(
      paymentMethod === 'cod' ? 'Order placed successfully' : 'Payment verified & order confirmed',
      'success'
    );
  } catch (err) {
    // Verify authoritative payment status against backend/Razorpay in case payment actually captured
    if (created && created.orderId && paymentMethod !== 'cod') {
      showPaymentLoader('Checking payment status…', 'Confirming final transaction status with Razorpay…');
      try {
        const backend = await whenBackendReady();
        const checked = await backend.checkOrderPaymentStatus({
          orderId: created.orderId,
          gatewayOrderId
        });
        LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
        if (checked.paymentStatus === 'paid') {
          ShopApp.cart = {};
          ShopApp.saveCart();
          renderCart();
          if (ShopApp.activeView === 'shop') renderShopProducts();
          await backend.clearCartDb().catch(() => {});
          closeCheckoutModal();
          renderPaymentOutcome({
            kind: 'paid',
            orderId: checked.orderId,
            gatewayOrderId,
            paymentId: checked.gatewayPaymentId || '',
            paymentMethod: String(checked.paymentMethod || paymentMethod).toUpperCase(),
            paymentStatus: 'paid',
            total: checked.total || created.total || 0
          });
          showToast('Payment confirmed!', 'success');
          return;
        }
        closeCheckoutModal();
        renderPaymentOutcome({
          kind: checked.orderStatus === 'Cancelled' && err && err.cancelled ? 'cancelled' : 'failed',
          orderId: created.orderId,
          gatewayOrderId,
          paymentMethod: String(checked.paymentMethod || paymentMethod).toUpperCase(),
          paymentStatus: checked.paymentStatus || 'failed',
          total: checked.total || created.total || 0,
          reason: err.message || 'Payment was not completed.'
        });
        showToast(err.message || 'Payment not completed', 'error');
        return;
      } catch {
        // Fall through to showing local failure card
      }
    }

    closeCheckoutModal();
    renderPaymentOutcome({
      kind: err && err.cancelled ? 'cancelled' : 'failed',
      orderId: (created && created.orderId) || '',
      gatewayOrderId,
      paymentMethod: paymentMethod.toUpperCase(),
      paymentStatus: err && err.cancelled ? 'cancelled' : 'failed',
      total: (created && created.total) || (ShopApp.getCartTotal() + deliveryCharge(ShopApp.getCartTotal())),
      reason: err.message || 'Could not complete payment.'
    });
    showToast(err.message || 'Could not place order', 'error');
  } finally {
    hidePaymentLoader();
    if (submitBtn) submitBtn.disabled = false;
  }
}

function closeOrderConfirm() {
  closeOverlay(document.getElementById('orderConfirmOverlay'));
}

/* ============================================================
   13. ORDER HISTORY
   ============================================================ */

function orderItemsLabel(order) {
  return (order.items || []).map(it => {
    const p = findProduct(it.productId);
    return (p ? p.name : it.productId) + ' ×' + it.qty;
  }).join(', ');
}

function paymentBadgeText(order) {
  const ps = String(order.paymentStatus || '').toLowerCase();
  const pm = String(order.paymentMethod || '').toUpperCase();
  if (ps === 'paid') return 'Paid' + (pm ? ' · ' + pm : '');
  if (ps === 'cod' || pm === 'COD') return 'Cash on Delivery';
  if (ps === 'refunded') return 'Refunded';
  if (ps === 'failed') return 'Payment Failed';
  return 'Payment Pending';
}

function paymentBadgeClass(order) {
  const ps = String(order.paymentStatus || '').toLowerCase();
  if (ps === 'paid') return 'is-paid';
  if (ps === 'failed') return 'is-failed';
  if (ps === 'refunded') return 'is-refunded';
  return 'is-cod';
}

function getOrderCancelRemainingMs(order) {
  if (!order) return 0;
  const st = String(order.status || '').toLowerCase();
  if (st.includes('cancel') || st === 'out for delivery' || st === 'delivered') return 0;
  const created = new Date(order.createdAt || order.date || 0).getTime();
  if (!Number.isFinite(created) || created <= 0) return 0;
  return Math.max(0, (5 * 60 * 1000) - (Date.now() - created));
}

function formatCancelCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m + 'm ' + String(s).padStart(2, '0') + 's';
}

function cancelNoticeHTML(order) {
  if (String(order?.status || '').toLowerCase() !== 'cancelled') return '';
  if (String(order?.paymentStatus || '').toLowerCase() === 'refunded') return '';
  return (
    '<div class="order-cancel-notice" role="status">' +
      '<strong>Order Cancelled</strong>' +
      '<p>This order was cancelled. Any stock has been released and no further action is needed.</p>' +
    '</div>'
  );
}

function refundNoticeHTML(order) {
  if (String(order?.paymentStatus || '').toLowerCase() !== 'refunded') return '';
  const r = order.refund || {};
  const amt = money(r.amountInr ?? order.total ?? 0);
  const reason = r.reason || 'Refund initiated by GoOrganic Store';
  const refId = r.gatewayRefundId || '';
  const timeline = r.timeline || (String(order.paymentMethod || '').toUpperCase() === 'COD'
    ? 'Order cancelled — no payment collected.'
    : '5–7 business days to your original UPI, card, or bank account.');
  return (
    '<div class="order-refund-notice" role="status">' +
      '<div class="order-refund-notice__head">' +
        '<strong>Refund Initiated · ' + amt + '</strong>' +
        (refId ? '<span class="order-refund-notice__ref">Ref: ' + esc(refId) + '</span>' : '') +
      '</div>' +
      '<p><b>Reason:</b> ' + esc(reason) + '</p>' +
      '<p>' + esc(timeline) + '</p>' +
    '</div>'
  );
}

function renderOrderCard(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const totalUnits = items.reduce((s, it) => s + Number(it.qty || it.quantity || 1), 0);
  const shownThumbs = items.slice(0, 4);
  const extraCount = items.length - shownThumbs.length;

  const thumbs = shownThumbs.map(it => {
    const p = findProduct(it.productId);
    const label = it.name || (p ? p.name : it.productId);
    const qty = Number(it.qty || it.quantity || 1);
    return (
      '<button type="button" class="order-product-thumb" data-open-product="' + esc(it.productId) + '">' +
        (p ? '<img src="' + esc(safeImgUrl(p.img)) + '" alt="">' : '') +
        '<span>' + esc(label) + ' ×' + qty + '</span>' +
      '</button>'
    );
  }).join('') + (extraCount > 0 ? '<span class="order-more-chip">+' + extraCount + ' more</span>' : '');

  const receiptRows = items.map(it => {
    const p = findProduct(it.productId);
    const name = it.name || (p ? p.name : it.productId);
    const qty = Number(it.qty || it.quantity || 1);
    const unitPrice = Number(it.price || (p ? p.price : 0));
    const lineTotal = Number(it.lineTotal || unitPrice * qty);
    return (
      '<tr>' +
        '<td><button type="button" class="order-receipt-link" data-open-product="' + esc(it.productId) + '">' + esc(name) + '</button>' +
          (it.unit ? ' <small>(' + esc(it.unit) + ')</small>' : '') +
        '</td>' +
        '<td>' + qty + ' × ' + money(unitPrice) + '</td>' +
        '<td><strong>' + money(lineTotal) + '</strong></td>' +
      '</tr>'
    );
  }).join('');

  const subtotal = order.subtotal != null ? Number(order.subtotal) : items.reduce((s, it) => s + Number(it.lineTotal || (it.price || 0) * (it.qty || 1)), 0);
  const deliveryFee = order.deliveryFee != null ? Number(order.deliveryFee) : Math.max(0, Number(order.total || 0) - subtotal);
  const porter = order.porter || {};

  return (
    '<article class="order-card" data-order-id="' + esc(order.id) + '">' +
      '<div class="order-card__header">' +
        '<div class="order-card__id-group">' +
          '<span class="order-card__id">' + esc(order.id) + '</span>' +
          '<span class="order-card__date">' + esc(formatOrderDateIN(order.date)) + ' · ' + totalUnits + (totalUnits === 1 ? ' item' : ' items') + '</span>' +
        '</div>' +
        '<div class="order-card__badges">' +
          '<span class="order-card__status ' + statusClass(order.status) + '">' + esc(order.status) + '</span>' +
          '<span class="order-pay-pill ' + paymentBadgeClass(order) + '">' + esc(paymentBadgeText(order)) + '</span>' +
        '</div>' +
        '<span class="order-card__total">' + money(order.total) + '</span>' +
      '</div>' +
      '<div class="order-card__products">' + thumbs + '</div>' +
      refundNoticeHTML(order) +
      cancelNoticeHTML(order) +
      '<div class="order-card__details"' + (UI.expandedOrderIds.has(order.id) ? '' : ' hidden') + '>' +
        '<div class="order-receipt-table-wrap">' +
          '<table class="order-receipt-table">' +
            '<thead><tr><th>Item</th><th>Qty &amp; Rate</th><th>Amount</th></tr></thead>' +
            '<tbody>' + receiptRows + '</tbody>' +
            '<tfoot>' +
              '<tr><td colspan="2">Subtotal</td><td>' + money(subtotal) + '</td></tr>' +
              '<tr><td colspan="2">Delivery</td><td>' + (deliveryFee === 0 ? 'Free' : money(deliveryFee)) + '</td></tr>' +
              '<tr class="is-grand"><td colspan="2">Grand Total</td><td>' + money(order.total) + '</td></tr>' +
            '</tfoot>' +
          '</table>' +
        '</div>' +
        '<div class="order-details-meta">' +
          '<p><b>Payment:</b> ' + esc(paymentBadgeText(order)) + '</p>' +
          '<p><b>Deliver to:</b> ' + esc((order.customerName ? order.customerName + ' · ' : '') + (order.deliveryAddress || '—')) + '</p>' +
          (order.customerPhone ? '<p><b>Phone:</b> ' + esc(order.customerPhone) + '</p>' : '') +
          '<p><b>Delivery Status:</b> ' + esc(String(porter.status || 'awaiting_quote').replace(/_/g, ' ').replace(/\b\w/g, m => m.toUpperCase())) +
            (porter.trackingId ? ' (Tracking: ' + esc(porter.trackingId) + ')' : '') +
          '</p>' +
          '<div style="margin-top:10px;"><button type="button" class="btn-outline btn-sm" data-order-action="modify">Select Items to Reorder →</button></div>' +
        '</div>' +
      '</div>' +
      '<div class="order-card__actions">' +
        '<button type="button" class="btn-primary" data-order-action="again">Buy Again</button>' +
        '<button type="button" class="btn-outline" data-order-action="details" aria-expanded="' + (UI.expandedOrderIds.has(order.id) ? 'true' : 'false') + '">' + (UI.expandedOrderIds.has(order.id) ? 'Hide Details' : 'View Details') + '</button>' +
        (getOrderCancelRemainingMs(order) > 0
          ? '<button type="button" class="btn-outline" style="border-color:#c94444;color:#b42318;" data-order-action="cancel">Cancel Order (' + formatCancelCountdown(getOrderCancelRemainingMs(order)) + ' left)</button>'
          : '') +
        (String(order.paymentStatus || '').toLowerCase() === 'pending' && String(order.paymentMethod || '').toUpperCase() !== 'COD'
          ? '<button type="button" class="btn-outline" data-order-action="check-payment">Check Payment Status</button>'
          : '') +
        '<button type="button" class="btn-outline" data-order-action="track">Track Order</button>' +
        '<button type="button" class="btn-outline" data-order-action="support">Need Help</button>' +
      '</div>' +
      '<div class="order-modify-panel" hidden></div>' +
    '</article>'
  );
}

function renderOrderFilters(allOrders) {
  const statsBar = document.getElementById('orderStatsBar');
  const tabsBar = document.getElementById('orderFilterTabs');
  const statuses = ['All', 'Pending', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled'];
  const counts = {};
  statuses.forEach(s => { counts[s] = 0; });
  allOrders.forEach(o => {
    counts.All++;
    const match = statuses.slice(1).find(s => s.toLowerCase() === String(o.status || '').toLowerCase());
    if (match) counts[match]++;
  });

  if (statsBar) {
    if (allOrders.length) {
      const activeCount = (counts.Pending || 0) + (counts.Processing || 0) + (counts['Out for Delivery'] || 0);
      const totalSpend = allOrders
        .filter(o => String(o.status || '').toLowerCase() !== 'cancelled')
        .reduce((sum, o) => sum + Number(o.total || 0), 0);
      statsBar.hidden = false;
      statsBar.removeAttribute('hidden');
      statsBar.innerHTML =
        '<div class="order-stat-chip"><span>Total Orders</span><strong>' + allOrders.length + '</strong></div>' +
        '<div class="order-stat-chip"><span>In Progress</span><strong>' + activeCount + '</strong></div>' +
        '<div class="order-stat-chip"><span>Delivered</span><strong>' + (counts.Delivered || 0) + '</strong></div>' +
        '<div class="order-stat-chip"><span>Total Spent</span><strong>' + money(totalSpend) + '</strong></div>';
    } else {
      statsBar.hidden = true;
      statsBar.setAttribute('hidden', '');
    }
  }

  if (tabsBar) {
    if (!allOrders.length) {
      tabsBar.innerHTML = '';
      return;
    }
    tabsBar.innerHTML = statuses
      .filter(s => s === 'All' || counts[s] > 0)
      .map(s => (
        '<button type="button" role="tab" class="order-filter-tab' + (UI.orderStatusFilter === s ? ' active' : '') +
          '" data-order-status-tab="' + esc(s) + '" aria-selected="' + (UI.orderStatusFilter === s) + '">' +
          esc(s) + ' <span class="tab-count">(' + counts[s] + ')</span>' +
        '</button>'
      )).join('');
  }
}

function renderHistory(filterQ) {
  populateTrackSelect();
  const container = document.getElementById('ordersContainer');
  const empty = document.getElementById('ordersEmpty');
  const emptyTitle = document.getElementById('ordersEmptyTitle');
  const emptyText = document.getElementById('ordersEmptyText');
  const emptyAction = document.getElementById('ordersEmptyAction');
  if (!container) return;

  const rawSearch = filterQ != null
    ? filterQ
    : ((document.getElementById('orderSearchInput') || {}).value || '');
  const q = rawSearch.trim().toLowerCase();
  const orderClear = document.getElementById('orderSearchClear');
  if (orderClear) orderClear.hidden = !q;

  const allOrders = getCustomerOrders();
  renderOrderFilters(allOrders);

  let orders = allOrders;
  if (UI.orderStatusFilter && UI.orderStatusFilter !== 'All') {
    orders = orders.filter(o => String(o.status || '').toLowerCase() === UI.orderStatusFilter.toLowerCase());
  }
  if (q) {
    const tokens = window.GoOrganicSearch ? window.GoOrganicSearch.tokenizeQuery(q) : [q];
    orders = orders.filter(o => {
      const hay = [
        o.id,
        o.status,
        o.date,
        formatOrderDateIN(o.date),
        o.paymentStatus,
        o.paymentMethod,
        o.deliveryAddress,
        orderItemsLabel(o)
      ].join(' ').toLowerCase();
      return tokens.every(tok => hay.includes(tok));
    });
  }

  if (!orders.length) {
    container.innerHTML = '';
    if (empty) {
      empty.hidden = false;
      empty.removeAttribute('hidden');
      const filteredOut = allOrders.length > 0;
      if (emptyTitle) emptyTitle.textContent = filteredOut ? 'No matching orders' : 'No orders yet';
      if (emptyText) {
        emptyText.textContent = filteredOut
          ? 'No orders matched your current search or status filter.'
          : 'Your organic shopping journey starts here.';
      }
      if (emptyAction) {
        emptyAction.textContent = filteredOut ? 'Clear Order Filters' : 'Start Shopping →';
        emptyAction.setAttribute('data-clear-order-filters', filteredOut ? '1' : '0');
      }
    }
    return;
  }

  if (empty) { empty.hidden = true; empty.setAttribute('hidden', ''); }
  container.innerHTML = orders.map(renderOrderCard).join('');
}

function quietAddToCart(productId, qty) {
  if (!productId || qty < 1) return false;
  const p = findProduct(productId);
  const limit = cartStockLimit(p);
  if (!p || limit === 0) return false;
  const nextQty = Math.min(limit, (ShopApp.cart[productId] || 0) + qty);
  ShopApp.cart[productId] = nextQty;
  if (window.GoOrganicBackend) {
    window.GoOrganicBackend.upsertCartItemDb(productId, nextQty);
  }
  return true;
}

function buyAgainOrder(order) {
  let added = 0;
  let skipped = 0;
  (order.items || []).forEach(it => {
    if (quietAddToCart(it.productId, it.qty || 1)) added++;
    else skipped++;
  });
  if (added) {
    ShopApp.saveCart();
    showToast('Added ' + added + ' item(s) at current prices', 'success');
    navigate('cart');
  } else {
    showToast('No in-stock items to add', 'error');
  }
  if (skipped && added) showToast(skipped + ' item(s) unavailable', 'info');
}

function toggleModifyPanel(card, order) {
  const panel = card.querySelector('.order-modify-panel');
  if (!panel) return;
  const isHidden = panel.hidden || panel.hasAttribute('hidden') || panel.style.display === 'none';
  if (!isHidden) {
    panel.hidden = true;
    panel.setAttribute('hidden', '');
    panel.style.display = 'none';
    return;
  }
  panel.hidden = false;
  panel.removeAttribute('hidden');
  panel.style.display = 'block';
  panel.innerHTML =
    '<p>Select items to add to cart (current catalogue prices &amp; stock):</p>' +
    (order.items || []).map(it => {
      const p = findProduct(it.productId);
      const oos = !p || p.inStock === false;
      return (
        '<label class="filter-checkbox">' +
          '<input type="checkbox" data-mod-id="' + esc(it.productId) + '" data-mod-qty="' + (it.qty || 1) + '"' +
            (oos ? ' disabled' : ' checked') + '> ' +
          esc(p ? p.name : it.productId) +
          (p ? ' — ' + money(p.price) : '') +
          (oos ? ' (unavailable)' : '') +
        '</label>'
      );
    }).join('') +
    '<button type="button" class="btn-primary" data-mod-confirm="' + esc(order.id) + '">Add selected to cart</button>';
}

/* ============================================================
   14. HELP — FAQ + SUPPORT
   ============================================================ */

const FAQ_DATA = [
  {
    id: 'orders',
    iconName: 'package',
    label: 'Orders',
    items: [
      { q: 'How do I place an order?', a: 'Browse the Shop, add items to your cart, then proceed to checkout. Confirm your address and place the order. You will receive an order ID instantly.' },
      { q: 'Can I modify an order after placing it?', a: 'Once an order moves past Processing, items cannot be edited. Contact support quickly with your order ID and we will help if fulfilment has not started.' }
    ]
  },
  {
    id: 'delivery',
    iconName: 'truck',
    label: 'Delivery',
    items: [
      { q: 'What are the delivery charges?', a: 'Delivery is free for orders above ₹500. Orders below ₹500 have a ₹50 delivery charge.' },
      { q: 'Which areas do you deliver to?', a: 'We primarily deliver across Chennai via Porter doorstep delivery. You can pin your current location via GPS right on the checkout form.' }
    ]
  },
  {
    id: 'payments',
    iconName: 'credit-card',
    label: 'Payments',
    items: [
      { q: 'Which payment methods are accepted?', a: 'Cash on Delivery and online payments via Razorpay (UPI, Visa/MasterCard/RuPay Cards, Net Banking, and Wallets) are accepted at checkout.' },
      { q: 'Is my payment secure?', a: 'Yes. Online payments are verified server-side with Razorpay signatures before confirming your order. We never ask for OTP or UPI PIN over phone or email.' }
    ]
  },
  {
    id: 'returns',
    iconName: 'rotate-ccw',
    label: 'Returns',
    items: [
      { q: 'What is your return policy?', a: 'If an item arrives damaged or incorrect, contact us within 48 hours with photos and your order ID. Eligible returns are refunded or replaced.' },
      { q: 'Are open food packets returnable?', a: 'Opened consumables generally cannot be returned unless there is a quality issue verified by our team.' }
    ]
  },
  {
    id: 'products',
    iconName: 'leaf',
    label: 'Products',
    items: [
      { q: 'Are your products organic / traditional?', a: 'We focus on organic and traditionally prepared staples. Product pages describe sourcing and preparation without inventing nutrition claims.' },
      { q: 'How do I find traditional picks?', a: 'Use Shop filters → Traditional Picks to browse traditional items, or search by Tamil / local names in the top search bar.' }
    ]
  },
  {
    id: 'account',
    iconName: 'user',
    label: 'Account',
    items: [
      { q: 'How do I update my profile?', a: 'Open Profile from the header avatar. You can manage personal details, saved addresses, and notification preferences there.' },
      { q: 'I forgot my password.', a: 'Use the "Forgot password?" option on the login page to receive a secure password reset email from Supabase Auth, or contact support if you need help.' }
    ]
  },
  {
    id: 'wishlist',
    iconName: 'heart',
    label: 'Wishlist & Cart',
    items: [
      { q: 'Is my wishlist saved?', a: 'Yes. Your cart, wishlist, saved addresses, and order history are synced securely to your Supabase account across sessions.' },
      { q: 'Can I move wishlist items to cart?', a: 'Open Wishlist and use Add to Cart on individual cards, or Add All to Cart from the actions bar.' }
    ]
  },
  {
    id: 'support',
    iconName: 'headphones',
    label: 'Support',
    items: [
      { q: 'How can I contact GoOrganic?', a: 'Call +91 73587 07173 / +91 91760 28198 / 044 615 0609, email organicstorego@gmail.com / goorganic101@gmail.com, or use the support form on this page. Store hours: daily 9:30 AM – 9:00 PM.' },
      { q: 'Where is the store?', a: 'No. GA/580, School Rd, Anna Nagar West Extn, Opp. SBOA School, Chennai 600101.' }
    ]
  }
];

const TROUBLESHOOTING = [
  { q: 'Order status stuck on Processing', a: 'Processing usually updates within a business day. Check Track Order with your ID. If it remains unchanged for longer, contact support with the order ID.' },
  { q: 'Cart total looks wrong', a: 'Subtotal uses current catalogue prices. Delivery is free above ₹500, otherwise ₹50. Refresh the cart view after changing quantities.' },
  { q: 'Cannot find a product', a: 'Clear Shop filters, then search by name or category. Some items may be temporarily out of stock.' }
];

async function loadMySupportTickets() {
  const card = document.getElementById('mySupportTicketsCard');
  const listEl = document.getElementById('mySupportTicketsList');
  if (!card || !listEl) return;
  try {
    const backend = await whenBackendReady();
    if (!backend.fetchMySupportTickets) return;
    const tickets = await backend.fetchMySupportTickets();
    if (!Array.isArray(tickets) || !tickets.length) {
      card.hidden = true;
      card.setAttribute('hidden', '');
      listEl.innerHTML = '';
      return;
    }
    card.hidden = false;
    card.removeAttribute('hidden');
    listEl.innerHTML = tickets.slice(0, 6).map(t => (
      '<div class="support-ticket-item">' +
        '<div class="support-ticket-top">' +
          '<strong>' + esc(t.subject) + '</strong>' +
          '<span class="support-ticket-status is-' + esc(t.status || 'open') + '">' + esc(String(t.status || 'open').replace(/_/g, ' ')) + '</span>' +
        '</div>' +
        '<div class="support-ticket-meta">' +
          esc(t.category || 'Support') +
          (t.orderId ? ' · ' + esc(t.orderId) : '') +
          ' · ' + esc(formatOrderDateIN(t.createdAt)) +
        '</div>' +
      '</div>'
    )).join('');
  } catch {
    // Non-fatal
  }
}

function renderHelp(filterQ) {
  const wrap = document.getElementById('faqSectionWrap');
  if (!wrap) return;

  const rawQ = filterQ != null
    ? filterQ
    : ((document.getElementById('helpSearchInput') || {}).value || '');
  const q = rawQ.trim().toLowerCase();
  const helpClear = document.getElementById('helpSearchClear');
  if (helpClear) helpClear.hidden = !q;

  const tokens = q && window.GoOrganicSearch ? window.GoOrganicSearch.tokenizeQuery(q) : (q ? [q] : []);
  const hl = (txt) => (q && window.GoOrganicSearch ? window.GoOrganicSearch.highlightMatch(txt, rawQ) : esc(txt));

  const cats = FAQ_DATA.map(cat => {
    const items = cat.items.filter(it => {
      if (!tokens.length) return true;
      const hay = (it.q + ' ' + it.a + ' ' + cat.label).toLowerCase();
      return tokens.every(tok => hay.includes(tok));
    });
    return { ...cat, items };
  }).filter(cat => cat.items.length);

  const troubleshooting = TROUBLESHOOTING.filter(it => {
    if (!tokens.length) return true;
    const hay = (it.q + ' ' + it.a).toLowerCase();
    return tokens.every(tok => hay.includes(tok));
  });

  const isSearching = Boolean(q);
  const activeTopic = !isSearching ? (UI.activeFaqCat || '') : '';
  const visibleCats = activeTopic ? cats.filter(c => c.id === activeTopic) : cats;

  wrap.innerHTML =
    '<div class="faq-topic-bar" role="tablist" aria-label="Help topics">' +
      '<button type="button" class="faq-topic-tab' + (!activeTopic ? ' active' : '') + '" data-faq-jump="">' +
        '<span>All Topics</span>' +
      '</button>' +
      FAQ_DATA.map(cat => {
        const isActive = activeTopic === cat.id;
        return (
          '<button type="button" class="faq-topic-tab' + (isActive ? ' active' : '') + '" data-faq-jump="' + esc(cat.id) + '">' +
            uiIcon(cat.iconName, 15) +
            '<span>' + esc(cat.label) + '</span>' +
          '</button>'
        );
      }).join('') +
    '</div>' +
    (visibleCats.length ? visibleCats.map(cat => (
      '<section class="faq-accordion" id="faq-cat-' + esc(cat.id) + '">' +
        '<h3>' + uiIcon(cat.iconName, 19) + ' ' + esc(cat.label) + '</h3>' +
        cat.items.map((it) => (
          '<div class="faq-item' + (isSearching || activeTopic ? ' open' : '') + '" data-faq-item>' +
            '<button type="button" class="faq-item__question">' +
              '<span>' + hl(it.q) + '</span>' +
              '<span class="faq-item__icon">' + uiIcon('chevron-down', 16) + '</span>' +
            '</button>' +
            '<div class="faq-item__answer"><div class="faq-item__answer-inner">' + hl(it.a) + '</div></div>' +
          '</div>'
        )).join('') +
      '</section>'
    )).join('') : '<div class="empty-state" style="padding:28px 16px;"><p>No FAQ matched “' + esc(rawQ.trim()) + '”.</p><button type="button" class="btn-outline btn-sm" id="clearHelpEmptyBtn">Show All FAQs</button></div>') +
    (!activeTopic && troubleshooting.length
      ? '<section class="faq-accordion" id="faq-troubleshooting">' +
          '<h3>' + uiIcon('wrench', 19) + ' Troubleshooting</h3>' +
          troubleshooting.map(it => (
            '<div class="faq-item' + (isSearching ? ' open' : '') + '" data-faq-item>' +
              '<button type="button" class="faq-item__question">' +
                '<span>' + hl(it.q) + '</span>' +
                '<span class="faq-item__icon">' + uiIcon('chevron-down', 16) + '</span>' +
              '</button>' +
              '<div class="faq-item__answer"><div class="faq-item__answer-inner">' + hl(it.a) + '</div></div>' +
            '</div>'
          )).join('') +
        '</section>'
      : '');

  const dl = document.getElementById('supportOrderSuggestions');
  if (dl) {
    const orders = getCustomerOrders();
    dl.innerHTML = orders.map(o => '<option value="' + esc(o.id) + '">' + esc(o.status) + ' · ' + esc(formatOrderDateIN(o.date)) + '</option>').join('');
  }

  UI.helpBuilt = true;
  if (!UI.helpTicketsLoaded) {
    UI.helpTicketsLoaded = true;
    loadMySupportTickets();
  }
}

/* ============================================================
   15. TRACK ORDER
   ============================================================ */

const TRACK_STEPS = [
  { key: 'Pending', title: 'Order Placed', desc: 'We have received your order.' },
  { key: 'Processing', title: 'Processing', desc: 'Your items are being prepared.' },
  { key: 'Out for Delivery', title: 'Out for Delivery', desc: 'Handed to delivery partner.' },
  { key: 'Delivered', title: 'Delivered', desc: 'Order delivered successfully.' }
];

function statusStepIndex(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('cancel')) return -1;
  if (s.includes('deliver')) return 3;
  if (s.includes('out for')) return 2;
  if (s.includes('process') || s.includes('ship')) return 1;
  if (s.includes('pending')) return 0;
  return 1;
}

function renderTrackResult(order) {
  const result = document.getElementById('trackResult');
  const empty = document.getElementById('trackEmpty');
  if (!result) return;

  if (!order) {
    result.hidden = true;
    result.setAttribute('hidden', '');
    result.innerHTML = '';
    if (empty) { empty.hidden = false; empty.removeAttribute('hidden'); }
    return;
  }

  if (empty) { empty.hidden = true; empty.setAttribute('hidden', ''); }
  result.hidden = false;
  result.removeAttribute('hidden');

  const cancelled = String(order.status).toLowerCase().includes('cancel');
  const idx = statusStepIndex(order.status);
  const ps = String(order.paymentStatus || '').toLowerCase();
  const isRefunded = ps === 'refunded';

  const timeline = cancelled
    ? '<div class="track-timeline">' +
        '<div class="track-step done"><span class="track-step__dot">' + uiIcon('check', 13) + '</span>' +
          '<span class="track-step__title">Order Placed</span>' +
          '<span class="track-step__desc">Order was received on ' + esc(order.date) + '.</span></div>' +
        '<div class="track-step ' + (isRefunded ? 'done' : 'current') + '"><span class="track-step__dot">' + (isRefunded ? uiIcon('check', 13) : '!') + '</span>' +
          '<span class="track-step__title">Order Cancelled</span>' +
          '<span class="track-step__desc">Order was cancelled and item stock restored.</span></div>' +
        (isRefunded
          ? '<div class="track-step current"><span class="track-step__dot">' + uiIcon('check', 13) + '</span>' +
              '<span class="track-step__title">Refund Initiated (' + money(order.refund?.amountInr ?? order.total) + ')</span>' +
              '<span class="track-step__desc">' + esc(order.refund?.reason || 'Refund initiated by GoOrganic Store') +
              (order.refund?.gatewayRefundId ? ' · Ref: ' + esc(order.refund.gatewayRefundId) : '') +
              ' · ' + esc(order.refund?.timeline || '5–7 business days to original account.') + '</span></div>'
          : '') +
      '</div>'
    : '<div class="track-timeline">' +
        TRACK_STEPS.map((step, i) => {
          let cls = 'pending';
          if (i < idx) cls = 'done';
          else if (i === idx) cls = 'current';
          return (
            '<div class="track-step ' + cls + '">' +
              '<span class="track-step__dot">' + (cls === 'done' ? uiIcon('check', 13) : i + 1) + '</span>' +
              '<span class="track-step__title">' + esc(step.title) + '</span>' +
              '<span class="track-step__desc">' + esc(step.desc) + '</span>' +
            '</div>'
          );
        }).join('') +
      '</div>';

  const porter = order.porter || {};
  const hasPartnerInfo = Boolean(porter.trackingId || porter.quoteId || porter.fareInr != null || porter.eta);
  const trackMood = (cancelled || ps === 'failed') ? 'crying' : (ps === 'paid' || ps === 'cod' ? 'excited' : '');

  result.innerHTML =
    '<div class="track-order-info">' +
      '<div class="track-info-left">' +
        (trackMood ? '<div class="track-mascot-wrap">' + carrotMascotHTML(trackMood, 72) + '</div>' : '') +
        '<div>' +
          '<div class="track-order-id">' + esc(order.id) + '</div>' +
          '<p>Status: <b>' + esc(order.status) + '</b> · ' + esc(order.date) + ' · ' + money(order.total) + ' (' + esc(paymentBadgeText(order)) + ')</p>' +
          (order.deliveryAddress ? '<p class="track-order-addr">Deliver to: ' + esc(order.deliveryAddress) + '</p>' : '') +
        '</div>' +
      '</div>' +
      '<div class="track-header-actions">' +
        '<div class="order-card__status ' + statusClass(order.status) + '">' + esc(order.status) + '</div>' +
        '<button type="button" class="btn-outline btn-sm" id="trackCheckPaymentBtn" data-track-order-id="' + esc(order.id) + '">↻ Refresh Status</button>' +
        '<button type="button" class="btn-outline btn-sm" id="closeTrackResultBtn">✕ Close Tracker</button>' +
      '</div>' +
    '</div>' +
    refundNoticeHTML(order) +
    cancelNoticeHTML(order) +
    timeline +
    '<div class="porter-placeholder" style="margin-top:20px">' +
      '<span>' + uiIcon('truck', 20) + '</span>' +
      '<div>' +
        '<b>Porter delivery</b>' +
        '<p>' +
          (hasPartnerInfo
            ? [
                porter.trackingId ? 'Tracking ID: ' + esc(porter.trackingId) : '',
                porter.eta ? 'ETA: ' + esc(porter.eta) : '',
                porter.fareInr != null ? 'Delivery Partner Fare: ' + money(porter.fareInr) : ''
              ].filter(Boolean).join(' · ')
            : 'Partner assignment and live tracking appear here once a courier is dispatched from our Anna Nagar store.') +
        '</p>' +
        (porter.trackingUrl && /^https?:\/\//i.test(porter.trackingUrl)
          ? '<p><a href="' + esc(porter.trackingUrl) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:underline;color:#089048;">Open Live Porter Tracking ↗</a></p>'
          : '') +
        '<span class="status-pill">' +
          esc(String(porter.status || (idx >= 2 && !cancelled ? 'DELIVERY IN PROGRESS' : 'AWAITING DELIVERY ASSIGNMENT')).replace(/_/g, ' ').toUpperCase()) +
        '</span>' +
      '</div>' +
    '</div>';
}

function populateTrackSelect() {
  const select = document.getElementById('trackOrderSelect');
  if (!select) return;
  const orders = getCustomerOrders().slice(0, 12);
  const current = select.value;
  select.innerHTML = '<option value="">— Choose an order —</option>' +
    orders.map(o => (
      '<option value="' + esc(o.id) + '">' + esc(o.id) + ' · ' + esc(o.status) + '</option>'
    )).join('');
  if (current) select.value = current;
}

function trackOrderById(orderId) {
  const id = String(orderId || '').trim();
  if (!id) {
    showToast('Enter an order ID', 'error');
    return;
  }
  const order = getCustomerOrders().find(o => o.id.toLowerCase() === id.toLowerCase());
  if (!order) {
    UI.trackedOrderId = null;
    renderTrackResult(null);
    showToast('Order not found in your history', 'error');
    return;
  }
  UI.trackedOrderId = order.id;
  const input = document.getElementById('trackOrderInput');
  if (input) input.value = order.id;
  const select = document.getElementById('trackOrderSelect');
  if (select) select.value = order.id;
  renderTrackResult(order);
  if (typeof window.__syncCustomerOrders === 'function') {
    window.__syncCustomerOrders();
  }
}

function renderTrack() {
  populateTrackSelect();
  const input = document.getElementById('trackOrderInput');
  if (input && input.value.trim()) {
    trackOrderById(input.value.trim());
  } else {
    UI.trackedOrderId = null;
    renderTrackResult(null);
  }
  if (typeof window.__syncCustomerOrders === 'function') {
    window.__syncCustomerOrders();
  }
}

/* ============================================================
   16. PROFILE
   ============================================================ */

function renderProfileSection(section) {
  UI.profileSection = section || UI.profileSection || 'personal';
  $$('.profile-nav-item[data-section]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-section') === UI.profileSection);
  });

  const content = document.getElementById('profileContent');
  if (!content) return;
  const user = ShopApp.currentUser || {};

  if (UI.profileSection === 'personal') {
    content.innerHTML =
      '<h2>Personal Information</h2>' +
      '<form id="profilePersonalForm" class="profile-form">' +
        '<label>Full name <input id="pfName" value="' + esc(user.name || user.fullName || '') + '" required></label>' +
        '<label>Email <input id="pfEmail" type="email" value="' + esc(user.email || '') + '" required></label>' +
        '<label>Phone <input id="pfPhone" type="tel" inputmode="numeric" maxlength="16" required placeholder="Enter your phone number" value="' + esc(user.phone || user.mobile || '') + '"></label>' +
        '<button type="submit" class="btn-primary">Save changes</button>' +
      '</form>';
    return;
  }

  if (UI.profileSection === 'addresses') {
    const savedList = LIVE_ADDRESSES.slice(0, 2);
    const defaultPhone = (ShopApp.currentUser && (ShopApp.currentUser.phone || ShopApp.currentUser.mobile)) || '';
    content.innerHTML =
      '<h2>Saved Addresses (' + savedList.length + ' / 2)</h2>' +
      '<div id="addressList">' +
        (savedList.length
          ? savedList.map((a, idx) => (
              '<div class="security-info-row">' +
                '<div><p class="security-info-row__value"><b>' + esc(a.label || ('Address ' + (idx + 1))) + '</b><br>' +
                  esc([a.line1, a.city, a.pincode].filter(Boolean).join(', ')) +
                  (a.phone ? '<br><span style="color:#5A665E;font-size:12px;">Phone: ' + esc(a.phone) + '</span>' : '') +
                '</p></div>' +
                '<button type="button" class="btn-outline security-info-row__btn" data-del-address="' + esc(a.id) + '">Remove</button>' +
              '</div>'
            )).join('')
          : '<p>No saved addresses yet. Save up to 2 addresses (e.g. Home &amp; Work) for quick checkout.</p>') +
      '</div>' +
      (savedList.length < 2
        ? '<form id="addressForm" class="profile-form">' +
            '<label>Label <input id="addrLabel" placeholder="Home or Work" required></label>' +
            '<label>Mobile Number <input id="addrPhone" type="tel" inputmode="numeric" maxlength="16" value="' + esc(defaultPhone) + '" placeholder="Enter your phone number" required></label>' +
            '<div class="gps-locate-row">' +
              '<span>Street Address</span>' +
              '<button type="button" class="gps-locate-btn" id="addrUseGpsBtn">' +
                uiIcon('map-pin', 14) + ' Use Current GPS Location' +
              '</button>' +
            '</div>' +
            '<textarea id="addrLine" rows="2" required placeholder="Enter house, street, and area" aria-label="Address"></textarea>' +
            '<p class="gps-status-note" id="addrGpsStatus" hidden></p>' +
            '<label>City <input id="addrCity" value="Chennai" required></label>' +
            '<label>Pincode <input id="addrPincode" pattern="[1-9][0-9]{5}" inputmode="numeric" placeholder="Enter 6-digit PIN code" required></label>' +
            '<button type="submit" class="btn-primary">Add address</button>' +
          '</form>'
        : '<p style="margin-top:14px;color:#5A665E;font-size:13px;">You have reached the maximum of 2 saved addresses. Remove one above to add a different address.</p>');
    return;
  }

  if (UI.profileSection === 'security') {
    content.innerHTML =
      '<h2>Login &amp; Security</h2>' +
      '<div class="security-info-row">' +
        '<div><b>Password</b><p class="security-info-row__value">••••••••</p></div>' +
        '<button type="button" class="btn-outline security-info-row__btn" id="demoPasswordBtn">Send password reset email</button>' +
      '</div>' +
      '<p style="margin-top:12px;color:#788076">A password reset link will be sent to your registered email address.</p>';
    return;
  }

  if (UI.profileSection === 'notifications') {
    const prefs = LIVE_NOTIF_PREFS;
    content.innerHTML =
      '<h2>Notifications</h2>' +
      '<form id="notifForm" class="profile-form">' +
        '<label class="filter-checkbox"><input type="checkbox" id="notifOrder"' + (prefs.order ? ' checked' : '') + '> Order updates</label>' +
        '<label class="filter-checkbox"><input type="checkbox" id="notifOffers"' + (prefs.offers ? ' checked' : '') + '> Offers &amp; seasonal deals</label>' +
        '<label class="filter-checkbox"><input type="checkbox" id="notifNews"' + (prefs.newsletter ? ' checked' : '') + '> Newsletter</label>' +
        '<button type="submit" class="btn-primary">Save preferences</button>' +
      '</form>';
    return;
  }

  if (UI.profileSection === 'privacy') {
    content.innerHTML =
      '<h2>Privacy &amp; Account</h2>' +
      '<p>Review our policies or manage your local session and account preferences.</p>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px;margin:12px 0 18px;">' +
        '<a href="/privacy" class="btn-outline">Privacy Policy ↗</a>' +
        '<a href="/terms" class="btn-outline">Terms &amp; Conditions ↗</a>' +
        '<a href="/cookies" class="btn-outline">Cookie Policy ↗</a>' +
        '<a href="/refunds" class="btn-outline">Refund &amp; Shipping Policy ↗</a>' +
      '</div>' +
      '<p style="font-size:13.5px;color:#788076;margin-bottom:14px;">To request permanent account &amp; profile deletion under DPDPA 2023, email <a href="mailto:organicstorego@gmail.com" style="text-decoration:underline;">organicstorego@gmail.com</a> from your registered address.</p>' +
      '<button type="button" class="btn-outline" id="clearLocalDataBtn">Clear cart, wishlist &amp; local data</button>' +
      '<button type="button" class="btn-primary" id="deleteAccountBtn" style="margin-left:8px;background:#c94444">Sign out &amp; clear device session</button>';
    return;
  }

  if (UI.profileSection === 'activity') {
    let browsed = [];
    try { browsed = JSON.parse(sessionStorage.getItem(STORAGE.browsed) || '[]'); } catch (e) { browsed = []; }
    const recentOrders = getCustomerOrders().slice(0, 5);
    const browsedProducts = browsed.map(findProduct).filter(Boolean);

    content.innerHTML =
      '<div class="activity-page-head">' +
        '<h2>My Activity</h2>' +
        '<p class="activity-subtitle">Overview of your shopping journey, orders, and saved favorites</p>' +
      '</div>' +
      '<div class="activity-stat-grid">' +
        '<div class="activity-stat-card">' +
          '<div class="activity-stat-icon-wrap is-wishlist">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>' +
          '</div>' +
          '<div class="activity-stat-info">' +
            '<span class="activity-stat-label">Saved in Wishlist</span>' +
            '<strong class="activity-stat-value">' + ShopApp.wishlist.length + '</strong>' +
            '<a href="#wishlist" class="activity-stat-link" data-nav="wishlist">View Wishlist →</a>' +
          '</div>' +
        '</div>' +
        '<div class="activity-stat-card">' +
          '<div class="activity-stat-icon-wrap is-cart">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line><path d="M16 10a4 4 0 0 1-8 0"></path></svg>' +
          '</div>' +
          '<div class="activity-stat-info">' +
            '<span class="activity-stat-label">Items in Cart</span>' +
            '<strong class="activity-stat-value">' + ShopApp.getCartCount() + '</strong>' +
            '<a href="#cart" class="activity-stat-link" data-nav="cart">Go to Cart →</a>' +
          '</div>' +
        '</div>' +
        '<div class="activity-stat-card">' +
          '<div class="activity-stat-icon-wrap is-orders">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' +
          '</div>' +
          '<div class="activity-stat-info">' +
            '<span class="activity-stat-label">Total Orders</span>' +
            '<strong class="activity-stat-value">' + getCustomerOrders().length + '</strong>' +
            '<a href="#history" class="activity-stat-link" data-nav="history">Order History →</a>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="activity-section-block">' +
        '<div class="activity-section-head">' +
          '<h3>Recent Orders</h3>' +
          '<a href="#history" class="activity-head-action" data-nav="history">See All Orders</a>' +
        '</div>' +
        (recentOrders.length
          ? '<div class="activity-orders-list">' +
              recentOrders.map(o => (
                '<div class="activity-order-row">' +
                  '<div class="activity-order-id-badge">' +
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>' +
                    '<span>#' + esc(o.id) + '</span>' +
                  '</div>' +
                  '<div class="activity-order-summary">' +
                    '<strong>' + money(o.total) + '</strong>' +
                    '<span class="activity-order-items">' + esc(orderItemsLabel(o)) + '</span>' +
                  '</div>' +
                  '<div class="activity-order-status is-' + esc(o.status || 'placed').toLowerCase() + '">' +
                    esc(o.status || 'Processing') +
                  '</div>' +
                '</div>'
              )).join('') +
            '</div>'
          : '<div class="activity-empty-state"><p>No orders placed yet.</p><a href="#shop" class="btn-outline btn-sm">Explore Shop</a></div>') +
      '</div>' +
      '<div class="activity-section-block">' +
        '<div class="activity-section-head">' +
          '<h3>Recently Browsed Products</h3>' +
        '</div>' +
        (browsedProducts.length
          ? '<div class="activity-browsed-grid">' + browsedProducts.slice(0, 3).map(productCardHTML).join('') + '</div>'
          : '<div class="activity-empty-state"><p>No products viewed in this session.</p></div>') +
      '</div>';
  }
}

function renderProfile() {
  setAvatarInitials();
  renderProfileSection(UI.profileSection);
}

/* ============================================================
   17. GLOBAL EVENT BINDING (once)
   ============================================================ */

function syncCartButtonStates() {
  document.querySelectorAll('[data-cart-control]').forEach(el => {
    const pid = el.getAttribute('data-cart-control');
    const layout = el.getAttribute('data-layout') || 'grid';
    const p = findProduct(pid);
    if (!p) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderCardCartControlHTML(p, layout);
    if (tmp.firstElementChild) {
      el.replaceWith(tmp.firstElementChild);
    }
  });

  document.querySelectorAll('[data-suggest-add]').forEach(btn => {
    const pid = btn.getAttribute('data-suggest-add');
    const qty = Number(ShopApp.cart[pid] || 0);
    btn.classList.toggle('is-in-cart', qty > 0);
    btn.textContent = qty > 0 ? '✓ ' + qty + ' · +1' : '+ Add';
  });

  const pdpBtn = document.getElementById('productPageAddBtn');
  const pdpNote = document.getElementById('productPageCartNote');
  const pdpQtyEl = document.getElementById('productQtyValue');
  if (pdpBtn) {
    const pid = pdpBtn.getAttribute('data-pid');
    const p = findProduct(pid);
    if (p) {
      const inCartQty = Number(ShopApp.cart[pid] || 0);
      const pendingVal = Math.max(1, Number((pdpQtyEl || {}).textContent || 1));
      if (pdpQtyEl) {
        pdpQtyEl.textContent = String(inCartQty > 0 ? inCartQty : pendingVal);
      }
      pdpBtn.classList.toggle('is-added', inCartQty > 0);
      pdpBtn.innerHTML = inCartQty > 0
        ? uiIcon('check', 15) + ' Added to Cart · ' + money(p.price * inCartQty)
        : 'Add to Cart · ' + money(p.price * pendingVal);
      if (pdpNote) {
        pdpNote.hidden = inCartQty <= 0;
        const strong = pdpNote.querySelector('strong');
        if (strong) strong.textContent = String(inCartQty);
      }
    }
  }
}

function bindGlobalEvents() {
  if (UI.eventsBound) return;
  UI.eventsBound = true;
  initResponsiveSideNav();
  window.addEventListener('goorganic:cart-updated', syncCartButtonStates);

  // Delegated clicks
  document.addEventListener('click', e => {
    const t = e.target;

    // Never leave the shopping SPA via accidental intro anchors
    const rawLink = t.closest('a[href]');
    if (rawLink) {
      const href = rawLink.getAttribute('href') || '';
      if (
        href === '/' ||
        href === '/#login' ||
        href === 'index.html' ||
        href.startsWith('index.html#') ||
        href === '#about' ||
        href === '#categories' ||
        href === '#journal' ||
        href === '#contact' ||
        href === '#featured' ||
        href === '#login' ||
        href === '#signup'
      ) {
        e.preventDefault();
        showToast('You are in the store. Use the shopping navigation above.', 'info');
        return;
      }
    }

    // data-nav / collection cards
    const navEl = t.closest('[data-nav]');
    if (navEl && !t.closest('form')) {
      e.preventDefault();
      e.stopPropagation();
      applyNavDataset(navEl);
      return;
    }

    // Floating nav & side-panel items
    const fnav = t.closest('.fnav-item[data-view], .side-nav-item[data-view]');
    if (fnav && !t.closest('#navCategoriesBtn')) {
      e.preventDefault();
      e.stopPropagation();
      navigate(fnav.getAttribute('data-view'));
      return;
    }

    // All Products category shortcut -> dedicated All Products Shop page
    const allCatBtn = t.closest('[data-all-products-cat]');
    if (allCatBtn) {
      e.preventDefault();
      closeCatDropdown();
      resetShopFiltersSoft();
      navigate('shop', { pushHistory: true });
      return;
    }

    // Category select (home carousel / nav dropdown only)
    // Do NOT intercept shop sidebar / drawer checkboxes — those support multi-select
    const catBtn = t.closest('[data-cat-id]');
    if (
      catBtn &&
      !t.closest('#filterCategoryList') &&
      !t.closest('#filterDrawerBody') &&
      !t.closest('#drawerCategoryList') &&
      !t.closest('.filter-category-list') &&
      catBtn.tagName !== 'INPUT'
    ) {
      e.preventDefault();
      selectCategory(catBtn.getAttribute('data-cat-id'));
      return;
    }

    // Wishlist toggle
    const wishBtn = t.closest('[data-wish-id]');
    if (wishBtn && !wishBtn.id) {
      e.preventDefault();
      e.stopPropagation();
      const id = wishBtn.getAttribute('data-wish-id');
      ShopApp.toggleWishlist(id);
      ShopApp._updateWishlistUI();
      if (ShopApp.activeView === 'wishlist') renderWishlist();
      wishBtn.classList.toggle('active', ShopApp.isInWishlist(id));
      return;
    }

    // Card inline add-more / decrement stepper
    const cardDelta = t.closest('[data-card-delta]');
    if (cardDelta) {
      e.preventDefault();
      e.stopPropagation();
      const pid = cardDelta.getAttribute('data-pid');
      const delta = Number(cardDelta.getAttribute('data-card-delta'));
      const p = findProduct(pid);
      if (!p) return;
      const current = Number(ShopApp.cart[pid] || 0);
      if (delta > 0) {
        const limit = cartStockLimit(p);
        if (limit > 0 && current >= limit) {
          showToast('Maximum available quantity reached for this item', 'info');
          return;
        }
        ShopApp.addToCart(pid, delta);
      } else {
        ShopApp.updateQty(pid, current + delta);
      }
      if (ShopApp.activeView === 'cart') renderCart();
      return;
    }

    // Buy now (add 1 if not in cart and go straight to cart)
    const buyNowBtn = t.closest('[data-buy-now-id]');
    if (buyNowBtn) {
      e.preventDefault();
      e.stopPropagation();
      const pid = buyNowBtn.getAttribute('data-buy-now-id');
      const p = findProduct(pid);
      if (!p || p.inStock === false) return;
      if (Number(ShopApp.cart[pid] || 0) <= 0) {
        const limit = cartStockLimit(p);
        if (limit === 0) {
          showToast('This item is currently out of stock', 'error');
          return;
        }
        ShopApp.addToCart(pid, 1);
      }
      navigate('cart');
      return;
    }

    // Add to cart
    const addBtn = t.closest('[data-add-id]');
    if (addBtn) {
      e.preventDefault();
      e.stopPropagation();
      const pid = addBtn.getAttribute('data-add-id');
      const p = findProduct(pid);
      const limit = p ? cartStockLimit(p) : 20;
      if (limit > 0 && Number(ShopApp.cart[pid] || 0) >= limit) {
        showToast('Maximum available quantity reached for this item', 'info');
        return;
      }
      ShopApp.addToCart(pid, 1);
      if (ShopApp.activeView === 'cart') renderCart();
      return;
    }

    // Open product page
    const openBtn = t.closest('[data-open-product]');
    if (openBtn) {
      e.preventDefault();
      openProductPage(openBtn.getAttribute('data-open-product'));
      return;
    }

    // Active filter chips
    const chip = t.closest('[data-chip]');
    if (chip) {
      clearChip(chip.getAttribute('data-chip'));
      return;
    }

    // Cart qty / move to wishlist / remove
    const cartDelta = t.closest('[data-cart-delta]');
    if (cartDelta) {
      const id = cartDelta.getAttribute('data-id');
      const delta = Number(cartDelta.getAttribute('data-cart-delta'));
      const p = findProduct(id);
      const limit = cartStockLimit(p);
      const rawNext = (ShopApp.cart[id] || 0) + delta;
      const next = delta > 0 && limit > 0 ? Math.min(limit, rawNext) : rawNext;
      if (delta > 0 && (ShopApp.cart[id] || 0) >= limit) {
        showToast('Maximum available quantity reached for this item', 'info');
        return;
      }
      ShopApp.updateQty(id, next);
      renderCart();
      return;
    }
    const moveWishBtn = t.closest('[data-move-wish]');
    if (moveWishBtn) {
      const id = moveWishBtn.getAttribute('data-move-wish');
      if (!ShopApp.isInWishlist(id)) {
        ShopApp.wishlist.push(id);
        ShopApp.saveWishlist();
        if (window.GoOrganicBackend) window.GoOrganicBackend.addWishlistDb(id);
      }
      ShopApp.removeFromCart(id);
      renderCart();
      showToast('Moved item to wishlist', 'success');
      return;
    }
    const removeBtn = t.closest('[data-remove-id]');
    if (removeBtn) {
      ShopApp.removeFromCart(removeBtn.getAttribute('data-remove-id'));
      renderCart();
      return;
    }

    // Checkout saved address chip
    const addrChip = t.closest('[data-fill-address-id], [data-fill-address]');
    if (addrChip) {
      const addrId = addrChip.getAttribute('data-fill-address-id') || '';
      const addrInput = document.getElementById('coAddress');
      const phoneInput = document.getElementById('coPhone');
      const nameInput = document.getElementById('coName');
      const saveWrap = document.getElementById('coSaveAddressWrap');
      const user = ShopApp.currentUser || {};
      if (addrId === '__new__') {
        if (addrInput) { addrInput.value = ''; addrInput.focus(); }
        if (phoneInput) phoneInput.value = user.phone || user.mobile || '';
        if (nameInput) nameInput.value = user.name || user.fullName || '';
        if (saveWrap) {
          const showSave = LIVE_ADDRESSES.length < 2;
          saveWrap.hidden = !showSave;
          if (showSave) saveWrap.removeAttribute('hidden');
          else saveWrap.setAttribute('hidden', '');
        }
      } else {
        const found = LIVE_ADDRESSES.find(a => a.id === addrId);
        if (addrInput) addrInput.value = addrChip.getAttribute('data-fill-address') || '';
        if (phoneInput) phoneInput.value = (found && found.phone) || user.phone || user.mobile || '';
        if (nameInput) nameInput.value = (found && found.recipient_name) || user.name || user.fullName || '';
        if (saveWrap) { saveWrap.hidden = true; saveWrap.setAttribute('hidden', ''); }
      }
      UI.checkoutCoords = null;
      const coStatus = document.getElementById('coLocationStatus');
      if (coStatus) { coStatus.hidden = true; coStatus.setAttribute('hidden', ''); coStatus.textContent = ''; }
      $$('.co-addr-chip').forEach(el => el.classList.toggle('active', el === addrChip));
      return;
    }

    // Checkout GPS button
    const coGpsBtn = t.closest('#coUseGpsBtn');
    if (coGpsBtn) {
      e.preventDefault();
      const statusEl = document.getElementById('coLocationStatus');
      const addrInput = document.getElementById('coAddress');
      const origHtml = coGpsBtn.innerHTML;
      coGpsBtn.disabled = true;
      coGpsBtn.textContent = 'Detecting GPS location…';
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.removeAttribute('hidden');
        statusEl.classList.remove('is-error');
        statusEl.textContent = 'Waiting for browser location permission…';
      }
      (async () => {
        try {
          const backend = await whenBackendReady();
          const loc = await backend.requestCurrentGpsAddress();
          UI.checkoutCoords = { lat: loc.lat, lng: loc.lng, accuracyMeters: loc.accuracyMeters || null };
          if (addrInput) addrInput.value = loc.fullAddress || loc.line1 || `${loc.lat}, ${loc.lng}`;
          if (statusEl) {
            const coarseNote = loc.accuracyMeters && loc.accuracyMeters > 150
              ? ` (±${loc.accuracyMeters}m approximate network location — verify street/door no. above)`
              : (loc.accuracyMeters ? ` · ±${loc.accuracyMeters}m accuracy — review street details above if needed.` : ' — review street details above if needed.');
            statusEl.textContent = `GPS pinned (${loc.lat}, ${loc.lng})${coarseNote}`;
          }
          $$('.co-addr-chip').forEach(el => el.classList.remove('active'));
          showToast('Delivery location detected via GPS', 'success');
        } catch (err) {
          if (err && err.coords) UI.checkoutCoords = { lat: err.coords.lat, lng: err.coords.lng };
          if (statusEl) {
            statusEl.classList.add('is-error');
            statusEl.textContent = err.message || 'Could not detect GPS location.';
          }
          showToast(err.message || 'Could not detect GPS location', 'error');
        } finally {
          coGpsBtn.disabled = false;
          coGpsBtn.innerHTML = origHtml;
        }
      })();
      return;
    }

    // Order status filter tab
    const statusTab = t.closest('[data-order-status-tab]');
    if (statusTab) {
      UI.orderStatusFilter = statusTab.getAttribute('data-order-status-tab') || 'All';
      renderHistory();
      return;
    }

    // Clear order search / filter from empty state
    const clearOrderFiltersBtn = t.closest('[data-clear-order-filters="1"]');
    if (clearOrderFiltersBtn) {
      e.preventDefault();
      UI.orderStatusFilter = 'All';
      const searchEl = document.getElementById('orderSearchInput');
      if (searchEl) searchEl.value = '';
      renderHistory('');
      return;
    }

    // Order actions
    const orderAction = t.closest('[data-order-action]');
    if (orderAction) {
      const card = orderAction.closest('[data-order-id]');
      const orderId = card && card.getAttribute('data-order-id');
      const order = getCustomerOrders().find(o => o.id === orderId);
      if (!order) return;
      const action = orderAction.getAttribute('data-order-action');
      if (action === 'details') {
        e.preventDefault();
        e.stopPropagation();
        const details = card.querySelector('.order-card__details');
        if (details) {
          const hide = !details.hidden;
          if (hide) UI.expandedOrderIds.delete(order.id);
          else UI.expandedOrderIds.add(order.id);
          details.hidden = hide;
          if (hide) details.setAttribute('hidden', '');
          else details.removeAttribute('hidden');
          orderAction.textContent = hide ? 'View Details' : 'Hide Details';
          orderAction.setAttribute('aria-expanded', hide ? 'false' : 'true');
        }
      } else if (action === 'track') {
        trackOrderById(order.id);
        document.getElementById('trackResult')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (action === 'again') {
        buyAgainOrder(order);
      } else if (action === 'modify') {
        toggleModifyPanel(card, order);
      } else if (action === 'cancel') {
        if (getOrderCancelRemainingMs(order) <= 0) {
          showToast('5-minute cancellation window has expired. Cancellations or refunds after 5 minutes are not permitted.', 'error');
          renderHistory();
          return;
        }
        (async () => {
          const confirmed = await askInPageConfirm({
            title: 'Cancel Order ' + order.id + '?',
            message: 'Any online payment will be refunded automatically to your original payment method. This cannot be undone.',
            confirmLabel: 'Yes, Cancel Order',
            cancelLabel: 'Keep Order',
            danger: true
          });
          if (!confirmed) return;
          orderAction.disabled = true;
          orderAction.textContent = 'Cancelling…';
          try {
            const backend = await whenBackendReady();
            const res = await backend.cancelMyOrder(order.id);
            if (typeof window.__markOrderAlertSeen === 'function') {
              window.__markOrderAlertSeen(`${order.id}:cancelled`, order.id, 'cancelled');
              if (res.paymentStatus === 'refunded') {
                window.__markOrderAlertSeen(`${order.id}:refunded`, order.id, 'refunded');
              }
            }
            try {
              const seen = JSON.parse(localStorage.getItem('goorganic-seen-order-alerts') || '[]');
              const list = Array.isArray(seen) ? seen : [];
              if (!list.includes(`${order.id}:cancelled`)) list.push(`${order.id}:cancelled`);
              if (res.paymentStatus === 'refunded' && !list.includes(`${order.id}:refunded`)) list.push(`${order.id}:refunded`);
              localStorage.setItem('goorganic-seen-order-alerts', JSON.stringify(list.slice(-200)));
            } catch { /* ignore */ }
            LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
            const targetOrder = LIVE_ORDERS.find(o => o.id === order.id);
            if (targetOrder) {
              targetOrder.status = res.status || 'Cancelled';
              if (res.paymentStatus) targetOrder.paymentStatus = res.paymentStatus;
            }
            renderHistory();
            showToast(res.paymentStatus === 'refunded' ? 'Order cancelled & refund initiated!' : 'Order cancelled successfully.', 'success');
          } catch (err) {
            showToast(err.message || 'Could not cancel order', 'error');
            orderAction.disabled = false;
            renderHistory();
          }
        })();
      } else if (action === 'check-payment') {
        orderAction.disabled = true;
        orderAction.textContent = 'Checking…';
        (async () => {
          try {
            const backend = await whenBackendReady();
            const checked = await backend.checkOrderPaymentStatus({ orderId: order.id });
            LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
            const targetOrder = LIVE_ORDERS.find(o => o.id === order.id);
            if (targetOrder) {
              targetOrder.status = checked.orderStatus || targetOrder.status;
              targetOrder.paymentStatus = checked.paymentStatus || targetOrder.paymentStatus;
            }
            renderHistory();
            if (checked.paymentStatus === 'paid') {
              showToast('Payment confirmed for ' + order.id + '!', 'success');
            } else if (checked.paymentStatus === 'failed' || checked.orderStatus === 'Cancelled') {
              const stLabel = String(checked.paymentStatus || 'failed').toLowerCase() === 'cod' ? 'Cash on Delivery' : String(checked.paymentStatus || 'failed').toUpperCase();
              showToast('Payment status: ' + stLabel, 'error');
            } else {
              const stLabel = String(checked.paymentStatus || 'pending').toLowerCase() === 'cod' ? 'Cash on Delivery' : String(checked.paymentStatus || 'pending').toUpperCase();
              showToast('Status is currently ' + stLabel, 'info');
            }
          } catch (err) {
            showToast(err.message || 'Could not check payment status', 'error');
            renderHistory();
          }
        })();
      } else if (action === 'support') {
        navigate('help');
        const catEl = document.getElementById('issueCategory');
        const oidEl = document.getElementById('supportOrderId');
        const subjEl = document.getElementById('supportSubject');
        const msgEl = document.getElementById('supportMessage');
        if (catEl) catEl.value = 'Order & Delivery';
        if (oidEl) oidEl.value = order.id;
        if (subjEl && !subjEl.value) subjEl.value = 'Help with order ' + order.id;
        if (msgEl) msgEl.focus();
      }
      return;
    }

    const modConfirm = t.closest('[data-mod-confirm]');
    if (modConfirm) {
      const panel = modConfirm.closest('.order-modify-panel');
      const selected = panel ? $$('[data-mod-id]:checked', panel) : [];
      let n = 0;
      selected.forEach(cb => {
        if (quietAddToCart(cb.getAttribute('data-mod-id'), Number(cb.getAttribute('data-mod-qty') || 1))) n++;
      });
      if (n) {
        ShopApp.saveCart();
        showToast('Added ' + n + ' item(s) to cart', 'success');
        navigate('cart');
      } else {
        showToast('Select available items first', 'info');
      }
      return;
    }

    // FAQ accordion
    const faqQ = t.closest('.faq-item__question');
    if (faqQ) {
      const item = faqQ.closest('.faq-item');
      if (item) item.classList.toggle('open');
      return;
    }

    const faqJump = t.closest('[data-faq-jump]');
    if (faqJump) {
      const catId = faqJump.getAttribute('data-faq-jump') || '';
      UI.activeFaqCat = (UI.activeFaqCat === catId) ? '' : catId;
      const hs = document.getElementById('helpSearchInput');
      if (hs && hs.value) hs.value = '';
      renderHelp('');
      return;
    }

    if (t.closest('#clearHelpEmptyBtn')) {
      const hs = document.getElementById('helpSearchInput');
      if (hs) hs.value = '';
      renderHelp('');
      return;
    }

    // Profile address delete
    const delAddr = t.closest('[data-del-address]');
    if (delAddr) {
      const addrId = delAddr.getAttribute('data-del-address');
      (async () => {
        try {
          const backend = await whenBackendReady();
          await backend.deleteAddress(addrId);
          LIVE_ADDRESSES = LIVE_ADDRESSES.filter(a => a.id !== addrId);
          renderProfileSection('addresses');
          showToast('Address removed', 'info');
        } catch (err) {
          showToast(err.message || 'Could not remove address', 'error');
        }
      })();
      return;
    }

    // Close dropdown when clicking outside
    if (!t.closest('#navCategoriesBtn') && !t.closest('#catDropdown')) {
      closeCatDropdown();
    }
  });

  // Categories button (ignore events originating inside the nested #catDropdown menu)
  const catBtn = document.getElementById('navCategoriesBtn');
  if (catBtn) {
    catBtn.addEventListener('click', e => {
      if (e.target.closest('#catDropdown')) return;
      e.preventDefault();
      e.stopPropagation();
      toggleCatDropdown();
    });
    catBtn.addEventListener('keydown', e => {
      if (e.target.closest('#catDropdown')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleCatDropdown();
      }
    });
  }

  const catDropSearch = document.getElementById('catDropSearchInput');
  if (catDropSearch) {
    catDropSearch.addEventListener('click', e => e.stopPropagation());
    catDropSearch.addEventListener('input', () => populateCatDropdown(catDropSearch.value));
  }
  const bindDropSubToggle = containerEl => {
    if (!containerEl) return;
    containerEl.addEventListener('click', e => {
      const toggle = e.target && e.target.closest('[data-toggle-drop-cat]');
      if (!toggle) return;
      e.preventDefault();
      e.stopPropagation();
      const pid = toggle.getAttribute('data-toggle-drop-cat');
      if (!pid) return;
      if (UI.expandedDropdownCategoryParents.has(pid)) UI.expandedDropdownCategoryParents.delete(pid);
      else UI.expandedDropdownCategoryParents.add(pid);
      populateCatDropdown(catDropSearch ? catDropSearch.value : '');
    });
  };
  bindDropSubToggle(document.getElementById('catDropdownGrid'));
  bindDropSubToggle(document.getElementById('sideNavCategoriesList'));
  const catDropAllBtn = document.getElementById('catDropAllBtn');
  if (catDropAllBtn) {
    catDropAllBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      closeCatDropdown();
      resetShopFiltersSoft();
      navigate('shop');
    });
  }

  // Home scroll arrows
  const homeCatPrev = document.getElementById('homeCatPrev');
  const homeCatNext = document.getElementById('homeCatNext');
  const homeCatTrack = document.getElementById('homeCategoryTrack');
  if (homeCatPrev) homeCatPrev.addEventListener('click', () => scrollTrack(homeCatTrack, -1));
  if (homeCatNext) homeCatNext.addEventListener('click', () => scrollTrack(homeCatTrack, 1));

  const bsPrev = document.getElementById('bestsellerPrev');
  const bsNext = document.getElementById('bestsellerNext');
  const bsTrack = document.getElementById('bestsellerTrack');
  if (bsPrev) bsPrev.addEventListener('click', () => scrollTrack(bsTrack, -1));
  if (bsNext) bsNext.addEventListener('click', () => scrollTrack(bsTrack, 1));

  // Shop filters
  const filterList = document.getElementById('filterCategoryList');
  if (filterList) {
    filterList.addEventListener('click', e => {
      const toggleBtn = e.target && e.target.closest('[data-toggle-shop-cat]');
      if (toggleBtn) {
        e.preventDefault();
        e.stopPropagation();
        const pid = toggleBtn.getAttribute('data-toggle-shop-cat');
        if (pid) {
          if (UI.expandedShopCategoryParents.has(pid)) UI.expandedShopCategoryParents.delete(pid);
          else UI.expandedShopCategoryParents.add(pid);
          buildCategoryFilters((document.getElementById('sidebarCatSearch') || {}).value || '');
        }
      }
    });
    filterList.addEventListener('change', e => {
      const cb = e.target && e.target.closest('input[type="checkbox"][data-cat-id]');
      if (cb) {
        const cid = cb.getAttribute('data-cat-id');
        const next = new Set(ShopApp.filters.categories || []);
        if (cb.checked) next.add(cid);
        else next.delete(cid);
        ShopApp.filters.categories = Array.from(next);
        syncFilterControlsFromState();
      } else {
        readFiltersFromDOM();
      }
      renderShopProducts();
    });
  }
  const sidebarCatSearch = document.getElementById('sidebarCatSearch');
  if (sidebarCatSearch) {
    sidebarCatSearch.addEventListener('input', () => buildCategoryFilters(sidebarCatSearch.value));
  }
  const clearCatFiltersBtn = document.getElementById('clearCatFiltersBtn');
  if (clearCatFiltersBtn) {
    clearCatFiltersBtn.addEventListener('click', () => {
      ShopApp.filters.categories = [];
      if (sidebarCatSearch) sidebarCatSearch.value = '';
      buildCategoryFilters('');
      syncFilterControlsFromState();
      renderShopProducts();
    });
  }
  ['priceMinSlider', 'priceMaxSlider'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => {
      UI.priceTouched = true;
      readFiltersFromDOM();
      syncFilterControlsFromState();
      renderShopProducts();
    });
  });
  $$('#shopSidebar .price-preset-btn[data-price-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const raw = btn.getAttribute('data-price-preset') || '';
      const [a, b] = raw.split('-');
      const bounds = productPriceBounds();
      const pMin = Math.max(bounds.min, Number(a) || 0);
      const pMax = b === 'max' ? bounds.max : Math.min(bounds.max, Number(b) || bounds.max);
      if (UI.priceTouched && ShopApp.filters.priceMin === pMin && ShopApp.filters.priceMax === pMax) {
        UI.priceTouched = false;
        ShopApp.filters.priceMin = bounds.min;
        ShopApp.filters.priceMax = bounds.max;
      } else {
        UI.priceTouched = true;
        ShopApp.filters.priceMin = pMin;
        ShopApp.filters.priceMax = Math.max(pMin, pMax);
      }
      syncFilterControlsFromState();
      renderShopProducts();
    });
  });
  $$('#shopSidebar input[data-brand-filter], #shopSidebar input[data-unit-filter]').forEach(el => {
    el.addEventListener('change', () => {
      readFiltersFromDOM();
      syncFilterControlsFromState();
      renderShopProducts();
    });
  });
  ['filterInStock', 'filterDiscounted', 'filterNew', 'filterTraditional', 'filterFeatured', 'filterBestseller'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      readFiltersFromDOM();
      syncFilterControlsFromState();
      renderShopProducts();
    });
  });
  const clearAll = document.getElementById('clearAllFilters');
  if (clearAll) clearAll.addEventListener('click', clearAllFilters);

  const shopSearch = document.getElementById('shopSearchInput');
  const shopSearchClear = document.getElementById('shopSearchClear');
  if (shopSearch) {
    shopSearch.addEventListener('input', () => {
      const val = shopSearch.value;
      ShopApp.filters.search = val.trim();
      UI.shopPage = 1;
      syncSearchInputs(val);
      syncFilterControlsFromState();
      renderShopProducts();
    });
  }
  if (shopSearchClear) {
    shopSearchClear.addEventListener('click', () => {
      ShopApp.filters.search = '';
      UI.shopPage = 1;
      syncSearchInputs('');
      syncFilterControlsFromState();
      renderShopProducts();
      if (shopSearch) shopSearch.focus();
    });
  }
  const sortSelect = document.getElementById('sortSelect');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      ShopApp.filters.sort = sortSelect.value;
      UI.shopPage = 1;
      renderShopProducts();
    });
  }
  const viewGrid = document.getElementById('viewGrid');
  const viewList = document.getElementById('viewList');
  if (viewGrid) viewGrid.addEventListener('click', () => { setShopViewMode('grid'); renderShopProducts(); });
  if (viewList) viewList.addEventListener('click', () => { setShopViewMode('list'); renderShopProducts(); });

  const floatingTopBtn = document.getElementById('floatingTopBtn');
  if (floatingTopBtn) {
    const syncTopBtn = () => {
      const show = window.scrollY >= 320;
      floatingTopBtn.hidden = !show;
      floatingTopBtn.classList.toggle('is-visible', show);
    };
    window.addEventListener('scroll', syncTopBtn, { passive: true });
    syncTopBtn();
    floatingTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // Mobile filter drawer
  const filterMobileBtn = document.getElementById('filterMobileBtn');
  if (filterMobileBtn) filterMobileBtn.addEventListener('click', openFilterDrawer);
  const filterDrawerClose = document.getElementById('filterDrawerClose');
  if (filterDrawerClose) filterDrawerClose.addEventListener('click', closeFilterDrawer);
  const filterDrawerOverlay = document.getElementById('filterDrawerOverlay');
  if (filterDrawerOverlay) filterDrawerOverlay.addEventListener('click', closeFilterDrawer);

  const filterDrawerBody = document.getElementById('filterDrawerBody');
  if (filterDrawerBody) {
    filterDrawerBody.addEventListener('click', e => {
      const presetBtn = e.target.closest && e.target.closest('[data-drawer-preset]');
      if (presetBtn) {
        const raw = presetBtn.getAttribute('data-drawer-preset') || '';
        const [a, b] = raw.split('-');
        const bounds = productPriceBounds();
        const pMin = Math.max(bounds.min, Number(a) || 0);
        const pMax = b === 'max' ? bounds.max : Math.min(bounds.max, Number(b) || bounds.max);
        if (UI.priceTouched && ShopApp.filters.priceMin === pMin && ShopApp.filters.priceMax === pMax) {
          UI.priceTouched = false;
          ShopApp.filters.priceMin = bounds.min;
          ShopApp.filters.priceMax = bounds.max;
          presetBtn.classList.remove('is-active');
        } else {
          UI.priceTouched = true;
          ShopApp.filters.priceMin = pMin;
          ShopApp.filters.priceMax = Math.max(pMin, pMax);
          $$('#filterDrawerBody [data-drawer-preset]').forEach(bEl => bEl.classList.remove('is-active'));
          presetBtn.classList.add('is-active');
        }
        return;
      }
      if (e.target.id === 'drawerApplyFilters') {
        const cats = $$('#drawerCategoryList input[data-cat-id]:checked').map(cb => cb.getAttribute('data-cat-id'));
        ShopApp.filters.categories = cats;
        ShopApp.filters.brands = $$('#filterDrawerBody input[data-drawer-brand]:checked').map(cb => cb.getAttribute('data-drawer-brand'));
        ShopApp.filters.unitTypes = $$('#filterDrawerBody input[data-drawer-unit]:checked').map(cb => cb.getAttribute('data-drawer-unit'));
        $$('#filterDrawerBody [data-drawer-flag]').forEach(cb => {
          ShopApp.filters[cb.getAttribute('data-drawer-flag')] = cb.checked;
        });
        syncFilterControlsFromState();
        renderShopProducts();
        closeFilterDrawer();
      }
      if (e.target.id === 'drawerClearFilters') {
        clearAllFilters();
        closeFilterDrawer();
      }
    });
  }

  // Checkout & filter overlays

  const checkoutBtn = document.getElementById('checkoutBtn');
  if (checkoutBtn) checkoutBtn.addEventListener('click', openCheckoutModal);
  const cartContinueBtn = document.getElementById('cartContinueBtn');
  if (cartContinueBtn) cartContinueBtn.addEventListener('click', () => navigate('shop'));
  const cartClearBtn = document.getElementById('cartClearBtn');
  if (cartClearBtn) {
    cartClearBtn.addEventListener('click', async () => {
      if (!ShopApp.getCartCount()) return;
      const ok = await askInPageConfirm({
        title: 'Clear Cart?',
        message: 'Remove all items currently in your shopping cart?',
        confirmLabel: 'Clear Cart',
        cancelLabel: 'Keep Items',
        danger: true
      });
      if (!ok) return;
      ShopApp.cart = {};
      ShopApp.saveCart();
      if (window.GoOrganicBackend) await window.GoOrganicBackend.clearCartDb().catch(() => {});
      renderCart();
      showToast('Cart cleared', 'info');
    });
  }
  const checkoutClose = document.getElementById('checkoutModalClose');
  if (checkoutClose) checkoutClose.addEventListener('click', closeCheckoutModal);
  const checkoutOverlay = document.getElementById('checkoutModalOverlay');
  if (checkoutOverlay) {
    checkoutOverlay.addEventListener('click', e => {
      if (e.target === checkoutOverlay) closeCheckoutModal();
    });
  }

  const checkoutForm = document.getElementById('checkoutForm');
  if (checkoutForm) {
    checkoutForm.querySelectorAll('input[name="payment"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const total = ShopApp.getCartTotal() + deliveryCharge(ShopApp.getCartTotal());
        updateCheckoutSubmitLabel(total);
      });
    });
    checkoutForm.addEventListener('submit', e => {
      e.preventDefault();
      const paymentEl = checkoutForm.querySelector('input[name="payment"]:checked');
      placeOrder({
        name: (document.getElementById('coName') || {}).value || '',
        phone: (document.getElementById('coPhone') || {}).value || '',
        email: (document.getElementById('coEmail') || {}).value || '',
        address: (document.getElementById('coAddress') || {}).value || '',
        payment: paymentEl ? paymentEl.value : 'cod'
      });
    });
  }

  const orderConfirmClose = document.getElementById('orderConfirmClose');
  if (orderConfirmClose) orderConfirmClose.addEventListener('click', closeOrderConfirm);

  const orderConfirmBody = document.getElementById('orderConfirmBody');
  if (orderConfirmBody) {
    orderConfirmBody.addEventListener('click', async e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'goToHistoryBtn') {
        closeOrderConfirm();
        navigate('history');
      } else if (btn.id === 'continueShoppingBtn') {
        closeOrderConfirm();
        const isFailed = UI.lastPaymentOutcome && (UI.lastPaymentOutcome.kind === 'failed' || UI.lastPaymentOutcome.kind === 'cancelled');
        navigate(isFailed ? 'cart' : 'shop');
      } else if (btn.id === 'retryPaymentBtn') {
        closeOrderConfirm();
        openCheckoutModal();
      } else if (btn.id === 'retryCodBtn') {
        closeOrderConfirm();
        openCheckoutModal();
        const codRadio = document.querySelector('#checkoutForm input[name="payment"][value="cod"]');
        if (codRadio) {
          codRadio.checked = true;
          const total = ShopApp.getCartTotal() + deliveryCharge(ShopApp.getCartTotal());
          updateCheckoutSubmitLabel(total);
        }
      } else if (btn.id === 'checkPaymentStatusBtn') {
        const outcome = UI.lastPaymentOutcome || {};
        if (!outcome.orderId) return;
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Checking payment status…';
        try {
          const backend = await whenBackendReady();
          const checked = await backend.checkOrderPaymentStatus({
            orderId: outcome.orderId,
            gatewayOrderId: outcome.gatewayOrderId
          });
          LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
          const nextKind = checked.paymentStatus === 'paid'
            ? 'paid'
            : (checked.paymentMethod === 'cod' ? 'cod' : (checked.orderStatus === 'Cancelled' ? 'cancelled' : 'failed'));
          if (checked.paymentStatus === 'paid') {
            ShopApp.cart = {};
            ShopApp.saveCart();
            await backend.clearCartDb().catch(() => {});
          }
          renderPaymentOutcome({
            kind: nextKind,
            orderId: checked.orderId,
            gatewayOrderId: checked.gatewayOrderId || outcome.gatewayOrderId,
            paymentId: checked.gatewayPaymentId || outcome.paymentId,
            paymentMethod: String(checked.paymentMethod || outcome.paymentMethod || '').toUpperCase(),
            paymentStatus: checked.paymentStatus,
            total: checked.total || outcome.total,
            reason: nextKind === 'paid' || nextKind === 'cod' ? '' : (outcome.reason || 'Payment was not completed at the gateway.')
          });
          showToast(
            checked.paymentStatus === 'paid'
              ? 'Payment verified as PAID!'
              : 'Payment status: ' + (String(checked.paymentStatus || 'unknown').toLowerCase() === 'cod' ? 'Cash on Delivery' : String(checked.paymentStatus || 'unknown').toUpperCase()),
            checked.paymentStatus === 'paid' ? 'success' : 'info'
          );
        } catch (err) {
          showToast(err.message || 'Could not verify payment status', 'error');
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    });
  }

  // Track order payment check button
  const trackResult = document.getElementById('trackResult');
  if (trackResult) {
    trackResult.addEventListener('click', async e => {
      if (e.target.closest('#closeTrackResultBtn')) {
        UI.trackedOrderId = null;
        const input = document.getElementById('trackOrderInput');
        if (input) input.value = '';
        const select = document.getElementById('trackOrderSelect');
        if (select) select.value = '';
        renderTrackResult(null);
        return;
      }
      const btn = e.target.closest('#trackCheckPaymentBtn');
      if (!btn) return;
      const orderId = btn.getAttribute('data-track-order-id');
      if (!orderId) return;
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      const origLabel = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Refreshing…';
      try {
        const backend = await whenBackendReady();
        const current = LIVE_ORDERS.find(o => o.id === orderId);
        let checked = null;
        if (!current || (String(current.paymentMethod || '').toUpperCase() !== 'COD' && String(current.paymentStatus || '').toLowerCase() === 'pending')) {
          checked = await backend.checkOrderPaymentStatus({ orderId }).catch(() => null);
        }
        const fresh = await backend.fetchMyOrders().catch(() => null);
        if (Array.isArray(fresh)) {
          LIVE_ORDERS = fresh;
          populateTrackSelect();
        }
        const existing = LIVE_ORDERS.find(o => o.id === orderId);
        if (existing) {
          if (checked) {
            existing.status = checked.orderStatus || existing.status;
            existing.paymentStatus = checked.paymentStatus || existing.paymentStatus;
          }
          UI.trackedOrderId = existing.id;
          renderTrackResult(existing);
          showToast(
            'Order ' + existing.id + ': ' + existing.status + ' (' + paymentBadgeText(existing) + ')',
            String(existing.status).toLowerCase().includes('cancel') ? 'error' : 'info'
          );
        } else {
          showToast('Order status refreshed', 'info');
        }
        if (typeof window.__checkCustomerOrderAlerts === 'function') {
          window.__checkCustomerOrderAlerts(LIVE_ORDERS);
        }
      } catch (err) {
        showToast(err.message || 'Could not refresh order status', 'error');
      } finally {
        const liveBtn = document.getElementById('trackCheckPaymentBtn');
        if (liveBtn) {
          liveBtn.disabled = false;
          liveBtn.textContent = origLabel;
        }
      }
    });
  }

  // Refresh Orders Status button
  const refreshOrdersBtn = document.getElementById('refreshOrdersBtn');
  if (refreshOrdersBtn) {
    refreshOrdersBtn.addEventListener('click', async () => {
      refreshOrdersBtn.disabled = true;
      const orig = refreshOrdersBtn.textContent;
      refreshOrdersBtn.textContent = 'Checking…';
      try {
        const backend = await whenBackendReady();
        LIVE_ORDERS = await backend.fetchMyOrders();
        const pendingOrders = LIVE_ORDERS.filter(o => String(o.paymentStatus || '').toLowerCase() === 'pending' && String(o.paymentMethod || '').toUpperCase() !== 'COD');
        for (const ord of pendingOrders.slice(0, 5)) {
          await backend.checkOrderPaymentStatus({ orderId: ord.id }).catch(() => null);
        }
        if (pendingOrders.length) {
          LIVE_ORDERS = await backend.fetchMyOrders().catch(() => LIVE_ORDERS);
        }
        renderHistory();
        showToast('Order & payment statuses updated', 'success');
      } catch (err) {
        showToast(err.message || 'Could not refresh orders', 'error');
      } finally {
        refreshOrdersBtn.disabled = false;
        refreshOrdersBtn.textContent = orig;
      }
    });
  }

  // Wishlist add all
  const addAll = document.getElementById('addAllToCart');
  if (addAll) {
    addAll.addEventListener('click', () => {
      let n = 0;
      ShopApp.wishlist.forEach(id => {
        if (quietAddToCart(id, 1)) n++;
      });
      if (n) {
        ShopApp.saveCart();
        showToast('Added ' + n + ' wishlist item(s) to cart', 'success');
        navigate('cart');
      } else {
        showToast('No in-stock wishlist items', 'info');
      }
    });
  }

  // History search
  const orderSearch = document.getElementById('orderSearchInput');
  const orderSearchClear = document.getElementById('orderSearchClear');
  if (orderSearch) {
    orderSearch.addEventListener('input', () => renderHistory(orderSearch.value));
  }
  if (orderSearchClear) {
    orderSearchClear.addEventListener('click', () => {
      if (orderSearch) orderSearch.value = '';
      renderHistory('');
      if (orderSearch) orderSearch.focus();
    });
  }

  // Help
  const helpSearch = document.getElementById('helpSearchInput');
  const helpSearchClear = document.getElementById('helpSearchClear');
  if (helpSearch) {
    helpSearch.addEventListener('input', () => renderHelp(helpSearch.value));
  }
  if (helpSearchClear) {
    helpSearchClear.addEventListener('click', () => {
      if (helpSearch) helpSearch.value = '';
      renderHelp('');
      if (helpSearch) helpSearch.focus();
    });
  }
  const refreshTicketsBtn = document.getElementById('refreshTicketsBtn');
  if (refreshTicketsBtn) {
    refreshTicketsBtn.addEventListener('click', loadMySupportTickets);
  }
  const supportForm = document.getElementById('supportForm');
  if (supportForm) {
    supportForm.addEventListener('submit', async e => {
      e.preventDefault();
      const submitBtn = supportForm.querySelector('button[type="submit"]');
      const statusEl = document.getElementById('supportFormStatus');
      const origText = submitBtn ? submitBtn.textContent : '';
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = '';
      }
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Sending…';
      }
      try {
        const rawOrderId = ((document.getElementById('supportOrderId') || {}).value || '').trim();
        let validatedOrderId = null;
        if (rawOrderId) {
          const orders = getCustomerOrders();
          const match = orders.find(o => String(o.id || '').toUpperCase() === rawOrderId.toUpperCase());
          if (!match) {
            throw new Error('Invalid Order ID. Please enter a valid Order ID from your Orders list.');
          }
          validatedOrderId = match.id;
        }
        const backend = await whenBackendReady();
        const res = await backend.submitSupportTicket({
          category: (document.getElementById('issueCategory') || {}).value || 'Other',
          orderId: validatedOrderId,
          subject: ((document.getElementById('supportSubject') || {}).value || '').trim(),
          message: ((document.getElementById('supportMessage') || {}).value || '').trim(),
          email: (ShopApp.currentUser && ShopApp.currentUser.email) || ''
        });
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.style.color = '#075C35';
          statusEl.textContent = 'Ticket raised' + (res && res.ticketId ? ' (' + String(res.ticketId).slice(0, 8) + ')' : '') + ' — our team will respond soon.';
        }
        showToast('Message sent — our team will get back to you', 'success');
        supportForm.reset();
        await loadMySupportTickets().catch(() => null);
      } catch (err) {
        const msg = (err && err.message) || 'Could not send message';
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.style.color = '#b42318';
          statusEl.textContent = msg;
        }
        showToast(msg, 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = origText || 'Send Message ↗';
        }
      }
    });
  }
  const draftEmail = document.getElementById('draftEmailBtn');
  if (draftEmail) {
    draftEmail.addEventListener('click', () => {
      const cat = (document.getElementById('issueCategory') || {}).value || '';
      const oid = (document.getElementById('supportOrderId') || {}).value || '';
      const subject = (document.getElementById('supportSubject') || {}).value || 'GoOrganic Support';
      const message = (document.getElementById('supportMessage') || {}).value || '';
      const body =
        'Category: ' + cat + '\n' +
        'Order ID: ' + oid + '\n\n' +
        message;
      window.location.href =
        'mailto:organicstorego@gmail.com?subject=' + encodeURIComponent(subject) +
        '&body=' + encodeURIComponent(body);
    });
  }

  // Track
  const trackBtn = document.getElementById('trackSearchBtn');
  if (trackBtn) {
    trackBtn.addEventListener('click', () => {
      trackOrderById((document.getElementById('trackOrderInput') || {}).value);
    });
  }
  const trackInput = document.getElementById('trackOrderInput');
  if (trackInput) {
    trackInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        trackOrderById(trackInput.value);
      }
    });
  }
  const trackSelect = document.getElementById('trackOrderSelect');
  if (trackSelect) {
    trackSelect.addEventListener('change', () => {
      if (trackSelect.value) trackOrderById(trackSelect.value);
    });
  }

  // Profile nav
  $$('.profile-nav-item[data-section]').forEach(btn => {
    btn.addEventListener('click', () => renderProfileSection(btn.getAttribute('data-section')));
  });
  const logoutBtn = document.getElementById('profileLogoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      const first = await askInPageConfirm({
        title: 'Log Out?',
        message: 'Are you sure you want to log out of your GoOrganic account?',
        confirmLabel: 'Continue',
        cancelLabel: 'Stay Signed In'
      });
      if (!first) return;
      const second = await askInPageConfirm({
        title: 'Confirm Log Out (Step 2 of 2)',
        message: 'Please confirm again: Are you really sure you want to log out?',
        confirmLabel: 'Yes, Log Out',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!second) return;
      ShopApp.logout();
    });
  }

  const profileContent = document.getElementById('profileContent');
  if (profileContent) {
    profileContent.addEventListener('submit', async e => {
      const form = e.target;
      if (form.id === 'profilePersonalForm') {
        e.preventDefault();
        try {
          const backend = await whenBackendReady();
          const updated = await backend.updateOwnProfile({
            name: (document.getElementById('pfName') || {}).value || '',
            phone: (document.getElementById('pfPhone') || {}).value || ''
          });
          if (updated) ShopApp.currentUser = updated;
          setAvatarInitials();
          showToast('Profile updated', 'success');
        } catch (err) {
          showToast(err.message || 'Could not update profile', 'error');
        }
      }
      if (form.id === 'addressForm') {
        e.preventDefault();
        try {
          const backend = await whenBackendReady();
          const created = await backend.createAddress({
            label: (document.getElementById('addrLabel') || {}).value || 'Home',
            recipientName: (ShopApp.currentUser && (ShopApp.currentUser.name || ShopApp.currentUser.fullName)) || '',
            phone: (document.getElementById('addrPhone') || {}).value || (ShopApp.currentUser && ShopApp.currentUser.phone) || '',
            line1: (document.getElementById('addrLine') || {}).value || '',
            city: (document.getElementById('addrCity') || {}).value || 'Chennai',
            pincode: (document.getElementById('addrPincode') || {}).value || ''
          });
          if (created) LIVE_ADDRESSES.unshift(created);
          showToast('Address saved', 'success');
          renderProfileSection('addresses');
        } catch (err) {
          showToast(err.message || 'Could not save address', 'error');
        }
      }
      if (form.id === 'notifForm') {
        e.preventDefault();
        const prefs = {
          order: !!(document.getElementById('notifOrder') || {}).checked,
          offers: !!(document.getElementById('notifOffers') || {}).checked,
          newsletter: !!(document.getElementById('notifNews') || {}).checked
        };
        try {
          const backend = await whenBackendReady();
          await backend.saveNotificationPrefs(prefs);
          LIVE_NOTIF_PREFS = prefs;
          showToast('Notification preferences saved', 'success');
        } catch (err) {
          showToast(err.message || 'Could not save preferences', 'error');
        }
      }
    });

    profileContent.addEventListener('click', async e => {
      const addrGpsBtn = e.target.closest('#addrUseGpsBtn');
      if (addrGpsBtn) {
        e.preventDefault();
        const statusEl = document.getElementById('addrGpsStatus');
        const lineEl = document.getElementById('addrLine');
        const cityEl = document.getElementById('addrCity');
        const pinEl = document.getElementById('addrPincode');
        const origHtml = addrGpsBtn.innerHTML;
        addrGpsBtn.disabled = true;
        addrGpsBtn.textContent = 'Detecting GPS…';
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.removeAttribute('hidden');
          statusEl.classList.remove('is-error');
          statusEl.textContent = 'Waiting for browser location permission…';
        }
        try {
          const backend = await whenBackendReady();
          const loc = await backend.requestCurrentGpsAddress();
          if (lineEl && (loc.line1 || loc.fullAddress)) lineEl.value = loc.line1 || loc.fullAddress;
          if (cityEl && loc.city) cityEl.value = loc.city;
          if (pinEl && loc.pincode) pinEl.value = loc.pincode;
          if (statusEl) {
            const accText = loc.accuracyMeters
              ? (loc.accuracyMeters > 150 ? ` · ±${loc.accuracyMeters}m approximate location` : ` · ±${loc.accuracyMeters}m accuracy`)
              : '';
            statusEl.textContent = `GPS pinned (${loc.lat}, ${loc.lng})${accText} — confirm house/flat number above.`;
          }
          showToast('Address filled from GPS', 'success');
        } catch (err) {
          if (statusEl) {
            statusEl.classList.add('is-error');
            statusEl.textContent = err.message || 'Could not detect GPS location.';
          }
          showToast(err.message || 'Could not detect GPS location', 'error');
        } finally {
          addrGpsBtn.disabled = false;
          addrGpsBtn.innerHTML = origHtml;
        }
        return;
      }
      if (e.target.id === 'demoPasswordBtn') {
        try {
          const backend = await whenBackendReady();
          const email = ShopApp.currentUser && ShopApp.currentUser.email;
          if (!email) throw new Error('No email found on account');
          await backend.requestPasswordRecovery(email);
          showToast('Password reset link sent to ' + email, 'info');
        } catch (err) {
          showToast(err.message || 'Could not send reset email', 'error');
        }
      }
      if (e.target.id === 'clearLocalDataBtn') {
        const ok = await askInPageConfirm({
          title: 'Clear Shopping Data?',
          message: 'This will remove all items from your cart and wishlist.',
          confirmLabel: 'Clear Data',
          cancelLabel: 'Cancel',
          danger: true
        });
        if (!ok) return;
        ShopApp.cart = {};
        ShopApp.wishlist = [];
        ShopApp.saveCart();
        ShopApp.saveWishlist();
        if (window.GoOrganicBackend) {
          await Promise.all([
            window.GoOrganicBackend.clearCartDb(),
            window.GoOrganicBackend.clearWishlistDb && window.GoOrganicBackend.clearWishlistDb()
          ]).catch(() => {});
        }
        showToast('Shopping data cleared', 'info');
        renderProfileSection('activity');
      }
      if (e.target.id === 'deleteAccountBtn') {
        const ok = await askInPageConfirm({
          title: 'Sign Out & Clear Session?',
          message: 'Are you sure you want to sign out and clear local session data?',
          confirmLabel: 'Sign Out',
          cancelLabel: 'Cancel',
          danger: true
        });
        if (!ok) return;
        await ShopApp.logout();
      }
    });
  }

  // Newsletter
  const newsletter = document.getElementById('newsletterForm');
  if (newsletter) {
    newsletter.addEventListener('submit', async e => {
      e.preventDefault();
      const emailInput = newsletter.querySelector('input[type="email"]');
      const val = emailInput ? emailInput.value.trim() : '';
      if (!val || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
        showToast('Please enter a valid email', 'error');
        return;
      }
      try {
        const backend = await whenBackendReady();
        await backend.subscribeNewsletter(val);
        showToast('Subscribed — welcome to the list', 'success');
        newsletter.reset();
      } catch (err) {
        showToast(err.message || 'Could not subscribe', 'error');
      }
    });
  }

  // Escape closes modals / drawer / dropdown / side nav
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    closeProductModal();
    closeCheckoutModal();
    closeOrderConfirm();
    closeFilterDrawer();
    closeCatDropdown();
    closeSideNav();
  });

  window.addEventListener('hashchange', () => routeFromHash());
  window.addEventListener('popstate', () => routeFromHash());

  bindHeaderSearch();
  populateCatDropdown();
}

/* ============================================================
   18. INIT
   ============================================================ */

async function boot() {
  if (!authGuard()) return;

  ShopApp.init();

  // Prefer #appToast for ShopApp.toast as well
  const _origToast = ShopApp.toast.bind(ShopApp);
  ShopApp.toast = function (msg, type) {
    const el = document.getElementById('appToast');
    if (el) {
      showToast(msg, type);
      return;
    }
    _origToast(msg, type);
  };

  setAvatarInitials();
  bindGlobalEvents();
  routeFromHash();

  const hasOAuthParams = /[?&]code=/.test(window.location.search) || /access_token=/.test(window.location.hash);
  if (hasOAuthParams) {
    showPaymentLoader('Signing you in with Google…', 'Verifying your account and loading your store…');
  }

  try {
    const backend = await whenBackendReady();
    let oauthRes = null;
    try {
      oauthRes = await backend.handleOAuthCallback();
    } catch (oauthErr) {
      showToast(oauthErr.message || 'Google sign-in failed', 'error');
    }
    if (oauthRes && oauthRes.user) {
      ShopApp.currentUser = oauthRes.user;
      setAvatarInitials();
    }
    const token = await backend.getValidAccessToken();
    const devActive = Boolean(!token && backend.isDevUserActive && backend.isDevUserActive());
    if (!token && !devActive) {
      if (hasOAuthParams) hidePaymentLoader();
      localStorage.removeItem('goorganic-user');
      window.location.href = '/#login';
      return;
    }

    const [profile, catalog, dbCart, dbWishlist, dbOrders, dbAddresses, dbPrefs] = await Promise.all([
      devActive ? null : backend.fetchOwnProfile().catch(() => null),
      backend.fetchPublicCatalog().catch(() => ({ categories: [], products: [] })),
      devActive ? null : backend.fetchCartFromDb().catch(() => null),
      devActive ? null : backend.fetchWishlistFromDb().catch(() => null),
      devActive ? [] : backend.fetchMyOrders().catch(() => []),
      devActive ? [] : backend.fetchAddresses().catch(() => []),
      devActive ? { order: true, offers: true, newsletter: false } : backend.fetchNotificationPrefs().catch(() => ({ order: true, offers: true, newsletter: false }))
    ]);

    if (profile) {
      ShopApp.currentUser = profile;
      setAvatarInitials();
    }
    if (hasOAuthParams) hidePaymentLoader();

    // If profile phone is missing but a saved address already has one, backfill silently
    if (!devActive && ShopApp.currentUser && !String(ShopApp.currentUser.phone || '').trim()) {
      const addrPhone = Array.isArray(dbAddresses)
        ? (dbAddresses.find(a => a && String(a.phone || '').trim()) || {}).phone
        : '';
      const validAddrPhone = addrPhone && backend.normalizeIndianPhone
        ? backend.normalizeIndianPhone(addrPhone)
        : '';
      if (validAddrPhone) {
        const backfilled = await backend.updateOwnProfile({
          name: ShopApp.currentUser.name || ShopApp.currentUser.fullName || 'Member',
          phone: validAddrPhone
        }).catch(() => null);
        ShopApp.currentUser.phone = (backfilled && backfilled.phone) || validAddrPhone;
      }
    }

    // Require mobile number completion for Google OAuth / social accounts missing a phone
    if (!devActive && ShopApp.currentUser && !String(ShopApp.currentUser.phone || '').trim()) {
      const phoneOverlay = document.getElementById('phoneRequiredOverlay');
      const phoneForm = document.getElementById('phoneRequiredForm');
      const phoneInput = document.getElementById('phoneRequiredInput');
      const phoneErr = document.getElementById('phoneRequiredError');
      const phoneBtn = document.getElementById('phoneRequiredSubmit');
      if (phoneOverlay && phoneForm && phoneInput) {
        openOverlay(phoneOverlay);
        phoneInput.focus();
        phoneForm.addEventListener('submit', async ev => {
          ev.preventDefault();
          if (phoneErr) phoneErr.textContent = '';
          const rawPhone = (phoneInput.value || '').trim();
          const normalized = backend.normalizeIndianPhone ? backend.normalizeIndianPhone(rawPhone) : rawPhone;
          if (!normalized) {
            if (phoneErr) phoneErr.textContent = 'Please enter a valid 10-digit Indian mobile number.';
            phoneInput.focus();
            return;
          }
          if (phoneBtn) phoneBtn.disabled = true;
          try {
            const updated = await backend.updateOwnProfile({
              name: ShopApp.currentUser.name || ShopApp.currentUser.fullName || 'Member',
              phone: normalized
            });
            if (updated) {
              ShopApp.currentUser = updated;
              setAvatarInitials();
            }
            closeOverlay(phoneOverlay);
            showToast('Mobile number saved!', 'success');
          } catch (err) {
            if (phoneErr) phoneErr.textContent = err.message || 'Could not save mobile number.';
          } finally {
            if (phoneBtn) phoneBtn.disabled = false;
          }
        });
      }
    }

    ShopApp.setCatalog(catalog.categories, catalog.products);

    ['goorganic-orders', 'goo-addresses', 'goo-notif-prefs', 'goorganic-site-config'].forEach(k => {
      try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
    });

    if (!devActive && backend.syncGuestStateToDb) {
      const synced = await backend.syncGuestStateToDb({
        localCart: ShopApp.cart,
        dbCart,
        localWishlist: ShopApp.wishlist,
        dbWishlist
      });
      if (dbCart !== null) {
        ShopApp.cart = synced.cart;
        ShopApp.saveCart();
      }
      if (Array.isArray(dbWishlist)) {
        ShopApp.wishlist = synced.wishlist;
        ShopApp.saveWishlist();
      }
    } else {
      if (dbCart !== null && typeof dbCart === 'object') {
        ShopApp.cart = dbCart;
        ShopApp.saveCart();
      }
      if (Array.isArray(dbWishlist)) {
        ShopApp.wishlist = dbWishlist;
        ShopApp.saveWishlist();
      }
    }
    LIVE_ORDERS = Array.isArray(dbOrders) ? dbOrders : [];
    LIVE_ADDRESSES = Array.isArray(dbAddresses) ? dbAddresses : [];
    LIVE_NOTIF_PREFS = dbPrefs || LIVE_NOTIF_PREFS;

    const SEEN_REFUNDS_KEY = 'goorganic-seen-refunds';
    const SEEN_ALERTS_KEY = 'goorganic-seen-order-alerts';
    const sessionSeenAlertKeys = new Set();
    function getSeenAlertKeys() {
      const merged = new Set(sessionSeenAlertKeys);
      try {
        const oldRefunds = JSON.parse(localStorage.getItem(SEEN_REFUNDS_KEY) || '[]');
        if (Array.isArray(oldRefunds)) {
          oldRefunds.forEach(id => merged.add(`${id}:refunded`));
        }
        const parsed = JSON.parse(localStorage.getItem(SEEN_ALERTS_KEY) || '[]');
        if (Array.isArray(parsed)) {
          parsed.forEach(k => merged.add(k));
        }
      } catch { /* ignore */ }
      return merged;
    }
    function markOrderAlertSeen(alertKey, orderId, alertType) {
      if (!alertKey) return;
      sessionSeenAlertKeys.add(alertKey);
      const seen = getSeenAlertKeys();
      seen.add(alertKey);
      try {
        localStorage.setItem(SEEN_ALERTS_KEY, JSON.stringify(Array.from(seen).slice(-200)));
        if (alertType === 'refunded' && orderId) {
          const oldRefunds = JSON.parse(localStorage.getItem(SEEN_REFUNDS_KEY) || '[]');
          const list = Array.isArray(oldRefunds) ? oldRefunds : [];
          if (!list.includes(orderId)) {
            list.push(orderId);
            localStorage.setItem(SEEN_REFUNDS_KEY, JSON.stringify(list.slice(-100)));
          }
        }
      } catch { /* ignore */ }
    }
    function dismissCustomerOrderPopup() {
      const el = document.getElementById('customerRefundPopup');
      if (el) el.remove();
    }
    function showCustomerOrderPopup(order, alertType) {
      if (!order) return;
      const alertKey = `${order.id}:${alertType}`;
      const existing = document.getElementById('customerRefundPopup');
      if (existing && existing.getAttribute('data-alert-key') === alertKey) return;
      if (existing) existing.remove();

      const r = order.refund || {};
      const amt = money(r.amountInr ?? order.total ?? 0);
      const card = document.createElement('div');
      card.id = 'customerRefundPopup';
      card.className = 'customer-refund-toast-card' +
        (alertType === 'cancelled' ? ' is-cancelled' : alertType === 'accepted' ? ' is-accepted' : '');
      card.setAttribute('data-order-id', order.id);
      card.setAttribute('data-alert-key', alertKey);
      card.setAttribute('role', 'alertdialog');

      let badgeClass = 'is-refunded';
      let badgeLabel = 'REFUND INITIATED';
      let title = `Refund of ${amt} initiated`;
      let bodyHtml =
        '<p class="customer-refund-meta"><b>Reason:</b> ' + esc(r.reason || 'Refund initiated by GoOrganic Store') + '</p>' +
        (r.gatewayRefundId ? '<p class="customer-refund-meta"><b>Razorpay Refund ID:</b> <code>' + esc(r.gatewayRefundId) + '</code></p>' : '') +
        '<p class="customer-refund-meta">' + esc(r.timeline || '5–7 business days to your original UPI, card, or bank account.') + '</p>';
      let actionLabel = 'View Order &amp; Refund →';
      let toastMsg = 'Refund of ' + amt + ' initiated for order ' + order.id;
      let toastType = 'info';

      if (alertType === 'cancelled') {
        badgeClass = 'is-cancelled';
        badgeLabel = 'ORDER CANCELLED';
        title = 'Order cancelled';
        bodyHtml =
          '<p class="customer-refund-meta">Your order of <strong>' + amt + '</strong> was cancelled by GoOrganic Store.</p>' +
          '<p class="customer-refund-meta">If you paid online, any eligible refund will reflect within 5–7 business days.</p>';
        actionLabel = 'View Order →';
        toastMsg = 'Order ' + order.id + ' was cancelled';
        toastType = 'error';
      } else if (alertType === 'accepted') {
        badgeClass = 'is-accepted';
        badgeLabel = 'ORDER ACCEPTED';
        title = 'Order accepted by store!';
        bodyHtml =
          '<p class="customer-refund-meta">Our Anna Nagar store has accepted your order (' + amt + ') and is packing your items.</p>';
        actionLabel = 'Track Order →';
        toastMsg = 'Order ' + order.id + ' accepted! Store is preparing your items.';
        toastType = 'success';
      }

      card.setAttribute('aria-label', `${badgeLabel} notification`);
      card.innerHTML =
        '<div class="customer-refund-toast-card__head">' +
          '<span class="order-pay-pill ' + badgeClass + '">' + badgeLabel + '</span>' +
          '<button type="button" class="customer-refund-close" aria-label="Dismiss">&times;</button>' +
        '</div>' +
        '<h3>' + title + '</h3>' +
        '<p class="customer-refund-sub">Order <strong>' + esc(order.id) + '</strong></p>' +
        bodyHtml +
        '<div class="customer-refund-actions">' +
          '<button type="button" class="btn-outline btn-sm" id="custRefundDismissBtn">Got It</button>' +
          '<button type="button" class="btn-primary btn-sm" id="custRefundViewBtn">' + actionLabel + '</button>' +
        '</div>';

      document.body.appendChild(card);
      markOrderAlertSeen(alertKey, order.id, alertType);
      showToast(toastMsg, toastType);

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const notif = new Notification(`GoOrganic · ${badgeLabel}`, {
            body: `Order ${order.id} (${amt}) — ${title}`,
            icon: '/media/go%20favicon%20icon.png',
            tag: alertKey
          });
          notif.onclick = () => {
            window.focus();
            trackOrderById(order.id);
          };
        } catch { /* ignore */ }
      }

      const closeAndRemember = () => {
        markOrderAlertSeen(alertKey, order.id, alertType);
        dismissCustomerOrderPopup();
      };
      card.querySelector('.customer-refund-close')?.addEventListener('click', closeAndRemember);
      card.querySelector('#custRefundDismissBtn')?.addEventListener('click', closeAndRemember);
      card.querySelector('#custRefundViewBtn')?.addEventListener('click', () => {
        closeAndRemember();
        navigate('history');
        setTimeout(() => trackOrderById(order.id), 0);
      });
    }
    function checkCustomerOrderAlerts(orders) {
      const seen = getSeenAlertKeys();
      const list = Array.isArray(orders) ? orders : [];

      const refundedOrder = list.find(
        o => String(o.paymentStatus || '').toLowerCase() === 'refunded' && !seen.has(`${o.id}:refunded`)
      );
      if (refundedOrder) {
        showCustomerOrderPopup(refundedOrder, 'refunded');
        return;
      }

      const cancelledOrder = list.find(
        o => String(o.status || '').toLowerCase() === 'cancelled' && !seen.has(`${o.id}:cancelled`)
      );
      if (cancelledOrder) {
        showCustomerOrderPopup(cancelledOrder, 'cancelled');
        return;
      }

      const acceptedOrder = list.find(o => {
        const st = String(o.status || '').toLowerCase();
        const delSt = String(o.porter?.status || 'awaiting_quote').toLowerCase();
        if (st === 'cancelled' || st === 'delivered' || st === 'pending') return false;
        const acceptedByDispatch = ['quoted', 'assigned', 'picked_up', 'in_transit', 'delivered'].includes(delSt);
        return (acceptedByDispatch || st === 'out for delivery') && !seen.has(`${o.id}:accepted`);
      });
      if (acceptedOrder) {
        showCustomerOrderPopup(acceptedOrder, 'accepted');
      }
    }

    function seedHistoricalOrderAlerts(orders) {
      const cutoffMs = 15 * 60 * 1000;
      const now = Date.now();
      (Array.isArray(orders) ? orders : []).forEach(o => {
        const ts = Date.parse(o.updatedAt || o.createdAt || o.date || '');
        if (!Number.isFinite(ts) || (now - ts) > cutoffMs) {
          const st = String(o.status || '').toLowerCase();
          const paySt = String(o.paymentStatus || '').toLowerCase();
          const delSt = String(o.porter?.status || 'awaiting_quote').toLowerCase();
          if (paySt === 'refunded') markOrderAlertSeen(`${o.id}:refunded`, o.id, 'refunded');
          if (st === 'cancelled') markOrderAlertSeen(`${o.id}:cancelled`, o.id, 'cancelled');
          if (['quoted', 'assigned', 'picked_up', 'in_transit', 'delivered'].includes(delSt) || st === 'out for delivery') {
            markOrderAlertSeen(`${o.id}:accepted`, o.id, 'accepted');
          }
        }
      });
    }

    seedHistoricalOrderAlerts(LIVE_ORDERS);
    window.__markOrderAlertSeen = markOrderAlertSeen;
    window.__checkCustomerOrderAlerts = checkCustomerOrderAlerts;
    checkCustomerOrderAlerts(LIVE_ORDERS);
    if (!devActive) {
      let lastSyncAt = 0;
      let syncInFlight = false;
      const syncCustomerOrders = async (force = false) => {
        if (syncInFlight) return;
        const now = Date.now();
        if (!force && now - lastSyncAt < 2500) return;
        syncInFlight = true;
        lastSyncAt = now;
        try {
          const fresh = await backend.fetchMyOrders().catch(() => null);
          if (Array.isArray(fresh)) {
            LIVE_ORDERS = fresh;
            checkCustomerOrderAlerts(LIVE_ORDERS);
            if (ShopApp.activeView === 'history') {
              renderHistory();
              populateTrackSelect();
              if (UI.trackedOrderId) {
                const match = LIVE_ORDERS.find(o => o.id === UI.trackedOrderId);
                if (match) renderTrackResult(match);
              }
            }
          }
        } finally {
          syncInFlight = false;
        }
      };
      window.__syncCustomerOrders = () => syncCustomerOrders(false);

      const pollCustomerOrders = async () => {
        if (document.hidden) return;
        const hasPendingOrActive = LIVE_ORDERS.some(o => {
          const st = String(o.status || '').toLowerCase();
          return st !== 'delivered' && st !== 'cancelled';
        });
        if (!hasPendingOrActive && ShopApp.activeView !== 'history') return;
        await syncCustomerOrders(true);
      };
      setInterval(pollCustomerOrders, 8000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) pollCustomerOrders();
      });
    }

    populateCatDropdown();
    UI.filtersBuilt = false;
    const bounds = productPriceBounds();
    ShopApp.filters.priceMin = Math.floor(bounds.min / 10) * 10;
    ShopApp.filters.priceMax = Math.ceil(bounds.max / 10) * 10;

    if (parseHash().view === 'product') {
      routeFromHash();
    } else {
      navigate(ShopApp.activeView || 'home', { skipHash: true });
    }
  } catch (err) {
    if (hasOAuthParams) hidePaymentLoader();
    console.warn('[GoOrganic] Backend sync notice:', err);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

/* ============================================================
   19. WINDOW EXPORTS (residual inline handlers / debugging)
   ============================================================ */

window.navigate = navigate;
window.openProductPage = openProductPage;
window.openProductModal = openProductModal;
window.closeProductModal = closeProductModal;
window.showToast = showToast;
window.selectCategory = selectCategory;
window.renderShop = renderShop;
window.renderCart = renderCart;
window.renderWishlist = renderWishlist;
window.trackOrderById = trackOrderById;
