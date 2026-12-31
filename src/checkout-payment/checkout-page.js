import { readCartItems, readCartMap, writeCartMap, clearCart } from '../cart/cart-store.js';
import { createPaymentOrder, openRazorpayCheckout } from './payment-service.js';
import {
  requestCurrentGpsAddress,
  fetchPublicCatalog,
  normalizeIndianPhone,
  fetchOwnProfile,
  updateOwnProfile,
  fetchAddresses,
  createAddress,
  fetchCartFromDb,
  clearCartDb,
  syncGuestStateToDb,
  getValidAccessToken
} from '../shared/lib/supabase-client.js';
import { formatINR } from '../shared/lib/format.js';
import { sanitizeLine, sanitizePhone, escapeHtml } from '../shared/lib/sanitize.js';

/**
 * Standalone checkout page (`/checkout`).
 * Hydrates cart & customer details from Supabase and executes server-priced Razorpay/COD checkout.
 * @param {HTMLElement} root
 */
export async function mountCheckoutPage(root) {
  let items = readCartItems();
  let detectedCoords = null;
  let productMap = new Map();

  root.innerHTML = `
    <header>
      <a class="brand" href="/"><img class="brand-logo-img" src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic"></a>
      <a href="/home#cart">Back to cart</a>
    </header>
    <h1>Checkout</h1>
    <section class="extension-card">
      <p id="checkoutSummaryText">${items.length ? 'Syncing your cart and catalogue with Supabase…' : 'Your cart is empty. Add products from the storefront, then return here.'}</p>
      <ul id="checkoutLines"></ul>
      <div id="checkoutTotals" style="margin:10px 0 18px;font-size:0.95rem;color:#075C35;"></div>
      <form id="checkoutPlaceholder">
        <label>Name<br><input name="name" required maxlength="80" autocomplete="name"></label><br><br>
        <label>Email<br><input name="email" type="email" required maxlength="120" autocomplete="email"></label><br><br>
        <label>Phone<br><input name="phone" required inputmode="tel" autocomplete="tel" placeholder="Enter your phone number"></label><br><br>
        <div id="coPageSavedAddresses" class="co-saved-addresses" hidden style="margin-bottom:10px;"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
          <label for="coPageLine1" style="margin:0;">Address</label>
          <button type="button" class="gps-locate-btn" id="checkoutPageGpsBtn">Use Current GPS Location</button>
        </div>
        <input id="coPageLine1" name="line1" required maxlength="160" autocomplete="street-address">
        <p class="extension-note" id="checkoutPageGpsStatus" style="margin:6px 0 10px;"></p>
        <label>City<br><input id="coPageCity" name="city" required maxlength="60" value="Chennai"></label><br><br>
        <label>Pincode<br><input id="coPagePincode" name="pincode" required pattern="[0-9]{6}" inputmode="numeric"></label><br><br>
        <fieldset style="border:0;padding:0;margin:0 0 14px;">
          <legend style="font-weight:600;margin-bottom:6px;">Payment Method</legend>
          <label style="margin-right:16px;"><input type="radio" name="paymentMethod" value="razorpay" checked> Razorpay (UPI / Card / Net Banking)</label>
          <label><input type="radio" name="paymentMethod" value="cod"> Cash on Delivery</label>
        </fieldset>
        <div class="extension-actions">
          <button class="primary-btn" type="submit">Proceed to Pay</button>
        </div>
      </form>
      <p class="extension-note" id="checkoutResult"></p>
      <p class="extension-note" style="margin-top:12px;">
        By continuing, you agree to our <a href="/terms">Terms &amp; Conditions</a>, <a href="/privacy">Privacy Policy</a>, and <a href="/refunds">Refund &amp; Shipping Policy</a>.
      </p>
    </section>
  `;

  const list = root.querySelector('#checkoutLines');
  const summaryText = root.querySelector('#checkoutSummaryText');
  const totalsEl = root.querySelector('#checkoutTotals');
  const form = root.querySelector('#checkoutPlaceholder');

  const renderLines = () => {
    list.innerHTML = '';
    if (!items.length) {
      if (summaryText) summaryText.textContent = 'Your cart is empty. Add products from the storefront, then return here.';
      if (totalsEl) totalsEl.innerHTML = '';
      return;
    }
    let subtotal = 0;
    let count = 0;
    for (const item of items) {
      const prod = productMap.get(item.productId);
      const label = prod ? `${prod.name}${prod.unit ? ` (${prod.unit})` : ''}` : item.productId;
      const lineTotal = prod ? Number(prod.price) * item.quantity : null;
      if (lineTotal != null) subtotal += lineTotal;
      count += item.quantity;
      const li = document.createElement('li');
      li.textContent = lineTotal != null
        ? `${label} × ${item.quantity} — ${formatINR(lineTotal)}`
        : `${label} × ${item.quantity}`;
      list.appendChild(li);
    }
    if (summaryText) {
      summaryText.textContent = `${count} item(s) ready. Authoritative prices are verified on Supabase at checkout.`;
    }
    if (totalsEl && productMap.size) {
      const deliveryFee = subtotal >= 500 || subtotal <= 0 ? 0 : 50;
      const total = subtotal + deliveryFee;
      totalsEl.innerHTML = `
        Subtotal: <strong>${escapeHtml(formatINR(subtotal))}</strong> &middot;
        Delivery: <strong>${deliveryFee === 0 ? 'Free' : escapeHtml(formatINR(deliveryFee))}</strong> &middot;
        Total: <strong>${escapeHtml(formatINR(total))}</strong>
      `;
    }
  };
  renderLines();

  let loadedProfile = null;
  let savedAddresses = [];

  // Hydrate catalog, DB cart, and user profile/addresses from Supabase
  try {
    const token = await getValidAccessToken().catch(() => null);
    const [catalog, dbCart, profile, addresses] = await Promise.all([
      fetchPublicCatalog().catch(() => ({ products: [] })),
      token ? fetchCartFromDb().catch(() => null) : Promise.resolve(null),
      token ? fetchOwnProfile().catch(() => null) : Promise.resolve(null),
      token ? fetchAddresses().catch(() => []) : Promise.resolve([])
    ]);
    loadedProfile = profile;
    savedAddresses = Array.isArray(addresses) ? addresses.slice(0, 2) : [];
    productMap = new Map((catalog.products || []).map((p) => [p.id, p]));
    if (token && dbCart !== null) {
      const synced = await syncGuestStateToDb({ localCart: readCartMap(), dbCart });
      writeCartMap(synced.cart);
      items = readCartItems();
    }
    const nameInput = form.querySelector('[name="name"]');
    const emailInput = form.querySelector('[name="email"]');
    const phoneInput = form.querySelector('[name="phone"]');
    const line1El = root.querySelector('#coPageLine1');
    const cityEl = root.querySelector('#coPageCity');
    const pinEl = root.querySelector('#coPagePincode');
    const savedWrap = root.querySelector('#coPageSavedAddresses');

    const fillAddressFields = (addr) => {
      if (!addr) {
        if (line1El) line1El.value = '';
        if (pinEl) pinEl.value = '';
        if (phoneInput && loadedProfile && loadedProfile.phone) phoneInput.value = loadedProfile.phone;
        if (nameInput && loadedProfile && loadedProfile.name) nameInput.value = loadedProfile.name;
        return;
      }
      if (line1El && addr.line1) line1El.value = [addr.line1, addr.line2].filter(Boolean).join(', ');
      if (cityEl && addr.city) cityEl.value = addr.city;
      if (pinEl && addr.pincode) pinEl.value = addr.pincode;
      if (phoneInput) phoneInput.value = addr.phone || (loadedProfile && loadedProfile.phone) || phoneInput.value || '';
      if (nameInput) nameInput.value = addr.recipient_name || (loadedProfile && loadedProfile.name) || nameInput.value || '';
    };

    if (profile) {
      if (nameInput && !nameInput.value && profile.name) nameInput.value = profile.name;
      if (emailInput && !emailInput.value && profile.email) emailInput.value = profile.email;
      if (phoneInput && !phoneInput.value && profile.phone) phoneInput.value = profile.phone;
    }

    const defaultAddr = savedAddresses.find((a) => a.is_default) || savedAddresses[0] || null;
    if (defaultAddr) {
      fillAddressFields(defaultAddr);
    }

    if (savedWrap && savedAddresses.length) {
      savedWrap.hidden = false;
      savedWrap.removeAttribute('hidden');
      savedWrap.innerHTML =
        `<span class="co-saved-label">Saved Addresses (${savedAddresses.length}/2):</span>` +
        `<div class="co-saved-chips">` +
          savedAddresses.map((a, idx) => (
            `<button type="button" class="co-addr-chip${(defaultAddr ? a.id === defaultAddr.id : idx === 0) ? ' active' : ''}" data-co-page-addr="${escapeHtml(a.id)}">${escapeHtml(a.label || `Address ${idx + 1}`)}${a.pincode ? ` · ${escapeHtml(a.pincode)}` : ''}</button>`
          )).join('') +
          `<button type="button" class="co-addr-chip" data-co-page-addr="__new__">+ Use different address</button>` +
        `</div>`;
      savedWrap.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-co-page-addr]');
        if (!btn) return;
        const id = btn.getAttribute('data-co-page-addr');
        savedWrap.querySelectorAll('.co-addr-chip').forEach((el) => el.classList.toggle('active', el === btn));
        if (id === '__new__') {
          fillAddressFields(null);
          if (line1El) line1El.focus();
        } else {
          fillAddressFields(savedAddresses.find((a) => a.id === id) || null);
        }
      });
    }
    renderLines();
  } catch {
    // Non-fatal; renderLines already populated local items
  }

  const result = root.querySelector('#checkoutResult');
  const submitBtn = form.querySelector('button[type="submit"]');
  const gpsBtn = root.querySelector('#checkoutPageGpsBtn');
  const gpsStatus = root.querySelector('#checkoutPageGpsStatus');

  const outcomeWrap = document.createElement('div');
  outcomeWrap.id = 'checkoutPageOutcome';
  result.insertAdjacentElement('afterend', outcomeWrap);

  const renderOutcome = ({ kind, orderId, paymentId, total, message }) => {
    const isSuccess = kind === 'paid' || kind === 'cod';
    const carrotHtml = window.GoOrganicIcons && typeof window.GoOrganicIcons.carrotMascot === 'function'
      ? window.GoOrganicIcons.carrotMascot(isSuccess ? 'excited' : 'crying', 108)
      : '';
    outcomeWrap.innerHTML = `
      <div class="payment-outcome-head" style="margin-top:18px;padding:18px;border:1px solid #e2dfd1;border-radius:14px;background:#ffffff;">
        ${carrotHtml}
        <span class="payment-outcome-badge ${isSuccess ? 'is-paid' : 'is-failed'}">
          ${kind === 'paid' ? 'PAYMENT RECEIVED · PAID' : kind === 'cod' ? 'ORDER CONFIRMED · CASH ON DELIVERY' : kind === 'cancelled' ? 'PAYMENT CANCELLED' : 'PAYMENT UNSUCCESSFUL'}
        </span>
        <p style="margin:4px 0 0;color:#075C35;font-weight:700;">${orderId ? `Order ${orderId}` : 'Checkout'}${total ? ` · ${formatINR(total)}` : ''}</p>
        ${paymentId ? `<p style="margin:4px 0 0;font-size:0.84rem;color:#5d675b;">Payment Ref: ${paymentId}</p>` : ''}
        <p style="margin:6px 0 0;font-size:0.9rem;color:#465347;">${message || ''}</p>
      </div>
    `;
  };

  if (gpsBtn) {
    gpsBtn.addEventListener('click', async () => {
      const origText = gpsBtn.textContent;
      gpsBtn.disabled = true;
      gpsBtn.textContent = 'Detecting GPS…';
      if (gpsStatus) gpsStatus.textContent = 'Waiting for browser location permission…';
      try {
        const loc = await requestCurrentGpsAddress();
        detectedCoords = { lat: loc.lat, lng: loc.lng };
        const line1El = root.querySelector('#coPageLine1');
        const cityEl = root.querySelector('#coPageCity');
        const pinEl = root.querySelector('#coPagePincode');
        if (line1El && (loc.line1 || loc.fullAddress)) line1El.value = loc.line1 || loc.fullAddress;
        if (cityEl && loc.city) cityEl.value = loc.city;
        if (pinEl && loc.pincode) pinEl.value = loc.pincode;
        if (gpsStatus) {
          const accText = loc.accuracyMeters
            ? (loc.accuracyMeters > 150 ? ` (±${loc.accuracyMeters}m approximate network location — verify street & PIN above)` : ` (±${loc.accuracyMeters}m accuracy — review street details & PIN above)`)
            : ' — review street details & PIN above.';
          gpsStatus.textContent = `GPS pinned (${loc.lat}, ${loc.lng})${accText}`;
        }
      } catch (err) {
        if (err && err.coords) detectedCoords = { lat: err.coords.lat, lng: err.coords.lng };
        if (gpsStatus) gpsStatus.textContent = err.message || 'Could not detect GPS location.';
      } finally {
        gpsBtn.disabled = false;
        gpsBtn.textContent = origText;
      }
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!items.length) {
      result.textContent = 'Add something to the cart before checkout.';
      return;
    }

    const data = new FormData(form);
    const name = sanitizeLine(data.get('name'), 80);
    const email = sanitizeLine(data.get('email'), 120);
    const rawPhone = sanitizePhone(data.get('phone'));
    const phone = normalizeIndianPhone(rawPhone);
    if (!phone) {
      result.textContent = 'Please enter a valid 10-digit Indian mobile number (starting with 6–9).';
      return;
    }
    const paymentMethod = String(data.get('paymentMethod') || 'razorpay');

    submitBtn.disabled = true;
    result.textContent = 'Creating order on server…';

    try {
      const deliveryAddress = {
        name,
        email,
        phone,
        line1: sanitizeLine(data.get('line1'), 160),
        city: sanitizeLine(data.get('city'), 60),
        pincode: String(data.get('pincode') || '').replace(/\D/g, '').slice(0, 6)
      };
      if (detectedCoords) deliveryAddress.coordinates = detectedCoords;

      const response = await createPaymentOrder({
        items,
        paymentMethod,
        deliveryAddress
      });

      if (loadedProfile && !loadedProfile.phone && phone) {
        updateOwnProfile({ name: name || loadedProfile.name, phone }).catch(() => null);
      }
      if (savedAddresses.length < 2 && deliveryAddress.line1) {
        const alreadySaved = savedAddresses.some((a) => (a.line1 || '').toLowerCase() === deliveryAddress.line1.toLowerCase());
        if (!alreadySaved) {
          createAddress({
            label: savedAddresses.length === 0 ? 'Home' : 'Work',
            recipientName: name,
            phone,
            line1: deliveryAddress.line1,
            city: deliveryAddress.city,
            pincode: deliveryAddress.pincode
          }).catch(() => null);
        }
      }

      const order = response.order || {};
      if (paymentMethod !== 'cod' && response.gatewayConfigured && response.gatewayOrderId && response.razorpayKeyId) {
        result.textContent = `Server total ${formatINR(order.total)}. Opening Razorpay Checkout…`;
        const verified = await openRazorpayCheckout({
          keyId: response.razorpayKeyId,
          gatewayOrderId: response.gatewayOrderId,
          orderId: order.orderId,
          amountPaise: order.amountPaise,
          name,
          email,
          contact: phone
        });
        clearCart();
        await clearCartDb().catch(() => {});
        items = [];
        renderLines();
        result.textContent = `Payment verified! Order ${verified.orderId} confirmed.`;
        renderOutcome({
          kind: 'paid',
          orderId: verified.orderId,
          paymentId: verified.paymentId,
          total: order.total,
          message: 'Payment succeeded! Your organic order is confirmed.'
        });
        return;
      }

      if (paymentMethod === 'cod') {
        clearCart();
        await clearCartDb().catch(() => {});
        items = [];
        renderLines();
        result.textContent = `Cash on Delivery order ${order.orderId} placed.`;
        renderOutcome({
          kind: 'cod',
          orderId: order.orderId,
          total: order.total,
          message: 'Your Cash on Delivery order has been placed.'
        });
        return;
      }

      result.textContent = `Server total ${formatINR(order.total)}. Razorpay checkout is not active on this server.`;
    } catch (error) {
      result.textContent = error.message || 'Checkout is not available.';
      renderOutcome({
        kind: error && error.cancelled ? 'cancelled' : 'failed',
        message: error.message || 'Payment could not be completed. Your cart items are still saved.'
      });
    } finally {
      submitBtn.disabled = false;
    }
  });
}
