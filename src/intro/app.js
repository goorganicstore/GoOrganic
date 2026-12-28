// GoOrganic Core Application Logic

let currentUser = JSON.parse(localStorage.getItem('goorganic-user') || 'null');
let cart = JSON.parse(localStorage.getItem('goorganic-cart') || '{}');
let wishlist = JSON.parse(localStorage.getItem('goorganic-wishlist') || '[]');
let authMode = 'signin', heroIndex = 0, heroTimer;
const uiIcon = (name, size, cls) => (window.GoOrganicIcons ? window.GoOrganicIcons.svg(name, size, cls) : '');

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

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const money = n => '₹' + Number(n).toLocaleString('en-IN');

function toast(msg) {
  let t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2300);
}

function syncIntroCartButtons() {
  document.querySelectorAll('[data-add]').forEach(btn => {
    const id = btn.dataset.add;
    const qty = Number(cart[id] || 0);
    btn.classList.toggle('is-added', qty > 0);
    if (btn.classList.contains('detail-add')) {
      const p = products.find(x => x.id === id);
      if (p) {
        btn.textContent = qty > 0
          ? `✓ In cart (${qty}) · Add more · ${money(p.price)} ↗`
          : `Add to cart · ${money(p.price)} ↗`;
      }
    } else if (btn.classList.contains('mini-add-btn')) {
      btn.textContent = qty > 0 ? `✓ In cart (${qty}) · +1` : '+ Move to cart';
    } else {
      btn.textContent = qty > 0 ? `✓ Added (${qty}) · +` : '+ ADD';
    }
  });
}

function saveCart() {
  localStorage.setItem('goorganic-cart', JSON.stringify(cart));
  renderCartCount();
  syncIntroCartButtons();
}

function saveWishlist() {
  localStorage.setItem('goorganic-wishlist', JSON.stringify(wishlist));
  renderWishlistCount();
}

function countCart() {
  return Object.values(cart).reduce((a, b) => a + b, 0);
}

function countWishlist() {
  return wishlist.length;
}

function renderWishlistCount() {
  let c = countWishlist();
  let cnt = $('#wishlistCount');
  if (cnt) cnt.textContent = c;
  let dcnt = $('#drawerWishlistCount');
  if (dcnt) dcnt.textContent = '(' + c + ')';
}

function renderCartCount() {
  let c = countCart();
  let cnt = $('#cartCount');
  if (cnt) cnt.textContent = c;
  let dcnt = $('#drawerCount');
  if (dcnt) dcnt.textContent = '(' + c + ')';
}

function toggleWishlist(id) {
  if (!currentUser) {
    location.hash = '#login';
    toast('Please log in to access your wishlist');
    return;
  }
  let idx = wishlist.indexOf(id);
  if (idx > -1) {
    wishlist.splice(idx, 1);
    if (window.GoOrganicBackend) window.GoOrganicBackend.removeWishlistDb(id);
    toast('Removed from wishlist');
  } else {
    wishlist.push(id);
    if (window.GoOrganicBackend) window.GoOrganicBackend.addWishlistDb(id);
    toast('Saved to wishlist');
  }
  saveWishlist();
  renderProducts();
  renderWishlist();
}

function enterShopApp(extraHash) {
  const hash = extraHash || '#home';
  window.location.href = '/home' + hash;
}

function categoryMarkup(c) {
  const shopHref = currentUser ? '/home#shop' : '#login';
  return `<article class="category-card" data-intro-category="${esc(c[0])}">
    <div class="category-card-thumb">
      <div class="thumb-circle-decor"></div>
      <img src="${esc(safeImgUrl(c[2]))}" alt="${esc(c[0])}" loading="lazy">
    </div>
    <div class="category-card-body">
      <h3>${esc(c[0])}</h3>
      <a href="${shopHref}" class="category-cta-link shop-now-btn" data-category="${esc(c[0])}" onclick="event.stopPropagation()">Shop Now <span>↗</span></a>
    </div>
  </article>`;
}

function productMarkup(p, isShop = false) {
  const imgSrc = esc(safeImgUrl(p.img));
  if (!currentUser) {
    // Guest view: previews product with Login to Shop button; no wishlist or cart
    return `<article class="product-card">
      <div class="product-image">
        <img src="${imgSrc}" alt="${esc(p.name)}" loading="lazy">
        ${p.tag ? `<span class="product-tag">${esc(p.tag)}</span>` : ''}
      </div>
      <div class="product-info">
        <small>${esc(p.category.toUpperCase())}${p.unit ? ` · ${esc(p.unit.toUpperCase())}` : ''}</small>
        <h3>${esc(p.name)}</h3>
        <div class="product-buy">
          <b>${money(p.price)}</b>
          <a class="add-btn login-btn-card" href="#login">LOGIN ↗</a>
        </div>
      </div>
    </article>`;
  }

  // Registered user view: allows full Add to Cart, Wishlist & Detailed View
  let inWish = wishlist.includes(p.id);
  return `<article class="product-card">
    <div class="product-image" onclick="showProductDetails('${esc(p.id)}')" style="cursor:pointer" title="Click for detailed description">
      <img src="${imgSrc}" alt="${esc(p.name)}" loading="lazy">
      ${p.tag ? `<span class="product-tag">${esc(p.tag)}</span>` : ''}
      <button class="wishlist-toggle-icon ${inWish ? 'active' : ''}" onclick="event.stopPropagation(); toggleWishlist('${esc(p.id)}')" title="${inWish ? 'Remove from wishlist' : 'Add to wishlist'}">
        ${uiIcon('heart', 15)}
      </button>
    </div>
    <div class="product-info">
      <small>${esc(p.category.toUpperCase())}${p.unit ? ` · ${esc(p.unit.toUpperCase())}` : ''}</small>
      <h3 onclick="showProductDetails('${esc(p.id)}')" style="cursor:pointer">${esc(p.name)}</h3>
      <div class="product-buy">
        <b>${money(p.price)}</b>
        <div class="shop-card-btns">
          <button class="detail-btn" onclick="showProductDetails('${esc(p.id)}')" title="Details">${uiIcon('info', 15)}</button>
          <button class="add-btn${Number(cart[p.id] || 0) > 0 ? ' is-added' : ''}" data-add="${esc(p.id)}">${Number(cart[p.id] || 0) > 0 ? `✓ Added (${cart[p.id]}) · +` : '+ ADD'}</button>
        </div>
      </div>
    </div>
  </article>`;
}

function showProductDetails(id) {
  if (!currentUser) {
    location.hash = '#login';
    toast('Please sign in to view full product details');
    return;
  }
  let p = products.find(x => x.id === id);
  if (!p) return;
  let inWish = wishlist.includes(p.id);
  $('#productModalBody').innerHTML = `
    <div class="product-detail-layout">
      <img src="${p.img}" alt="${p.name}" class="product-detail-img">
      <div class="product-detail-copy">
        <span class="product-tag">${p.tag}</span>
        <small class="detail-cat">${p.category.toUpperCase()} · ${p.unit.toUpperCase()}</small>
        <h2>${p.name}</h2>
        <b class="detail-price">${money(p.price)}</b>
        <p class="detail-description">${p.desc}</p>
        <div class="detail-highlights">
          <div>${uiIcon('check', 15)} Grown without chemical pesticides</div>
          <div>${uiIcon('check', 15)} Direct farmer sourcing</div>
          <div>${uiIcon('check', 15)} Anna Nagar store fresh stock</div>
        </div>
        <div class="detail-actions-row">
          <button class="primary-btn detail-add${Number(cart[p.id] || 0) > 0 ? ' is-added' : ''}" data-add="${p.id}">${Number(cart[p.id] || 0) > 0 ? `✓ In cart (${cart[p.id]}) · Add more · ${money(p.price)} ↗` : `Add to cart · ${money(p.price)} ↗`}</button>
          <button class="wishlist-action-btn ${inWish ? 'active' : ''}" onclick="toggleWishlist('${p.id}'); showProductDetails('${p.id}')">
            ${uiIcon('heart', 15)} ${inWish ? 'Saved in Wishlist' : 'Save to Wishlist'}
          </button>
        </div>
      </div>
    </div>
  `;
  showModal('#productModal');
}

function renderProducts() {
  const track = $('#productTrack');
  const prev = $('#productPrev');
  const next = $('#productNext');
  if (track) {
    track.innerHTML = products.length
      ? products.slice(0, 6).map(p => productMarkup(p, false)).join('')
      : '<p class="empty-note" style="color:rgba(255,255,255,0.85);text-align:center;width:100%;padding:24px 0;">No products available yet.</p>';
  }
  if (prev) prev.hidden = !products.length;
  if (next) next.hidden = !products.length;
  if (currentUser) {
    const shopGrid = $('#shopGrid');
    const catFilter = $('#categoryFilter');
    if (shopGrid) {
      shopGrid.innerHTML = products.length
        ? products.map(p => productMarkup(p, true)).join('')
        : '<p class="no-products">No products available yet.</p>';
    }
    if (catFilter) {
      catFilter.innerHTML = '<option value="all">All collections</option>' + categories.map(c => `<option>${c[0]}</option>`).join('');
    }
  }
}

function renderCategories() {
  const track = $('#categoryTrack');
  const prev = $('#catPrev');
  const next = $('#catNext');
  const hint = $('.track-hint');
  if (!track) return;
  if (!categories.length) {
    track.innerHTML = '<p class="empty-note" style="color:rgba(255,255,255,0.85);text-align:center;width:100%;padding:24px 0;">No categories available yet.</p>';
    if (prev) prev.hidden = true;
    if (next) next.hidden = true;
    if (hint) hint.hidden = true;
    return;
  }
  if (prev) prev.hidden = false;
  if (next) next.hidden = false;
  if (hint) hint.hidden = false;
  track.innerHTML = categories.map(categoryMarkup).join('');
}

function renderWishlist() {
  let items = wishlist.map(id => products.find(p => p.id === id)).filter(Boolean);
  let el = $('#wishlistItems');
  if (!el) return;
  el.innerHTML = items.length ? items.map(p => `
    <div class="cart-row wishlist-row">
      <img src="${p.img}" alt="${p.name}" onclick="showProductDetails('${p.id}')" style="cursor:pointer">
      <div style="flex:1">
        <h4 onclick="showProductDetails('${p.id}')" style="cursor:pointer">${p.name}</h4>
        <small>${money(p.price)} · ${p.unit}</small>
        <div style="margin-top:6px; display:flex; gap:8px;">
          <button class="mini-add-btn" data-add="${p.id}">+ Move to cart</button>
          <button class="mini-remove-btn" onclick="toggleWishlist('${p.id}')">Remove</button>
        </div>
      </div>
      <strong>${money(p.price)}</strong>
    </div>`).join('') : '<p class="cart-empty">Your wishlist is empty. Browse products and tap the heart icon to save favourites.</p>';
  renderWishlistCount();
}

function renderCart() {
  let items = Object.entries(cart).filter(([id, q]) => q > 0).map(([id, q]) => ({ p: products.find(p => p.id === id), q })).filter(x => x.p);
  $('#cartItems').innerHTML = items.length ? items.map(({ p, q }) => `
    <div class="cart-row">
      <img src="${p.img}" alt="">
      <div>
        <h4>${p.name}</h4>
        <small>${money(p.price)} · ${p.unit}</small>
        <div class="qty">
          <button data-qty="${p.id}" data-delta="-1">−</button>
          <span>${q}</span>
          <button data-qty="${p.id}" data-delta="1">+</button>
        </div>
      </div>
      <strong>${money(p.price * q)}</strong>
    </div>`).join('') : '<p class="cart-empty">Your cart is empty. Add wholesome organic staples to get started.</p>';

  let total = items.reduce((s, x) => s + x.p.price * x.q, 0);
  $('#cartSubtotal').textContent = money(total);
  $('#checkoutTotal').textContent = money(total);
  renderCartCount();
}

function openWishlist() {
  if (!currentUser) {
    location.hash = '#login';
    toast('Please sign in to view your wishlist');
    return;
  }
  closeCart();
  $('#wishlistDrawer').classList.add('open');
  $('#scrim').classList.add('show');
  $('#wishlistDrawer').setAttribute('aria-hidden', 'false');
  renderWishlist();
}

function closeWishlist() {
  let wd = $('#wishlistDrawer');
  if (wd) {
    wd.classList.remove('open');
    wd.setAttribute('aria-hidden', 'true');
  }
  if (!$('#cartDrawer')?.classList.contains('open')) {
    $('#scrim').classList.remove('show');
  }
}

function openCart() {
  if (!currentUser) {
    location.hash = '#login';
    toast('Please sign in to view your cart');
    return;
  }
  closeWishlist();
  $('#cartDrawer').classList.add('open');
  $('#scrim').classList.add('show');
  $('#cartDrawer').setAttribute('aria-hidden', 'false');
  renderCart();
}

function closeCart() {
  $('#cartDrawer').classList.remove('open');
  $('#cartDrawer').setAttribute('aria-hidden', 'true');
  if (!$('#wishlistDrawer')?.classList.contains('open')) {
    $('#scrim').classList.remove('show');
  }
}

function addProduct(id) {
  if (!currentUser) {
    location.hash = '#login';
    toast('Please sign in to add products to your cart');
    return;
  }
  cart[id] = (cart[id] || 0) + 1;
  saveCart();
  if (window.GoOrganicBackend) window.GoOrganicBackend.upsertCartItemDb(id, cart[id]);
  renderCart();
  toast('Added to your cart');
}

function setHero(i) {
  const slides = $$('.hero-slide-pane');
  const n = slides.length || 3;
  heroIndex = ((i % n) + n) % n;
  // Update Background Slides
  $$('.hero-bg-slide').forEach((e, idx) => e.classList.toggle('active', idx === heroIndex));
  // Update Text Panes
  $$('.hero-slide-pane').forEach((e, idx) => e.classList.toggle('active', idx === heroIndex));
  // Update Slide Counter
  let counter = $('#heroSlideCounter');
  if (counter) {
    const cur = String(heroIndex + 1).padStart(2, '0');
    const tot = String(n).padStart(2, '0');
    counter.textContent = `${cur} / ${tot}`;
  }
}

function startHero() {
  clearInterval(heroTimer);
  heroTimer = setInterval(() => setHero(heroIndex + 1), 3000);
}

function updateNavHighlight(targetId) {
  $$('.nav-link').forEach(a => {
    let href = a.getAttribute('href');
    a.classList.toggle('active', href === targetId);
  });
}

function route() {
  let hash = location.hash || '#home';

  // Vercel rewrites /login and /signup onto this page without a hash.
  const prettyPath = (location.pathname || '/').replace(/\/index\.html$/, '').replace(/\/$/, '') || '/';
  if (!location.hash && (prettyPath === '/login' || prettyPath === '/signup')) {
    location.hash = prettyPath === '/signup' ? '#signup' : '#login';
    return;
  }

  // Smooth scroll within home page sections
  if (hash === '#about' || hash === '#categories' || hash === '#journal' || hash === '#contact' || hash === '#featured' || hash === '#home') {
    $('#homeView').hidden = false;
    $('#authView').hidden = true;
    $('#shopView').hidden = true;
    document.body.classList.remove('auth-mode');
    updateNavHighlight(hash);
    closeCart();
    closeWishlist();
    startHero();

    if (hash !== '#home') {
      let el = $(hash);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return;
  }

  let auth = hash === '#login' || hash === '#signup';
  let shop = hash === '#shop';

  // Logged-in shopping lives on home.html — never keep the intro-page shop shell
  if (shop) {
    if (!currentUser) {
      location.hash = '#login';
      toast('Please log in to access the organic shop');
      return;
    }
    enterShopApp('#home');
    return;
  }

  $('#homeView').hidden = auth;
  $('#authView').hidden = !auth;
  $('#shopView').hidden = true;
  document.body.classList.toggle('auth-mode', auth);

  if (auth) {
    clearInterval(heroTimer);
    setAuthMode(hash === '#signup' ? 'signup' : (authMode === 'recovery' ? 'recovery' : 'signin'));
  } else {
    startHero();
  }

  updateNavHighlight(hash);
  closeCart();
  closeWishlist();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderShop() {
  let rawTerm = ($('#productSearch')?.value || '').trim();
  let cat = $('#categoryFilter')?.value || 'all';
  let base = cat === 'all' ? products : products.filter(p => p.category === cat);
  let list = rawTerm
    ? (window.GoOrganicSearch
        ? window.GoOrganicSearch.searchProducts(base, rawTerm)
        : base.filter(p => (`${p.name} ${p.category} ${p.unit || ''} ${p.desc || ''}`).toLowerCase().includes(rawTerm.toLowerCase())))
    : base;
  $('#shopGrid').innerHTML = list.length ? list.map(p => productMarkup(p, true)).join('') : '<p class="no-products">No organic products match your search.</p>';
}

function isLocalHostEnv() {
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

function syncDevLoginFields() {
  const emailVal = ($('#authEmail')?.value || '').trim().toLowerCase();
  const isDevTrigger = isLocalHostEnv() && emailVal === 'dev';
  const passEl = $('#authPassword');
  const nameEl = $('#authName');
  const phoneEl = $('#authPhone');
  const msgEl = $('#authMessage');

  if (passEl) {
    passEl.required = !isDevTrigger;
    if (isDevTrigger) passEl.removeAttribute('minlength');
    else passEl.setAttribute('minlength', '6');
  }
  if (nameEl) nameEl.required = !isDevTrigger && authMode === 'signup';
  if (phoneEl) phoneEl.required = !isDevTrigger && authMode === 'signup';
  if (msgEl && (isDevTrigger || msgEl.dataset.devHint === '1')) {
    msgEl.textContent = isDevTrigger ? 'Local dev login active — password & account not required.' : '';
    msgEl.dataset.devHint = isDevTrigger ? '1' : '';
  }
}

function setAuthMode(mode) {
  authMode = mode;
  let signup = mode === 'signup';
  let recovery = mode === 'recovery';
  $('#signInTab').classList.toggle('selected', !signup && !recovery);
  $('#signUpTab').classList.toggle('selected', signup);
  $('#authTitle').innerHTML = recovery
    ? 'Reset <em>Password.</em>'
    : (signup ? 'Grow With <em>Us.</em>' : 'Back to <em>Roots.</em>');
  $('#authSub').textContent = recovery
    ? 'Choose a new password (at least 6 characters) for your GoOrganic account.'
    : (signup ? 'Create an account to make thoughtful shopping easier.' : 'Sign in to continue your journey with GoOrganic.');
  $('#nameLabel').hidden = !signup;
  $('#phoneLabel').hidden = !signup;
  const emailLabel = $('#authEmail')?.closest('label');
  const idLabelText = $('#identifierLabelText');
  if (emailLabel) emailLabel.hidden = recovery;
  const emailEl = $('#authEmail');
  if (emailEl) {
    emailEl.required = !recovery;
    if (signup) {
      if (idLabelText) idLabelText.textContent = 'Email address';
      emailEl.setAttribute('inputmode', 'email');
      emailEl.setAttribute('autocomplete', 'email');
      emailEl.setAttribute('placeholder', 'you@example.com');
    } else if (!recovery) {
      if (idLabelText) idLabelText.textContent = 'Email or mobile number';
      emailEl.setAttribute('inputmode', 'text');
      emailEl.setAttribute('autocomplete', 'username');
      emailEl.setAttribute('placeholder', isLocalHostEnv() ? 'you@example.com, 9876543210, or dev' : 'you@example.com or 9876543210');
    }
  }
  const forgotBtn = $('#forgotPasswordBtn');
  if (forgotBtn) forgotBtn.hidden = signup || recovery;
  $('#authSubmit').innerHTML = recovery
    ? 'Save new password <span>↗</span>'
    : (signup ? 'Create account <span>↗</span>' : 'Sign in <span>↗</span>');
  $('#authMessage').textContent = '';
  syncDevLoginFields();
}

function showModal(id) { $(id).classList.add('show'); }
function hideModal(id) { $(id).classList.remove('show'); }

// Init
renderCategories();
renderProducts();
renderCartCount();
renderWishlistCount();
startHero();

// Hero Navigation & Controls
let heroPrevBtn = $('#heroPrev');
if (heroPrevBtn) heroPrevBtn.onclick = () => { setHero(heroIndex - 1); startHero(); };
let heroNextBtn = $('#heroNext');
if (heroNextBtn) heroNextBtn.onclick = () => { setHero(heroIndex + 1); startHero(); };

// Pause hero on hover
let heroSec = $('#hero');
if (heroSec) {
  heroSec.addEventListener('mouseenter', () => clearInterval(heroTimer));
  heroSec.addEventListener('mouseleave', () => startHero());
}

// Featured Carousel
if ($('#productPrev')) $('#productPrev').onclick = () => $('#productTrack').scrollBy({ left: -500, behavior: 'smooth' });
if ($('#productNext')) $('#productNext').onclick = () => $('#productTrack').scrollBy({ left: 500, behavior: 'smooth' });

// Categories Carousel Arrow Navigation
if ($('#catPrev')) $('#catPrev').onclick = () => $('#categoryTrack').scrollBy({ left: -220, behavior: 'smooth' });
if ($('#catNext')) $('#catNext').onclick = () => $('#categoryTrack').scrollBy({ left: 220, behavior: 'smooth' });

// Back to Top Button
let backToTopBtn = $('.back-to-top');
if (backToTopBtn) {
  backToTopBtn.onclick = (e) => {
    e.preventDefault();
    if (location.hash && location.hash !== '#home') {
      location.hash = '#home';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
}

// Responsive Overflow-Aware Side Panel Menu
(function initIntroSideNav() {
  const header = $('#siteHeader') || $('.site-header');
  const nav = $('#mainNav');
  const toggleBtn = $('#mobileMenu');
  const closeBtn = $('#introNavClose');
  const backdrop = $('#introNavBackdrop');
  if (!header || !nav || !toggleBtn) return;

  let cachedNavWidth = 0;

  function setDrawerOpen(open) {
    nav.classList.toggle('open', open);
    toggleBtn.setAttribute('aria-expanded', String(open));
    if (backdrop) {
      backdrop.hidden = !open;
      backdrop.classList.toggle('open', open);
    }
    document.body.style.overflow = open ? 'hidden' : '';
  }

  function syncNavFit() {
    const wasCollapsed = document.body.classList.contains('intro-nav-collapsed');
    const wasOpen = nav.classList.contains('open');
    if (wasCollapsed && !cachedNavWidth && window.innerWidth > 720) {
      document.body.classList.remove('intro-nav-collapsed');
      nav.classList.remove('open');
    }

    if (!cachedNavWidth && !document.body.classList.contains('intro-nav-collapsed')) {
      const linkTotal = Array.from(nav.querySelectorAll('a.nav-link')).reduce((sum, el) => sum + el.offsetWidth + 32, 0);
      if (linkTotal > 0) cachedNavWidth = linkTotal;
    }

    const brand = header.querySelector('.brand');
    const actions = header.querySelector('.header-actions');
    const padSpace = 64;
    const needed = (brand ? brand.offsetWidth : 120) + (actions ? actions.offsetWidth : 90) + (cachedNavWidth || nav.scrollWidth) + padSpace;
    const shouldCollapse = needed > header.clientWidth || nav.scrollWidth > nav.clientWidth + 2 || window.innerWidth <= 720;

    document.body.classList.toggle('intro-nav-collapsed', shouldCollapse);
    if (!shouldCollapse) {
      setDrawerOpen(false);
    } else if (wasOpen && !nav.classList.contains('open')) {
      nav.classList.add('open');
    }
  }

  toggleBtn.onclick = () => setDrawerOpen(!nav.classList.contains('open'));
  if (closeBtn) closeBtn.onclick = () => setDrawerOpen(false);
  if (backdrop) backdrop.onclick = () => setDrawerOpen(false);

  $$('#mainNav a').forEach(a => a.onclick = (e) => {
    setDrawerOpen(false);
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) {
      e.preventDefault();
      location.hash = href;
      route();
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      setDrawerOpen(false);
    }
  });

  syncNavFit();
  window.addEventListener('resize', syncNavFit);
  window.addEventListener('orientationchange', () => setTimeout(syncNavFit, 80));
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(syncNavFit);
    ro.observe(header);
  }
})();

// Cart Drawer events
let cartOpenBtn = $('#cartOpen');
if (cartOpenBtn) cartOpenBtn.onclick = openCart;
$('#cartClose').onclick = closeCart;

// Wishlist Drawer events
let wishlistOpenBtn = $('#wishlistOpen');
if (wishlistOpenBtn) wishlistOpenBtn.onclick = openWishlist;
let wishlistCloseBtn = $('#wishlistClose');
if (wishlistCloseBtn) wishlistCloseBtn.onclick = closeWishlist;

$('#scrim').onclick = () => { closeCart(); closeWishlist(); hideModal('#productModal'); };
let prodClose = $('#productModalClose');
if (prodClose) prodClose.onclick = () => hideModal('#productModal');

// Global event delegation
document.addEventListener('click', e => {
  let add = e.target.closest('[data-add]');
  if (add) {
    addProduct(add.dataset.add);
    hideModal('#productModal');
  }

  let qty = e.target.closest('[data-qty]');
  if (qty) {
    let id = qty.dataset.qty;
    cart[id] = Math.max(0, (cart[id] || 0) + Number(qty.dataset.delta));
    if (!cart[id]) {
      delete cart[id];
      if (window.GoOrganicBackend) window.GoOrganicBackend.removeCartItemDb(id);
    } else if (window.GoOrganicBackend) {
      window.GoOrganicBackend.upsertCartItemDb(id, cart[id]);
    }
    saveCart();
    renderCart();
  }

  let enterShop = e.target.closest('[data-enter-shop]');
  if (enterShop) {
    e.preventDefault();
    if (currentUser) enterShopApp('#home');
    else {
      location.hash = '#login';
      toast('Please log in to enter the organic store');
    }
    return;
  }

  let introCat = e.target.closest('[data-intro-category]');
  if (introCat) {
    e.preventDefault();
    if (currentUser) {
      enterShopApp('#shop');
    } else {
      location.hash = '#login';
      toast('Please log in to browse ' + introCat.dataset.introCategory);
    }
    return;
  }

  let cat = e.target.closest('[data-category]');
  if (cat) {
    e.preventDefault();
    if (currentUser) {
      enterShopApp('#shop');
    } else {
      location.hash = '#login';
      toast('Please log in to browse ' + cat.dataset.category);
    }
  }
});

// Checkout workflow
$('#checkoutBtn').onclick = () => {
  if (!countCart()) { toast('Your cart is empty'); return; }
  closeCart();
  if (currentUser && currentUser.name) $('#checkoutName').value = currentUser.name;
  if (currentUser && currentUser.phone) $('#checkoutPhone').value = currentUser.phone;
  if (currentUser && currentUser.email) $('#checkoutEmail').value = currentUser.email;
  showModal('#checkoutModal');
};

$('#checkoutClose').onclick = () => hideModal('#checkoutModal');
$('#orderClose').onclick = () => hideModal('#orderModal');
$('#continueShopping').onclick = () => {
  hideModal('#orderModal');
  if (currentUser) enterShopApp('#shop');
  else location.hash = '#login';
};

let introCheckoutCoords = null;
const introGpsBtn = $('#introUseGpsBtn');
if (introGpsBtn) {
  introGpsBtn.addEventListener('click', async () => {
    const statusEl = $('#introLocationStatus');
    const addrEl = $('#checkoutAddress');
    const origText = introGpsBtn.textContent;
    introGpsBtn.disabled = true;
    introGpsBtn.textContent = 'Detecting GPS…';
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.classList.remove('is-error');
      statusEl.textContent = 'Waiting for browser location permission…';
    }
    try {
      const backend = await whenBackendReady();
      const loc = await backend.requestCurrentGpsAddress();
      introCheckoutCoords = { lat: loc.lat, lng: loc.lng };
      if (addrEl) addrEl.value = loc.fullAddress || loc.line1 || `${loc.lat}, ${loc.lng}`;
      if (statusEl) statusEl.textContent = `GPS pinned (${loc.lat}, ${loc.lng}) — review details above.`;
      toast('Delivery location detected via GPS');
    } catch (err) {
      if (err && err.coords) introCheckoutCoords = { lat: err.coords.lat, lng: err.coords.lng };
      if (statusEl) {
        statusEl.classList.add('is-error');
        statusEl.textContent = err.message || 'Could not detect GPS location.';
      }
      toast(err.message || 'Could not detect GPS location');
    } finally {
      introGpsBtn.disabled = false;
      introGpsBtn.textContent = origText;
    }
  });
}

function renderIntroOutcome({ kind, orderId, paymentId, reason }) {
  const isSuccess = kind === 'paid';
  const mascotEl = $('#introOutcomeMascot');
  const badgeEl = $('#introOutcomeBadge');
  const eyebrowEl = $('#introOutcomeEyebrow');
  const titleEl = $('#introOutcomeTitle');
  const msgEl = $('#introOutcomeMsg');
  const porterEl = $('#introPorterPlaceholder');
  const continueBtn = $('#continueShopping');

  if (mascotEl && window.GoOrganicIcons && window.GoOrganicIcons.carrotMascot) {
    mascotEl.innerHTML = window.GoOrganicIcons.carrotMascot(isSuccess ? 'excited' : 'crying', 112);
  }
  if (badgeEl) {
    badgeEl.className = 'payment-outcome-badge ' + (isSuccess ? 'is-paid' : 'is-failed');
    badgeEl.textContent = isSuccess ? 'PAYMENT RECEIVED · PAID' : (kind === 'cancelled' ? 'PAYMENT CANCELLED' : 'PAYMENT UNSUCCESSFUL');
  }
  if (eyebrowEl) eyebrowEl.textContent = isSuccess ? 'ORDER CONFIRMED' : 'PAYMENT NOT COMPLETED';
  if (titleEl) {
    titleEl.innerHTML = isSuccess
      ? 'Yay! <em>Order Confirmed.</em>'
      : 'Oh no — payment<br><em>was not completed.</em>';
  }
  if (msgEl) {
    msgEl.textContent = isSuccess
      ? 'Your online payment succeeded and your order is confirmed.'
      : (reason || 'Your payment was cancelled or unsuccessful. Your cart items are still saved.');
  }
  $('#orderId').textContent = orderId
    ? ('ORDER REFERENCE · ' + orderId + (paymentId ? ' · REF ' + paymentId : ''))
    : 'PAYMENT CANCELLED';
  if (porterEl) porterEl.hidden = !isSuccess;
  if (continueBtn) {
    continueBtn.textContent = isSuccess ? 'Continue shopping ↗' : 'Back to Cart / Retry →';
  }
  showModal('#orderModal');
}

$('#checkoutForm').onsubmit = async e => {
  e.preventDefault();
  if (!countCart()) return;
  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  let created = {};
  let gatewayOrderId = '';
  try {
    const backend = await whenBackendReady();
    const items = Object.entries(cart)
      .filter(([, q]) => q > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
    const name = $('#checkoutName').value.trim();
    const phone = $('#checkoutPhone').value.trim();
    const email = $('#checkoutEmail').value.trim();
    const deliveryAddress = {
      name,
      phone,
      email,
      line1: $('#checkoutAddress').value.trim()
    };
    if (introCheckoutCoords) deliveryAddress.coordinates = introCheckoutCoords;
    const result = await backend.createServerOrder({
      items,
      paymentMethod: 'razorpay',
      idempotencyKey: (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'idemp_' + Date.now(),
      deliveryAddress
    });
    created = result.order || {};
    gatewayOrderId = result.gatewayOrderId || '';
    let verified = null;
    if (result.gatewayConfigured && result.gatewayOrderId && result.razorpayKeyId) {
      verified = await backend.openRazorpayCheckout({
        keyId: result.razorpayKeyId,
        gatewayOrderId: result.gatewayOrderId,
        orderId: created.orderId,
        amountPaise: created.amountPaise,
        name,
        email,
        contact: phone
      });
    } else if (!result.gatewayConfigured) {
      throw new Error('Online payment gateway is not configured on the server.');
    }
    const orderId = created.orderId || '';
    cart = {};
    saveCart();
    await backend.clearCartDb().catch(() => {});
    renderCart();
    hideModal('#checkoutModal');
    renderIntroOutcome({
      kind: 'paid',
      orderId,
      paymentId: verified && verified.paymentId ? verified.paymentId : ''
    });
    e.target.reset();
  } catch (err) {
    if (created && created.orderId) {
      try {
        const backend = await whenBackendReady();
        const checked = await backend.checkOrderPaymentStatus({ orderId: created.orderId, gatewayOrderId });
        if (checked.paymentStatus === 'paid') {
          cart = {};
          saveCart();
          await backend.clearCartDb().catch(() => {});
          renderCart();
          hideModal('#checkoutModal');
          renderIntroOutcome({ kind: 'paid', orderId: checked.orderId, paymentId: checked.gatewayPaymentId || '' });
          e.target.reset();
          return;
        }
      } catch {
        // Show failure state below
      }
    }
    hideModal('#checkoutModal');
    renderIntroOutcome({
      kind: err && err.cancelled ? 'cancelled' : 'failed',
      orderId: created && created.orderId ? created.orderId : '',
      reason: err.message || 'Could not complete payment.'
    });
    toast(err.message || 'Could not place order');
  } finally {
    if (btn) btn.disabled = false;
  }
};

// Auth form handling (Supabase Auth + localhost dev login)
$('#signInTab').onclick = () => setAuthMode('signin');
$('#signUpTab').onclick = () => setAuthMode('signup');
$('#authEmail')?.addEventListener('input', syncDevLoginFields);

$('#authForm').onsubmit = async e => {
  e.preventDefault();
  const msgEl = $('#authMessage');
  const submitBtn = $('#authSubmit');
  const password = $('#authPassword').value;

  if (authMode === 'recovery') {
    if (!password || password.length < 6) {
      const msg = 'Password must be at least 6 characters';
      if (msgEl) msgEl.textContent = msg;
      toast(msg);
      $('#authPassword')?.focus();
      return;
    }
    if (msgEl) msgEl.textContent = '';
    if (submitBtn) submitBtn.disabled = true;
    try {
      const backend = await whenBackendReady();
      currentUser = await backend.updateOwnPassword(password);
      toast('Password updated! Entering store…');
      updateUserHeader();
      setTimeout(() => enterShopApp('#home'), 350);
    } catch (err) {
      const message = err.message || 'Could not update password';
      if (msgEl) msgEl.textContent = message;
      toast(message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
    return;
  }

  const identifier = $('#authEmail').value.trim();
  const name = $('#authName')?.value.trim() || identifier.split('@')[0];
  const phone = $('#authPhone')?.value.trim() || '';
  const isDevLogin = identifier.toLowerCase() === 'dev';

  if (isDevLogin) {
    if (!isLocalHostEnv()) {
      const msg = 'Dev login is only available on localhost.';
      if (msgEl) msgEl.textContent = msg;
      toast(msg);
      return;
    }
    try {
      const backend = await whenBackendReady();
      currentUser = backend.signInDev({ name: $('#authName')?.value });
      toast('Signed in with dev login!');
      updateUserHeader();
      renderCategories();
      renderProducts();
      setTimeout(() => enterShopApp('#home'), 250);
    } catch (err) {
      const message = err.message || 'Dev login failed';
      if (msgEl) msgEl.textContent = message;
      toast(message);
    }
    return;
  }

  const isEmailInput = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
  const identifierDigits = identifier.replace(/\D/g, '');
  const isPhoneInput = !identifier.includes('@') && identifierDigits.length >= 8 && identifierDigits.length <= 15;

  if (authMode === 'signup') {
    if (!name || name.length < 2) {
      const msg = 'Please enter your full name';
      if (msgEl) msgEl.textContent = msg;
      toast(msg);
      $('#authName')?.focus();
      return;
    }
    if (!isEmailInput) {
      const msg = 'Please enter a valid email address';
      if (msgEl) msgEl.textContent = msg;
      toast(msg);
      $('#authEmail')?.focus();
      return;
    }
  } else if (!isEmailInput && !isPhoneInput) {
    const msg = 'Enter a valid email address or 10-digit mobile number';
    if (msgEl) msgEl.textContent = msg;
    toast(msg);
    $('#authEmail')?.focus();
    return;
  }

  if (!password || password.length < 6) {
    const msg = 'Password must be at least 6 characters';
    if (msgEl) msgEl.textContent = msg;
    toast(msg);
    $('#authPassword')?.focus();
    return;
  }

  if (authMode === 'signup') {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      const msg = 'Mobile number is compulsory (enter a valid 10-digit number)';
      if (msgEl) msgEl.textContent = msg;
      toast(msg);
      $('#authPhone')?.focus();
      return;
    }
  }

  if (msgEl) msgEl.textContent = '';
  if (submitBtn) submitBtn.disabled = true;

  try {
    const backend = await whenBackendReady();
    if (authMode === 'signup') {
      const res = await backend.signUpWithEmail({ name, email: identifier, password, phone });
      if (res.alreadyExists) {
        setAuthMode('signin');
        if (msgEl) msgEl.textContent = 'An account with this email already exists. Please sign in or reset your password.';
        toast('Account already exists — please sign in');
        return;
      }
      if (res.requiresEmailConfirmation) {
        setAuthMode('signin');
        if (msgEl) {
          msgEl.innerHTML = '';
          msgEl.appendChild(document.createTextNode('Account created! Check your inbox to confirm your email, then sign in. '));
          const resendBtn = document.createElement('button');
          resendBtn.type = 'button';
          resendBtn.style.cssText = 'background:none;border:0;color:var(--forest);font-weight:700;text-decoration:underline;cursor:pointer;padding:0;';
          resendBtn.textContent = 'Resend confirmation email';
          resendBtn.onclick = async () => {
            resendBtn.disabled = true;
            try {
              await backend.resendSignupConfirmation(identifier);
              toast('Confirmation email resent');
            } catch (resendErr) {
              toast(resendErr.message || 'Could not resend email');
            } finally {
              resendBtn.disabled = false;
            }
          };
          msgEl.appendChild(resendBtn);
        }
        toast('Confirmation email sent — please verify your inbox');
        return;
      }
      currentUser = res.user;
      toast('Account created & signed in!');
    } else {
      currentUser = await backend.signInWithPassword({ identifier, password });
      toast('Signed in successfully!');
    }

    updateUserHeader();
    renderCategories();
    renderProducts();
    setTimeout(() => enterShopApp('#home'), 350);
  } catch (err) {
    const message = err.message || 'Authentication failed';
    if (msgEl) msgEl.textContent = message;
    toast(message);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
};

const googleBtn = $('#googleBtn');
if (googleBtn) {
  googleBtn.hidden = false;
  googleBtn.onclick = async () => {
    const msgEl = $('#authMessage');
    if (msgEl) msgEl.textContent = '';
    googleBtn.disabled = true;
    try {
      const backend = await whenBackendReady();
      await backend.signInWithGoogle({ redirectTo: `${window.location.origin}/` });
    } catch (err) {
      const message = err.message || 'Could not start Google sign-in';
      if (msgEl) msgEl.textContent = message;
      toast(message);
      googleBtn.disabled = false;
    }
  };
}

const forgotBtn = $('#forgotPasswordBtn');
if (forgotBtn) {
  forgotBtn.onclick = async () => {
    const email = ($('#authEmail')?.value || '').trim();
    const msgEl = $('#authMessage');
    if (!email) {
      toast('Enter your email address first');
      $('#authEmail')?.focus();
      return;
    }
    try {
      const backend = await whenBackendReady();
      await backend.requestPasswordRecovery(email);
      const okMsg = `Password reset link sent to ${email}.`;
      if (msgEl) msgEl.textContent = okMsg;
      toast('Password reset email sent');
    } catch (err) {
      const message = err.message || 'Could not send reset email';
      if (msgEl) msgEl.textContent = message;
      toast(message);
    }
  };
}

// Logout handler
async function logoutUser() {
  try {
    const backend = await whenBackendReady();
    await backend.signOutSession();
  } catch {
    localStorage.removeItem('goorganic-user');
  }
  currentUser = null;
  closeWishlist();
  closeCart();
  updateUserHeader();
  renderCategories();
  renderProducts();
  toast('Signed out successfully');
  location.hash = '#home';
}

function updateUserHeader() {
  let loginBtn = $('#loginNavBtn');
  if (loginBtn) {
    if (currentUser) {
      const safeName = esc(currentUser.name.split(' ')[0]);
      loginBtn.innerHTML = `${uiIcon('user', 16)} ${safeName} <span>↗</span>`;
      loginBtn.setAttribute('href', '/home#home');
      loginBtn.title = 'Open shopping home';
      loginBtn.onclick = e => {
        e.preventDefault();
        enterShopApp('#home');
      };
    } else {
      loginBtn.innerHTML = `Login <span>↗</span>`;
      loginBtn.setAttribute('href', '#login');
      loginBtn.title = 'Login';
      loginBtn.onclick = null;
    }
  }

  const featuredCta = $('#featuredShopCta');
  if (featuredCta) {
    if (currentUser) {
      featuredCta.setAttribute('href', '/home#shop');
      featuredCta.innerHTML = 'Enter the store <span>↗</span>';
      featuredCta.onclick = e => {
        e.preventDefault();
        enterShopApp('#shop');
      };
    } else {
      featuredCta.setAttribute('href', '#login');
      featuredCta.innerHTML = 'Login to view all products <span>↗</span>';
      featuredCta.onclick = null;
    }
  }
}

let logoutBtn = $('#logoutBtn');
if (logoutBtn) logoutBtn.onclick = logoutUser;

// Search & filter
let prodSearch = $('#productSearch');
if (prodSearch) prodSearch.oninput = renderShop;
let catFilter = $('#categoryFilter');
if (catFilter) catFilter.onchange = renderShop;

// Newsletter
$('#newsletterForm').onsubmit = async e => {
  e.preventDefault();
  const input = e.target.querySelector('input[type="email"]');
  const email = input ? input.value.trim() : '';
  try {
    const backend = await whenBackendReady();
    await backend.subscribeNewsletter(email);
    toast('Thank you for subscribing! Seasonal harvest news will arrive in your inbox.');
    e.target.reset();
  } catch (err) {
    toast(err.message || 'Could not subscribe right now');
  }
};

// Testimonial Carousel logic
(function initTestimonials() {
  const slides = document.querySelectorAll('.testimonial-slide');
  const prevBtn = document.getElementById('testimonialPrev');
  const nextBtn = document.getElementById('testimonialNext');
  const carousel = document.getElementById('testimonialCarousel');

  if (!slides.length) return;

  let currentIdx = 0;
  let autoTimer = null;

  function showSlide(index) {
    slides.forEach((s, idx) => {
      s.classList.toggle('active', idx === index);
    });
    currentIdx = index;
  }

  function nextSlide() {
    let nextIdx = (currentIdx + 1) % slides.length;
    showSlide(nextIdx);
  }

  function prevSlide() {
    let prevIdx = (currentIdx - 1 + slides.length) % slides.length;
    showSlide(prevIdx);
  }

  if (prevBtn) prevBtn.addEventListener('click', () => {
    prevSlide();
    resetAuto();
  });

  if (nextBtn) nextBtn.addEventListener('click', () => {
    nextSlide();
    resetAuto();
  });

  // Touch and drag swipe support
  let startX = 0;
  let isDragging = false;

  if (carousel) {
    carousel.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      startX = e.clientX;
      isDragging = true;
    });

    carousel.addEventListener('mouseup', e => {
      if (!isDragging) return;
      let diff = e.clientX - startX;
      if (diff < -40) {
        nextSlide();
        resetAuto();
      } else if (diff > 40) {
        prevSlide();
        resetAuto();
      }
      isDragging = false;
    });

    carousel.addEventListener('mouseleave', () => {
      isDragging = false;
    });

    carousel.addEventListener('touchstart', e => {
      startX = e.touches[0].clientX;
    }, { passive: true });

    carousel.addEventListener('touchend', e => {
      let diff = e.changedTouches[0].clientX - startX;
      if (diff < -40) {
        nextSlide();
        resetAuto();
      } else if (diff > 40) {
        prevSlide();
        resetAuto();
      }
    }, { passive: true });
  }

  function startAuto() {
    autoTimer = setInterval(nextSlide, 7000);
  }

  function resetAuto() {
    clearInterval(autoTimer);
    startAuto();
  }

  startAuto();
})();

updateUserHeader();
window.addEventListener('hashchange', route);
route();

// Hydrate live categories, products & Supabase session (including Google OAuth callback) on boot
(async function hydrateIntroFromBackend() {
  try {
    const backend = await whenBackendReady();
    let oauthHandled = false;
    try {
      const oauthRes = await backend.handleOAuthCallback();
      if (oauthRes.handled) {
        if (oauthRes.type === 'recovery') {
          location.hash = '#login';
          setAuthMode('recovery');
          oauthHandled = true;
          toast('Verified! Please enter your new password.');
        } else if (oauthRes.user) {
          currentUser = oauthRes.user;
          oauthHandled = true;
          updateUserHeader();
          const okMsg = oauthRes.type === 'signup' || oauthRes.type === 'email'
            ? 'Email verified! Welcome to GoOrganic.'
            : 'Signed in successfully!';
          toast(okMsg);
          setTimeout(() => enterShopApp('#home'), 350);
        }
      }
    } catch (oauthErr) {
      const msgEl = $('#authMessage');
      if (msgEl) msgEl.textContent = oauthErr.message || 'Google sign-in failed';
      toast(oauthErr.message || 'Google sign-in failed');
      location.hash = '#login';
    }

    const [catalog, token] = await Promise.all([
      backend.fetchPublicCatalog().catch(() => ({ categories: [], products: [] })),
      backend.getValidAccessToken().catch(() => null)
    ]);
    setCatalogData(catalog.categories, catalog.products);
    if (!oauthHandled) {
      if (token) {
        const [profile, dbCart, dbWish] = await Promise.all([
          backend.fetchOwnProfile().catch(() => null),
          backend.fetchCartFromDb().catch(() => null),
          backend.fetchWishlistFromDb().catch(() => null)
        ]);
        if (profile) {
          currentUser = profile;
          updateUserHeader();
        }
        if (backend.syncGuestStateToDb) {
          const synced = await backend.syncGuestStateToDb({
            localCart: cart,
            dbCart,
            localWishlist: wishlist,
            dbWishlist: dbWish
          });
          if (dbCart !== null) {
            cart = synced.cart;
            saveCart();
          }
          if (Array.isArray(dbWish)) {
            wishlist = synced.wishlist;
            saveWishlist();
          }
        } else {
          if (dbCart !== null && typeof dbCart === 'object') {
            cart = dbCart;
            saveCart();
          }
          if (Array.isArray(dbWish)) {
            wishlist = dbWish;
            saveWishlist();
          }
        }
      } else if (currentUser) {
        if (currentUser.isDev && backend.isDevUserActive && backend.isDevUserActive()) {
          updateUserHeader();
        } else {
          // Clear stale local user if Supabase session is gone
          currentUser = null;
          localStorage.removeItem('goorganic-user');
          updateUserHeader();
        }
      }
    }
    renderCategories();
    renderProducts();
    renderCart();
    renderWishlist();
  } catch {
    // Keep clean empty state when backend is unavailable
  }
})();

// Admin Campaign Banner slot
window.GOORGANIC_CONFIG = window.GOORGANIC_CONFIG || { campaign: null };
if (window.GOORGANIC_CONFIG.campaign?.active) {
  let c = window.GOORGANIC_CONFIG.campaign;
  $('#campaignSection').hidden = false;
  $('#campaignTitle').textContent = c.title || 'A season of good things.';
  $('#campaignText').textContent = c.description || '';
  if (c.image) $('.campaign-image').style.backgroundImage = `url("${c.image}")`;
}
