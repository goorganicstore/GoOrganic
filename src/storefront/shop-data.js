/**
 * shop-data.js
 * GoOrganic — Post-login shopping experience data & app state
 *
 * Sections:
 *   1. GOORGANIC_CATEGORIES  — categories from store catalogue (empty until configured)
 *   2. GOORGANIC_PRODUCTS    — products from store catalogue (empty until added)
 *   3. ToastSystem           — singleton toast notifications
 *   4. ShopApp               — central app-state namespace
 */

'use strict';

/* ============================================================
   1. CATEGORIES & PRODUCTS (no dummy defaults)
   ============================================================ */

let GOORGANIC_PRODUCTS = [];
let GOORGANIC_CATEGORIES = [];

/* ============================================================
   4. TOAST SYSTEM
   Singleton that manages a single toast notification element.
   ============================================================ */

const ToastSystem = (() => {
  let _el = null;        // cached DOM reference
  let _hideTimer = null; // pending auto-hide timer

  /** Lazily create (or retrieve) the toast element in the DOM. */
  function _ensureElement() {
    if (_el) return _el;
    _el = document.createElement('div');
    _el.id = 'go-toast';
    _el.className = 'toast-notification';
    _el.setAttribute('role', 'status');
    _el.setAttribute('aria-live', 'polite');
    document.body.appendChild(_el);
    return _el;
  }

  /**
   * Show a toast message.
   * @param {string} msg   - The message text to display.
   * @param {string} type  - 'success' | 'error' | 'info'  (default: 'success')
   * @param {number} duration - Auto-hide delay in ms (default: 3000)
   */
  function show(msg, type = 'success', duration = 3000) {
    const el = _ensureElement();

    // Reset state
    clearTimeout(_hideTimer);
    el.className = `toast-notification toast--${type} toast--visible`;
    el.textContent = msg;

    // Auto-hide after `duration` ms
    _hideTimer = setTimeout(() => hide(), duration);
  }

  /** Hide the toast immediately. */
  function hide() {
    if (!_el) return;
    _el.classList.remove('toast--visible');
  }

  return { show, hide };
})();

/* ============================================================
   5. SHOP APP  —  Central application state & helpers
   ============================================================ */

const ShopApp = {

  /* ── State ─────────────────────────────────────────── */

  /** Logged-in user object (populated from sessionStorage on init). */
  currentUser: null,

  /**
   * Shopping cart.
   * Shape: { [productId]: quantity }
   */
  cart: {},

  /**
   * Wishlist.
   * Shape: [productId, ...]
   */
  wishlist: [],

  /** Active filter / sort state used by getFilteredProducts(). */
  filters: {
    categories: [],     // array of categoryId strings; empty = all
    brands: [],         // 'prakruthivanam' | 'annai-aravindh' | 'goorganic'
    unitTypes: [],      // 'g' | 'kg' | 'liquid' | 'pack'
    priceMin: 0,
    priceMax: 0,
    sort: 'default',    // 'default' | 'price-asc' | 'price-desc' | 'discount-desc' | 'name-asc' | 'newest' | 'new'
    view: 'grid',       // 'grid' | 'list'
    search: '',         // free-text search query
    inStock: false,
    discounted: false,
    isNew: false,
    traditional: false,
    featured: false,
    bestseller: false
  },

  /** Currently visible SPA view id. */
  activeView: 'home',

  /* ── Initialisation ─────────────────────────────────── */

  /**
   * Bootstrap the app:
   *   1. Restore currentUser from sessionStorage.
   *   2. Load persisted cart & wishlist from localStorage.
   *   3. Sync UI counters.
   */
  init() {
    // Restore logged-in user (shared key with index.html auth)
    try {
      const raw = localStorage.getItem('goorganic-user');
      this.currentUser = raw ? JSON.parse(raw) : null;
    } catch (e) {
      this.currentUser = null;
    }

    // Restore cart (migrate legacy underscore key if present)
    try {
      const rawCart =
        localStorage.getItem('goorganic-cart') ||
        localStorage.getItem('goorganic_cart');
      this.cart = rawCart ? JSON.parse(rawCart) : {};
    } catch (e) {
      this.cart = {};
    }

    // Restore wishlist
    try {
      const rawWish =
        localStorage.getItem('goorganic-wishlist') ||
        localStorage.getItem('goorganic_wishlist');
      this.wishlist = rawWish ? JSON.parse(rawWish) : [];
    } catch (e) {
      this.wishlist = [];
    }

    this._syncCounters();
    this._updateWishlistUI();
    console.log('[GoOrganic] ShopApp initialised.', this.currentUser);
  },

  /** Replace active catalogue from Supabase /api/catalog and prune stale IDs. */
  setCatalog(categories, products) {
    GOORGANIC_PRODUCTS = Array.isArray(products) ? products : [];
    if (Array.isArray(categories) && categories.length) {
      GOORGANIC_CATEGORIES = categories;
    } else {
      const seen = new Map();
      for (const p of GOORGANIC_PRODUCTS) {
        const id = p.categoryId || String(p.categoryName || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const name = p.categoryName || p.categoryId || '';
        if (id && name && !seen.has(id)) {
          seen.set(id, { id, name, desc: '', img: p.img || '' });
        }
      }
      GOORGANIC_CATEGORIES = Array.from(seen.values());
    }

    if (GOORGANIC_PRODUCTS.length) {
      let changedCart = false;
      for (const pid of Object.keys(this.cart)) {
        if (!this._findProduct(pid)) {
          delete this.cart[pid];
          changedCart = true;
        }
      }
      if (changedCart) this.saveCart();

      const validWish = this.wishlist.filter(pid => !!this._findProduct(pid));
      if (validWish.length !== this.wishlist.length) {
        this.wishlist = validWish;
        this.saveWishlist();
      }
    }
  },

  /* ── Persistence ────────────────────────────────────── */

  /** Persist cart to localStorage and refresh UI badge. */
  saveCart() {
    try {
      localStorage.setItem('goorganic-cart', JSON.stringify(this.cart));
      localStorage.removeItem('goorganic_cart');
    } catch (e) {
      console.warn('[GoOrganic] Could not save cart.', e);
    }
    this._syncCounters();
  },

  /** Persist wishlist to localStorage and refresh UI indicator. */
  saveWishlist() {
    try {
      localStorage.setItem('goorganic-wishlist', JSON.stringify(this.wishlist));
      localStorage.removeItem('goorganic_wishlist');
    } catch (e) {
      console.warn('[GoOrganic] Could not save wishlist.', e);
    }
    this._updateWishlistUI();
  },

  /* ── Cart actions ───────────────────────────────────── */

  /**
   * Add a product to the cart (or increase its quantity).
   * @param {string} productId
   * @param {number} qty - units to add (default 1)
   */
  addToCart(productId, qty = 1) {
    if (!productId || qty < 1) return;

    this.cart[productId] = (this.cart[productId] || 0) + qty;
    this.saveCart();
    if (window.GoOrganicBackend) {
      window.GoOrganicBackend.upsertCartItemDb(productId, this.cart[productId]);
    }

    const product = this._findProduct(productId);
    const name = product ? product.name : 'Item';
    this.toast(`${name} added to cart`, 'success');
  },

  /**
   * Remove a product from the cart entirely.
   * @param {string} productId
   */
  removeFromCart(productId) {
    if (!this.cart[productId]) return;
    delete this.cart[productId];
    this.saveCart();
    if (window.GoOrganicBackend) {
      window.GoOrganicBackend.removeCartItemDb(productId);
    }

    const product = this._findProduct(productId);
    const name = product ? product.name : 'Item';
    this.toast(`${name} removed from cart`, 'info');
  },

  /**
   * Set the quantity of a cart item directly.
   * Removes the item if qty ≤ 0.
   * @param {string} productId
   * @param {number} qty
   */
  updateQty(productId, qty) {
    if (qty <= 0) {
      this.removeFromCart(productId);
      return;
    }
    this.cart[productId] = qty;
    this.saveCart();
    if (window.GoOrganicBackend) {
      window.GoOrganicBackend.upsertCartItemDb(productId, qty);
    }
  },

  /* ── Wishlist actions ───────────────────────────────── */

  /**
   * Toggle a product in/out of the wishlist.
   * @param {string} productId
   * @returns {boolean} true if the product is now in the wishlist
   */
  toggleWishlist(productId) {
    const idx = this.wishlist.indexOf(productId);
    if (idx === -1) {
      this.wishlist.push(productId);
      this.saveWishlist();
      if (window.GoOrganicBackend) {
        window.GoOrganicBackend.addWishlistDb(productId);
      }
      const product = this._findProduct(productId);
      this.toast(`${product ? product.name : 'Item'} added to wishlist`, 'success');
      return true;
    } else {
      this.wishlist.splice(idx, 1);
      this.saveWishlist();
      if (window.GoOrganicBackend) {
        window.GoOrganicBackend.removeWishlistDb(productId);
      }
      const product = this._findProduct(productId);
      this.toast(`${product ? product.name : 'Item'} removed from wishlist`, 'info');
      return false;
    }
  },

  /**
   * Check if a product is in the wishlist.
   * @param {string} productId
   * @returns {boolean}
   */
  isInWishlist(productId) {
    return this.wishlist.includes(productId);
  },

  /* ── Cart totals ────────────────────────────────────── */

  /**
   * Total number of units across all cart items.
   * @returns {number}
   */
  getCartCount() {
    return Object.values(this.cart).reduce((sum, qty) => sum + qty, 0);
  },

  /**
   * Total monetary value of the cart in INR.
   * @returns {number}
   */
  getCartTotal() {
    return Object.entries(this.cart).reduce((sum, [id, qty]) => {
      const product = this._findProduct(id);
      return sum + (product ? product.price * qty : 0);
    }, 0);
  },

  /* ── Filtering & search ─────────────────────────────── */

  getCategoryScopeIds(catId) {
    const scope = new Set();
    if (!catId) return scope;
    const queue = [String(catId)];
    while (queue.length) {
      const curr = queue.shift();
      if (!curr || scope.has(curr)) continue;
      scope.add(curr);
      for (const c of GOORGANIC_CATEGORIES) {
        if (c && c.parentId === curr && !scope.has(c.id)) {
          queue.push(c.id);
        }
      }
    }
    return scope;
  },

  /**
   * Return a filtered & sorted slice of GOORGANIC_PRODUCTS
   * according to the current this.filters state.
   * @returns {Array}
   */
  getFilteredProducts() {
    let results = [...GOORGANIC_PRODUCTS];
    const f = this.filters;

    // Category filter (expands parent categories to include child subcategories)
    if (f.categories && f.categories.length > 0) {
      const expanded = new Set();
      for (const cid of f.categories) {
        this.getCategoryScopeIds(cid).forEach(id => expanded.add(id));
      }
      results = results.filter(p => expanded.has(p.categoryId));
    }

    // Price range filter
    results = results.filter(p => p.price >= f.priceMin && p.price <= f.priceMax);

    // Free-text smart search (tokenized relevance across name, category, unit, tag, desc/local name)
    const hasSearch = Boolean(f.search && f.search.trim() !== '');
    if (hasSearch) {
      if (window.GoOrganicSearch) {
        results = window.GoOrganicSearch.searchProducts(results, f.search);
      } else {
        const q = f.search.trim().toLowerCase();
        results = results.filter(p =>
          p.name.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          (p.tag || '').toLowerCase().includes(q) ||
          (p.unit || '').toLowerCase().includes(q) ||
          p.desc.toLowerCase().includes(q)
        );
      }
    }

    if (f.inStock) results = results.filter(p => p.inStock !== false);
    if (f.discounted) results = results.filter(p => p.originalPrice && p.originalPrice > p.price);
    if (f.isNew) results = results.filter(p => p.isNew);
    if (f.traditional) results = results.filter(p => p.isTraditional);
    if (f.featured) results = results.filter(p => p.isFeatured);
    if (f.bestseller) results = results.filter(p => p.isBestseller);

    if (f.brands && f.brands.length > 0) {
      results = results.filter(p => {
        const tag = String(p.tag || '').toLowerCase();
        const cat = String(p.categoryId || '').toLowerCase();
        const name = String(p.name || '').toLowerCase();
        const isPrakruthivanam = tag.includes('prakruthivanam') || cat.includes('prakruthivanam') || name.includes('prakruthivanam');
        const isAnnai = tag.includes('annaiaravindh') || cat.includes('annai-aravindh') || name.includes('annai aravindh');
        const brandKey = isPrakruthivanam ? 'prakruthivanam' : (isAnnai ? 'annai-aravindh' : 'goorganic');
        return f.brands.includes(brandKey);
      });
    }

    if (f.unitTypes && f.unitTypes.length > 0) {
      results = results.filter(p => {
        const u = String(p.unit || '').toLowerCase();
        const isKg = /\bkg\b/.test(u);
        const isG = !isKg && /\d+\s*(?:g|gm|gms)\b/.test(u);
        const isLiquid = /\b(?:ml|l|ltr|litre|liter)\b/.test(u);
        const isPack = !isKg && !isG && !isLiquid;
        return (
          (f.unitTypes.includes('g') && isG) ||
          (f.unitTypes.includes('kg') && isKg) ||
          (f.unitTypes.includes('liquid') && isLiquid) ||
          (f.unitTypes.includes('pack') && isPack)
        );
      });
    }

    // Sorting (keep search relevance ranking when sort is default)
    switch (f.sort) {
      case 'price-asc':
        results.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        results.sort((a, b) => b.price - a.price);
        break;
      case 'discount-desc':
        results.sort((a, b) => {
          const pctA = a.originalPrice && a.originalPrice > a.price ? (a.originalPrice - a.price) / a.originalPrice : 0;
          const pctB = b.originalPrice && b.originalPrice > b.price ? (b.originalPrice - b.price) / b.originalPrice : 0;
          return pctB - pctA;
        });
        break;
      case 'name-asc':
        results.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'newest':
      case 'new':
        results = results.filter(p => p.isNew).concat(results.filter(p => !p.isNew));
        break;
      default:
        if (!hasSearch) {
          results.sort((a, b) => {
            const ao = a.sortOrder != null ? a.sortOrder : Number.MAX_SAFE_INTEGER;
            const bo = b.sortOrder != null ? b.sortOrder : Number.MAX_SAFE_INTEGER;
            if (ao !== bo) return ao - bo;
            const scoreA = (a.isFeatured ? 2 : 0) + (a.isBestseller ? 1 : 0);
            const scoreB = (b.isFeatured ? 2 : 0) + (b.isBestseller ? 1 : 0);
            return scoreB - scoreA;
          });
        }
    }

    return results;
  },

  /* ── Navigation ─────────────────────────────────────── */

  /**
   * Switch the visible SPA view.
   * Hides all `.view` elements and shows the one with id="view-{viewName}".
   * Also updates nav active states.
   * @param {string} viewName  e.g. 'home', 'shop', 'cart', 'wishlist', 'history', 'help', 'track', 'profile'
   */
  navigate(viewName) {
    // Hide all views
    document.querySelectorAll('.view').forEach(el => el.classList.remove('active'));

    // Show target view
    const target = document.getElementById(`view-${viewName}`);
    if (target) {
      target.classList.add('active');
    } else {
      console.warn(`[GoOrganic] View not found: view-${viewName}`);
    }

    // Update nav active state
    document.querySelectorAll('[data-nav]').forEach(link => {
      link.classList.toggle('active', link.dataset.nav === viewName);
    });

    this.activeView = viewName;

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  /* ── Auth ───────────────────────────────────────────── */

  /**
   * Log the user out:
   *   1. Remove user from sessionStorage.
   *   2. Clear in-memory state.
   *   3. Redirect to login page.
   */
  async logout() {
    try {
      if (window.GoOrganicBackend) {
        await window.GoOrganicBackend.signOutSession();
      }
    } catch {
      // Ignore network errors on signout
    }
    localStorage.removeItem('goorganic-user');
    sessionStorage.removeItem('goorganic_user');
    this.currentUser = null;
    this.toast('You have been signed out. See you soon!', 'info');
    setTimeout(() => {
      window.location.href = '/#login';
    }, 600);
  },

  /* ── Formatting helpers ─────────────────────────────── */

  /**
   * Format a number as an Indian-locale currency string.
   * @param {number} n
   * @returns {string}  e.g. '₹1,23,456'
   */
  money(n) {
    return '₹' + Number(n).toLocaleString('en-IN');
  },

  /**
   * Display a toast notification.
   * Delegates to the ToastSystem singleton.
   * @param {string} msg
   * @param {string} type  - 'success' | 'error' | 'info'
   */
  toast(msg, type = 'success') {
    ToastSystem.show(msg, type);
  },

  /* ── Private helpers ────────────────────────────────── */

  /**
   * Look up a product by id in GOORGANIC_PRODUCTS.
   * @param {string} id
   * @returns {Object|undefined}
   */
  _findProduct(id) {
    return GOORGANIC_PRODUCTS.find(p => p.id === id);
  },

  /**
   * Sync all cart-count badges in the page.
   * Looks for elements with [data-cart-count] attribute.
   */
  _syncCounters() {
    const count = this.getCartCount();
    document.querySelectorAll('[data-cart-count], #cartCountBadge, .cart-count-badge').forEach(el => {
      el.textContent = count;
      // Hide badge for ALL badge elements when count is 0
      el.style.display = count > 0 ? 'inline-flex' : 'none';
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('goorganic:cart-updated', { detail: { count } }));
    }
  },

  /**
   * Update all wishlist-heart icons to reflect current wishlist state.
   * Looks for elements with [data-wishlist-btn] / [data-wish-id] attributes.
   */
  _updateWishlistUI() {
    document.querySelectorAll('[data-wishlist-btn]').forEach(btn => {
      const id = btn.dataset.wishlistBtn;
      btn.classList.toggle('is-wishlisted', this.isInWishlist(id));
      btn.classList.toggle('active', this.isInWishlist(id));
      btn.setAttribute('aria-pressed', this.isInWishlist(id));
    });

    document.querySelectorAll('[data-wish-id]').forEach(btn => {
      const id = btn.dataset.wishId;
      btn.classList.toggle('wishlisted', this.isInWishlist(id));
      btn.classList.toggle('active', this.isInWishlist(id));
      btn.setAttribute('aria-pressed', this.isInWishlist(id));
    });

    document.querySelectorAll('[data-wishlist-count], #wishlistNavBadge').forEach(el => {
      el.textContent = this.wishlist.length;
      el.style.display = this.wishlist.length > 0 ? 'inline-flex' : 'none';
    });
  }
};

/* ============================================================
   Auto-init when DOM is ready.
   External scripts may also call ShopApp.init() manually.
   ============================================================ */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => ShopApp.init());
} else {
  ShopApp.init();
}
