/**
 * Manual local delivery surface (`/delivery`).
 * Porter rides are booked manually by our store team; customers track live status in `/home#history`.
 * @param {HTMLElement} root
 */
export function mountDeliveryTracker(root) {
  root.innerHTML = `
    <header>
      <a class="brand" href="/"><img class="brand-logo-img" src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic"></a>
      <a href="/home#history">Order tracking</a>
    </header>
    <h1>Delivery &amp; Dispatch</h1>
    <section class="extension-card">
      <p>Deliveries are dispatched manually from our Anna Nagar store via Porter or our local rider team. Once assigned, your rider details and tracking link appear on your order.</p>
      <div class="extension-actions" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:16px;">
        <a class="primary-btn" href="/home#history" style="text-decoration:none;">View My Orders &amp; Tracking ↗</a>
        <a href="tel:+917358707173" style="align-self:center;color:#089048;font-weight:600;">Call Store: +91 73587 07173</a>
      </div>
    </section>
  `;
}
