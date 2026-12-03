import { formatINR, formatDateIN } from '../shared/lib/format.js';
import { escapeHtml, sanitizeLine } from '../shared/lib/sanitize.js';
import { isAdminSubdomain, getStorefrontOrigin } from './admin-route-guard.js';
import {
  ADMIN_CATEGORIES,
  SERVER_PRICE_BOOK,
  loadProducts,
  saveProducts,
  loadInventory,
  saveInventory,
  loadOrders,
  saveOrders,
  resetAdminDemoData,
  requestOrderPorterQuote,
  dispatchOrderViaPorter,
  aggregateCustomers,
  downloadJson
} from './admin-data.js';
import { createCustomizerController } from './admin-customizer.js';

const VIEWS = ['overview', 'orders', 'products', 'inventory', 'customers', 'customizer', 'settings'];
const ORDER_STATUSES = ['Pending', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled'];
const LOW_STOCK_THRESHOLD = 10;

function readInitialView() {
  const pathSegment = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (pathSegment === 'dispatch') return 'orders';
  if (VIEWS.includes(pathSegment)) return pathSegment;
  const hashView = window.location.hash.replace('#', '').toLowerCase();
  return VIEWS.includes(hashView) ? hashView : 'overview';
}

function statusPillClass(status) {
  switch (status) {
    case 'Delivered':
    case 'Paid':
    case 'assigned':
    case 'delivered':
    case 'in_transit':
      return 'admin-pill-green';
    case 'Processing':
    case 'quoted':
      return 'admin-pill-blue';
    case 'Out for Delivery':
    case 'Pending':
    case 'Awaiting Payment':
    case 'awaiting_quote':
      return 'admin-pill-amber';
    case 'Cancelled':
    case 'Refunded':
    case 'cancelled':
      return 'admin-pill-red';
    default:
      return 'admin-pill-muted';
  }
}

/**
 * Mounts the GoOrganic Admin Dashboard.
 * @param {HTMLElement} root
 * @param {import('../shared/types/domain.js').User} user
 * @param {{ onSignOut?: () => void }} [options]
 */
export function mountAdminDashboard(root, user, options = {}) {
  const state = {
    view: readInitialView(),
    products: loadProducts(),
    inventory: loadInventory(),
    orders: loadOrders(),
    orderFilter: 'All',
    orderSearch: '',
    productCategory: 'all',
    productSearch: '',
    inventoryFilter: 'all',
    selectedOrderId: null,
    editingProductId: null,
    modalMode: null,
    sidebarOpen: false
  };

  const storefrontUrl = `${getStorefrontOrigin()}/home`;
  const subdomainActive = isAdminSubdomain();
  let toastTimer = null;

  function showToast(message) {
    const toast = root.querySelector('#adminToast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  }

  const customizer = createCustomizerController({ showToast });

  function syncUrlForView(view) {
    if (subdomainActive) {
      const targetPath = view === 'overview' ? '/' : `/${view}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ view }, '', targetPath);
      }
    } else {
      window.location.hash = view;
    }
  }

  function setView(view) {
    if (!VIEWS.includes(view)) return;
    state.view = view;
    state.sidebarOpen = false;
    syncUrlForView(view);
    render();
  }

  window.addEventListener('popstate', () => {
    const next = readInitialView();
    if (next !== state.view) {
      state.view = next;
      render();
    }
  });

  function getProductName(productId) {
    const found = state.products.find((p) => p.id === productId);
    return found ? found.name : productId;
  }

  function computeMetrics() {
    const activeOrders = state.orders.filter((o) => o.status !== 'Cancelled');
    const revenue = activeOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
    const pendingDispatch = state.orders.filter(
      (o) => o.status === 'Pending' || o.status === 'Processing'
    ).length;
    const lowStockProducts = state.products.filter((p) => {
      const qty = Number(state.inventory[p.id] ?? 0);
      return qty <= LOW_STOCK_THRESHOLD || !p.inStock;
    });
    const avgOrder = activeOrders.length ? Math.round(revenue / activeOrders.length) : 0;
    return {
      revenue,
      totalOrders: state.orders.length,
      pendingDispatch,
      totalProducts: state.products.length,
      lowStockCount: lowStockProducts.length,
      lowStockProducts,
      avgOrder
    };
  }

  function renderOverview(metrics) {
    const statusCounts = ORDER_STATUSES.map((status) => ({
      status,
      count: state.orders.filter((o) => o.status === status).length
    }));
    const maxCount = Math.max(1, ...statusCounts.map((s) => s.count));

    return `
      <section class="admin-kpi-grid">
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Gross Revenue</div>
          <div class="admin-kpi-value">${formatINR(metrics.revenue)}</div>
          <div class="admin-kpi-sub">Avg. order ${formatINR(metrics.avgOrder)}</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Total Orders</div>
          <div class="admin-kpi-value">${metrics.totalOrders}</div>
          <div class="admin-kpi-sub">${metrics.pendingDispatch} awaiting dispatch</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Active Catalogue</div>
          <div class="admin-kpi-value">${metrics.totalProducts}</div>
          <div class="admin-kpi-sub">${state.products.filter((p) => p.inStock).length} in stock</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Low / Out of Stock</div>
          <div class="admin-kpi-value">${metrics.lowStockCount}</div>
          <div class="admin-kpi-sub">Threshold &le; ${LOW_STOCK_THRESHOLD} units</div>
        </article>
      </section>

      <div class="admin-grid-2">
        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Recent Orders</h2>
            <button class="admin-btn admin-btn-secondary admin-btn-sm" data-nav="orders">View all orders</button>
          </div>
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${state.orders.slice(0, 5).map((order) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(order.id)}</strong>
                      <span class="admin-subtext">${escapeHtml(formatDateIN(order.date) || order.date)}</span>
                    </td>
                    <td>${escapeHtml(order.customerName || 'Customer')}</td>
                    <td><strong>${formatINR(order.total)}</strong></td>
                    <td><span class="admin-pill ${statusPillClass(order.status)}">${escapeHtml(order.status)}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Order Pipeline</h2>
            <span class="admin-subtext">${state.orders.length} total</span>
          </div>
          <div class="admin-breakdown-list">
            ${statusCounts.map(({ status, count }) => `
              <div class="admin-breakdown-row">
                <div class="admin-breakdown-meta">
                  <span>${escapeHtml(status)}</span>
                  <strong>${count}</strong>
                </div>
                <div class="admin-bar-track">
                  <div class="admin-bar-fill" style="width:${Math.round((count / maxCount) * 100)}%"></div>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="admin-panel-head" style="margin-top:24px;">
            <h2>Low Stock Alerts</h2>
            <button class="admin-btn admin-btn-secondary admin-btn-sm" data-nav="inventory">Manage stock</button>
          </div>
          ${metrics.lowStockProducts.length ? `
            <div class="admin-breakdown-list">
              ${metrics.lowStockProducts.slice(0, 4).map((p) => `
                <div class="admin-breakdown-meta">
                  <span>${escapeHtml(p.name)}</span>
                  <span class="admin-pill admin-pill-red">${Number(state.inventory[p.id] ?? 0)} left</span>
                </div>
              `).join('')}
            </div>
          ` : `<p class="admin-subtext">All products are well stocked.</p>`}
        </section>
      </div>
    `;
  }

  function renderOrders() {
    const query = state.orderSearch.trim().toLowerCase();
    const filtered = state.orders.filter((order) => {
      const matchesStatus = state.orderFilter === 'All' || order.status === state.orderFilter;
      const matchesQuery = !query ||
        order.id.toLowerCase().includes(query) ||
        (order.customerName || '').toLowerCase().includes(query) ||
        String(order.deliveryAddress || '').toLowerCase().includes(query);
      return matchesStatus && matchesQuery;
    });

    return `
      <section class="admin-panel">
        <div class="admin-toolbar" style="margin-bottom:16px;">
          <div class="admin-toolbar-group">
            <input class="admin-input" type="search" id="orderSearchInput" placeholder="Search order ID, customer, address…" value="${escapeHtml(state.orderSearch)}">
            <select class="admin-select" id="orderStatusFilter">
              <option value="All" ${state.orderFilter === 'All' ? 'selected' : ''}>All statuses</option>
              ${ORDER_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${state.orderFilter === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
            </select>
          </div>
          <span class="admin-subtext">${filtered.length} order(s) shown</span>
        </div>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Total</th>
                <th>Payment</th>
                <th>Order Status</th>
                <th>Porter</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((order) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(order.id)}</strong>
                    <span class="admin-subtext">${escapeHtml(formatDateIN(order.date) || order.date)}</span>
                  </td>
                  <td>
                    <strong>${escapeHtml(order.customerName || 'Customer')}</strong>
                    <span class="admin-subtext">${escapeHtml(order.customerPhone || '')}</span>
                  </td>
                  <td>${order.items.reduce((sum, i) => sum + Number(i.qty || i.quantity || 1), 0)} item(s)</td>
                  <td><strong>${formatINR(order.total)}</strong></td>
                  <td>
                    <span class="admin-pill ${statusPillClass(order.paymentStatus)}">${escapeHtml(order.paymentStatus)}</span>
                    <span class="admin-subtext">${escapeHtml(order.paymentMethod || '')}</span>
                  </td>
                  <td>
                    <select class="admin-select" data-order-status="${escapeHtml(order.id)}">
                      ${ORDER_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${order.status === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                    </select>
                  </td>
                  <td>
                    <span class="admin-pill ${statusPillClass(order.porter && order.porter.status)}">
                      ${escapeHtml((order.porter && order.porter.status) || 'awaiting_quote')}
                    </span>
                  </td>
                  <td>
                    <button class="admin-btn admin-btn-secondary admin-btn-sm" data-open-order="${escapeHtml(order.id)}">Inspect</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderProducts() {
    const query = state.productSearch.trim().toLowerCase();
    const filtered = state.products.filter((p) => {
      const matchesCat = state.productCategory === 'all' || p.categoryId === state.productCategory;
      const matchesQuery = !query ||
        p.name.toLowerCase().includes(query) ||
        p.id.toLowerCase().includes(query) ||
        (p.categoryName || '').toLowerCase().includes(query);
      return matchesCat && matchesQuery;
    });

    return `
      <section class="admin-panel">
        <div class="admin-toolbar" style="margin-bottom:16px;">
          <div class="admin-toolbar-group">
            <input class="admin-input" type="search" id="productSearchInput" placeholder="Search products or SKU…" value="${escapeHtml(state.productSearch)}">
            <select class="admin-select" id="productCatFilter">
              <option value="all" ${state.productCategory === 'all' ? 'selected' : ''}>All categories</option>
              ${ADMIN_CATEGORIES.map((c) => `<option value="${escapeHtml(c.id)}" ${state.productCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
          <button class="admin-btn admin-btn-primary" id="addProductBtn">+ Add Product</button>
        </div>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Server Sync</th>
                <th>Stock</th>
                <th>Flags</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((p) => {
                const serverPrice = SERVER_PRICE_BOOK[p.id];
                const synced = serverPrice === Number(p.price);
                return `
                  <tr>
                    <td>
                      <div class="admin-product-cell">
                        <img class="admin-product-thumb" src="${escapeHtml(p.img || '')}" alt="">
                        <div>
                          <strong>${escapeHtml(p.name)}</strong>
                          <span class="admin-subtext">${escapeHtml(p.id)} · ${escapeHtml(p.unit || '')}</span>
                        </div>
                      </div>
                    </td>
                    <td>${escapeHtml(p.categoryName || p.categoryId)}</td>
                    <td><strong>${formatINR(p.price)}</strong></td>
                    <td>
                      ${serverPrice != null
                        ? (synced
                          ? '<span class="admin-pill admin-pill-green">Matched</span>'
                          : `<span class="admin-pill admin-pill-amber">Server: ${formatINR(serverPrice)}</span>`)
                        : '<span class="admin-pill admin-pill-muted">Draft SKU</span>'}
                    </td>
                    <td>
                      <button class="admin-btn admin-btn-sm ${p.inStock ? 'admin-btn-secondary' : 'admin-btn-danger'}" data-toggle-stock="${escapeHtml(p.id)}">
                        ${p.inStock ? 'In Stock' : 'Out of Stock'}
                      </button>
                    </td>
                    <td>
                      <span class="admin-pill ${p.isFeatured ? 'admin-pill-green' : 'admin-pill-muted'}">${p.isFeatured ? 'Featured' : 'Standard'}</span>
                    </td>
                    <td>
                      <button class="admin-btn admin-btn-secondary admin-btn-sm" data-edit-product="${escapeHtml(p.id)}">Edit</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderInventory() {
    const filtered = state.products.filter((p) => {
      const qty = Number(state.inventory[p.id] ?? 0);
      if (state.inventoryFilter === 'low') return qty <= LOW_STOCK_THRESHOLD;
      if (state.inventoryFilter === 'out') return qty === 0 || !p.inStock;
      return true;
    });

    return `
      <section class="admin-panel">
        <div class="admin-toolbar" style="margin-bottom:16px;">
          <div class="admin-toolbar-group">
            <select class="admin-select" id="inventoryFilter">
              <option value="all" ${state.inventoryFilter === 'all' ? 'selected' : ''}>All SKUs (${state.products.length})</option>
              <option value="low" ${state.inventoryFilter === 'low' ? 'selected' : ''}>Low stock (&le; ${LOW_STOCK_THRESHOLD})</option>
              <option value="out" ${state.inventoryFilter === 'out' ? 'selected' : ''}>Out of stock</option>
            </select>
          </div>
          <button class="admin-btn admin-btn-secondary admin-btn-sm" id="restockLowBtn">Restock low SKUs (+20)</button>
        </div>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Status</th>
                <th>Units Available</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((p) => {
                const qty = Number(state.inventory[p.id] ?? 0);
                const pill = qty === 0
                  ? ['admin-pill-red', 'Out of stock']
                  : qty <= LOW_STOCK_THRESHOLD
                    ? ['admin-pill-amber', 'Low stock']
                    : ['admin-pill-green', 'Healthy'];
                return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(p.name)}</strong>
                      <span class="admin-subtext">${escapeHtml(p.unit || '')}</span>
                    </td>
                    <td>${escapeHtml(p.categoryName || '')}</td>
                    <td><span class="admin-pill ${pill[0]}">${pill[1]}</span></td>
                    <td>
                      <div class="admin-stepper">
                        <button type="button" data-inv-dec="${escapeHtml(p.id)}" aria-label="Decrease">−</button>
                        <input type="number" min="0" max="9999" value="${qty}" data-inv-input="${escapeHtml(p.id)}">
                        <button type="button" data-inv-inc="${escapeHtml(p.id)}" aria-label="Increase">+</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderCustomers() {
    const customers = aggregateCustomers(state.orders);
    return `
      <section class="admin-panel">
        <div class="admin-panel-head">
          <h2>Customer Directory</h2>
          <span class="admin-subtext">${customers.length} customer(s) from order records</span>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Contact</th>
                <th>Orders</th>
                <th>Total Spend</th>
                <th>Last Order</th>
              </tr>
            </thead>
            <tbody>
              ${customers.map((c) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(c.name)}</strong>
                    <span class="admin-subtext">${escapeHtml(c.address)}</span>
                  </td>
                  <td>
                    <span>${escapeHtml(c.email)}</span>
                    <span class="admin-subtext">${escapeHtml(c.phone)}</span>
                  </td>
                  <td>${c.orderCount}</td>
                  <td><strong>${formatINR(c.totalSpent)}</strong></td>
                  <td>${escapeHtml(formatDateIN(c.lastOrderDate) || c.lastOrderDate)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderSettings() {
    return `
      <div class="admin-grid-2">
        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Subdomain &amp; Routing Status</h2>
            <span class="admin-pill ${subdomainActive ? 'admin-pill-green' : 'admin-pill-amber'}">
              ${subdomainActive ? 'Subdomain Active' : 'Path Mode'}
            </span>
          </div>
          <p class="admin-subtext" style="font-size:14px; line-height:1.6;">
            Current host: <strong>${escapeHtml(window.location.host)}</strong><br>
            Storefront origin: <strong>${escapeHtml(storefrontUrl)}</strong><br>
            Routing configured in <code>vercel.json</code>, <code>nginx-security.conf</code>, and <code>scripts/dev-server.mjs</code> for <code>admin.*</code> hosts.
          </p>
          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:16px;">
            <a class="admin-btn admin-btn-secondary" href="${escapeHtml(storefrontUrl)}" rel="noopener">Open Storefront</a>
            <button class="admin-btn admin-btn-danger" id="signOutSettingsBtn">Sign Out</button>
          </div>
        </section>

        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Data Export &amp; Reset</h2>
          </div>
          <p class="admin-subtext" style="font-size:14px; line-height:1.6;">
            Export current catalogue and order records as JSON, or restore the default GoOrganic demo dataset.
          </p>
          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:16px;">
            <button class="admin-btn admin-btn-primary" id="exportOrdersBtn">Export Orders JSON</button>
            <button class="admin-btn admin-btn-secondary" id="exportProductsBtn">Export Products JSON</button>
            <button class="admin-btn admin-btn-danger" id="resetDemoBtn">Reset Demo Data</button>
          </div>
        </section>
      </div>
    `;
  }

  function renderOrderDrawer() {
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (!order) return '';

    return `
      <div class="admin-backdrop" id="orderDrawerBackdrop">
        <aside class="admin-drawer" role="dialog" aria-label="Order details">
          <div class="admin-modal-head">
            <h3>Order ${escapeHtml(order.id)}</h3>
            <button class="admin-close-btn" id="closeOrderDrawer" aria-label="Close">&times;</button>
          </div>

          <div>
            <strong>${escapeHtml(order.customerName || 'Customer')}</strong>
            <span class="admin-subtext">${escapeHtml(order.customerEmail || '')} · ${escapeHtml(order.customerPhone || '')}</span>
            <span class="admin-subtext" style="margin-top:4px;">${escapeHtml(String(order.deliveryAddress || ''))}</span>
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div style="font-weight:600; margin-bottom:8px;">Items</div>
            ${order.items.map((item) => `
              <div style="display:flex; justify-content:space-between; font-size:14px; padding:4px 0;">
                <span>${escapeHtml(getProductName(item.productId))} &times; ${Number(item.qty || item.quantity || 1)}</span>
                <strong>${formatINR((item.price || 0) * (item.qty || item.quantity || 1))}</strong>
              </div>
            `).join('')}
            <div style="display:flex; justify-content:space-between; border-top:1px solid var(--line); margin-top:8px; padding-top:8px; font-weight:700;">
              <span>Total (${escapeHtml(order.paymentMethod || 'Online')})</span>
              <span>${formatINR(order.total)}</span>
            </div>
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <strong>Porter Dispatch</strong>
              <span class="admin-pill ${statusPillClass(order.porter && order.porter.status)}">
                ${escapeHtml((order.porter && order.porter.status) || 'awaiting_quote')}
              </span>
            </div>
            <p class="admin-subtext" id="porterDrawerNote">
              ${order.porter && order.porter.trackingId
                ? `Tracking: ${escapeHtml(order.porter.trackingId)} · Fare: ${formatINR(order.porter.fareInr || 0)}`
                : 'Request a live Porter quote or create a dispatch order once payment is confirmed.'}
            </p>
            <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:12px;">
              <button class="admin-btn admin-btn-secondary admin-btn-sm" id="porterQuoteBtn">Get Porter Quote</button>
              <button class="admin-btn admin-btn-gold admin-btn-sm" id="porterDispatchBtn">Dispatch via Porter</button>
            </div>
          </div>
        </aside>
      </div>
    `;
  }

  function renderProductModal() {
    if (!state.modalMode) return '';
    const existing = state.modalMode === 'edit'
      ? state.products.find((p) => p.id === state.editingProductId)
      : null;

    return `
      <div class="admin-backdrop is-center" id="productModalBackdrop">
        <div class="admin-modal" role="dialog" aria-label="Product form">
          <div class="admin-modal-head">
            <h3>${existing ? 'Edit Product' : 'Add New Product'}</h3>
            <button class="admin-close-btn" id="closeProductModal" aria-label="Close">&times;</button>
          </div>
          <form id="productForm" class="admin-form-grid">
            <label class="admin-field is-full">
              <span>Product Name</span>
              <input name="name" required maxlength="100" value="${escapeHtml(existing ? existing.name : '')}">
            </label>
            <label class="admin-field">
              <span>SKU / ID</span>
              <input name="id" required maxlength="80" ${existing ? 'readonly' : ''} placeholder="e.g. raw-forest-honey-500g" value="${escapeHtml(existing ? existing.id : '')}">
            </label>
            <label class="admin-field">
              <span>Category</span>
              <select name="categoryId">
                ${ADMIN_CATEGORIES.map((c) => `<option value="${escapeHtml(c.id)}" ${existing && existing.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </label>
            <label class="admin-field">
              <span>Price (INR)</span>
              <input name="price" type="number" min="1" required value="${existing ? Number(existing.price) : 150}">
            </label>
            <label class="admin-field">
              <span>Unit / Weight</span>
              <input name="unit" required maxlength="30" placeholder="500 g" value="${escapeHtml(existing ? existing.unit : '500 g')}">
            </label>
            <label class="admin-field">
              <span>Badge Tag</span>
              <input name="tag" maxlength="30" placeholder="TRADITIONAL" value="${escapeHtml(existing ? existing.tag : '')}">
            </label>
            <label class="admin-field">
              <span>Image URL</span>
              <input name="img" type="url" placeholder="https://images.unsplash.com/..." value="${escapeHtml(existing ? existing.img : '')}">
            </label>
            <label class="admin-field is-full">
              <span>Description</span>
              <textarea name="desc" rows="3" maxlength="400">${escapeHtml(existing ? existing.desc : '')}</textarea>
            </label>
            <div class="admin-checkbox-row is-full">
              <label><input type="checkbox" name="inStock" ${!existing || existing.inStock ? 'checked' : ''}> In Stock</label>
              <label><input type="checkbox" name="isFeatured" ${existing && existing.isFeatured ? 'checked' : ''}> Featured</label>
              <label><input type="checkbox" name="isBestseller" ${existing && existing.isBestseller ? 'checked' : ''}> Bestseller</label>
            </div>
            <div class="is-full" style="display:flex; justify-content:flex-end; gap:10px; margin-top:8px;">
              <button type="button" class="admin-btn admin-btn-secondary" id="cancelProductModal">Cancel</button>
              <button type="submit" class="admin-btn admin-btn-primary">${existing ? 'Save Changes' : 'Create Product'}</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function render() {
    const metrics = computeMetrics();
    const viewTitles = {
      overview: 'Overview',
      orders: 'Orders & Porter Dispatch',
      products: 'Product Catalogue',
      inventory: 'Inventory Control',
      customers: 'Customers',
      customizer: 'Storefront Editor',
      settings: 'Subdomain & Settings'
    };

    let bodyHtml = '';
    if (state.view === 'overview') bodyHtml = renderOverview(metrics);
    else if (state.view === 'orders') bodyHtml = renderOrders();
    else if (state.view === 'products') bodyHtml = renderProducts();
    else if (state.view === 'inventory') bodyHtml = renderInventory();
    else if (state.view === 'customers') bodyHtml = renderCustomers();
    else if (state.view === 'customizer') bodyHtml = customizer.render(() => render());
    else bodyHtml = renderSettings();

    root.innerHTML = `
      <div class="admin-shell">
        <aside class="admin-sidebar ${state.sidebarOpen ? 'open' : ''}">
          <div>
            <a class="brand" href="${subdomainActive ? '/' : '/admin'}">
              <span class="brand-mark">g<span>o</span></span>
              <span class="brand-name">goorganic<small>ADMIN PORTAL</small></span>
            </a>
            <nav class="admin-nav" aria-label="Admin navigation">
              <button class="admin-nav-btn ${state.view === 'overview' ? 'active' : ''}" data-nav="overview">
                <span>Overview</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'orders' ? 'active' : ''}" data-nav="orders">
                <span>Orders &amp; Dispatch</span>
                ${metrics.pendingDispatch ? `<span class="admin-nav-badge">${metrics.pendingDispatch}</span>` : ''}
              </button>
              <button class="admin-nav-btn ${state.view === 'products' ? 'active' : ''}" data-nav="products">
                <span>Products</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'inventory' ? 'active' : ''}" data-nav="inventory">
                <span>Inventory</span>
                ${metrics.lowStockCount ? `<span class="admin-nav-badge">${metrics.lowStockCount}</span>` : ''}
              </button>
              <button class="admin-nav-btn ${state.view === 'customers' ? 'active' : ''}" data-nav="customers">
                <span>Customers</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'customizer' ? 'active' : ''}" data-nav="customizer">
                <span>Storefront Editor</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'settings' ? 'active' : ''}" data-nav="settings">
                <span>Subdomain &amp; Settings</span>
              </button>
            </nav>
          </div>

          <div class="admin-sidebar-footer">
            <div class="admin-user-chip">
              <strong>${escapeHtml(user.name || 'Admin')}</strong>
              <span>${escapeHtml(user.email)}</span>
            </div>
            <div class="admin-sidebar-actions">
              <a class="admin-btn admin-btn-secondary" href="${escapeHtml(storefrontUrl)}" rel="noopener">Storefront</a>
              <button class="admin-btn admin-btn-secondary" id="sidebarSignOutBtn">Sign out</button>
            </div>
          </div>
        </aside>

        <main class="admin-main">
          <header class="admin-topbar">
            <div class="admin-topbar-title">
              <button class="admin-mobile-toggle" id="mobileMenuBtn" type="button">Menu</button>
              <h1>${viewTitles[state.view]}</h1>
            </div>
            <div class="admin-topbar-actions">
              <span class="admin-host-pill ${subdomainActive ? 'is-subdomain' : ''}">
                ${escapeHtml(subdomainActive ? window.location.host : `${window.location.host}/admin`)}
              </span>
              <button class="admin-btn admin-btn-primary admin-btn-sm" id="quickAddProductBtn">+ New Product</button>
            </div>
          </header>

          <div class="admin-content">
            ${bodyHtml}
          </div>
        </main>
      </div>
      ${renderOrderDrawer()}
      ${renderProductModal()}
      <div class="admin-toast" id="adminToast" role="status" aria-live="polite"></div>
    `;

    bindEvents();
  }

  function bindEvents() {
    root.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.nav));
    });

    const mobileMenuBtn = root.querySelector('#mobileMenuBtn');
    if (mobileMenuBtn) {
      mobileMenuBtn.addEventListener('click', () => {
        state.sidebarOpen = !state.sidebarOpen;
        root.querySelector('.admin-sidebar').classList.toggle('open', state.sidebarOpen);
      });
    }

    const signOutHandler = () => {
      if (typeof options.onSignOut === 'function') options.onSignOut();
    };
    root.querySelector('#sidebarSignOutBtn')?.addEventListener('click', signOutHandler);
    root.querySelector('#signOutSettingsBtn')?.addEventListener('click', signOutHandler);

    root.querySelector('#quickAddProductBtn')?.addEventListener('click', () => {
      state.modalMode = 'create';
      state.editingProductId = null;
      render();
    });

    // Orders filters & actions
    root.querySelector('#orderSearchInput')?.addEventListener('input', (e) => {
      state.orderSearch = e.target.value;
      render();
      root.querySelector('#orderSearchInput')?.focus();
    });
    root.querySelector('#orderStatusFilter')?.addEventListener('change', (e) => {
      state.orderFilter = e.target.value;
      render();
    });
    root.querySelectorAll('[data-order-status]').forEach((select) => {
      select.addEventListener('change', (e) => {
        const order = state.orders.find((o) => o.id === select.dataset.orderStatus);
        if (!order) return;
        order.status = e.target.value;
        saveOrders(state.orders);
        showToast(`Order ${order.id} marked ${order.status}`);
        render();
      });
    });
    root.querySelectorAll('[data-open-order]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedOrderId = btn.dataset.openOrder;
        render();
      });
    });

    // Order drawer
    root.querySelector('#closeOrderDrawer')?.addEventListener('click', () => {
      state.selectedOrderId = null;
      render();
    });
    root.querySelector('#orderDrawerBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'orderDrawerBackdrop') {
        state.selectedOrderId = null;
        render();
      }
    });
    root.querySelector('#porterQuoteBtn')?.addEventListener('click', async () => {
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      const note = root.querySelector('#porterDrawerNote');
      if (!order || !note) return;
      note.textContent = 'Requesting Porter quote…';
      try {
        const quote = await requestOrderPorterQuote(order);
        order.porter = { ...(order.porter || {}), ...quote };
        saveOrders(state.orders);
        showToast(`Porter quote received for ${order.id}`);
        render();
      } catch (err) {
        note.textContent = err.message || 'Porter API is not configured on the server yet.';
      }
    });
    root.querySelector('#porterDispatchBtn')?.addEventListener('click', async () => {
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      const note = root.querySelector('#porterDrawerNote');
      if (!order || !note) return;
      note.textContent = 'Creating Porter dispatch…';
      try {
        const res = await dispatchOrderViaPorter(order, order.porter && order.porter.quoteId);
        order.porter = { ...(order.porter || {}), ...res };
        order.status = 'Out for Delivery';
        saveOrders(state.orders);
        showToast(`Dispatched ${order.id} via Porter`);
        render();
      } catch (err) {
        note.textContent = err.message || 'Porter dispatch is not configured on the server yet.';
      }
    });

    // Products filters & actions
    root.querySelector('#productSearchInput')?.addEventListener('input', (e) => {
      state.productSearch = e.target.value;
      render();
      root.querySelector('#productSearchInput')?.focus();
    });
    root.querySelector('#productCatFilter')?.addEventListener('change', (e) => {
      state.productCategory = e.target.value;
      render();
    });
    root.querySelector('#addProductBtn')?.addEventListener('click', () => {
      state.modalMode = 'create';
      state.editingProductId = null;
      render();
    });
    root.querySelectorAll('[data-edit-product]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.modalMode = 'edit';
        state.editingProductId = btn.dataset.editProduct;
        render();
      });
    });
    root.querySelectorAll('[data-toggle-stock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const product = state.products.find((p) => p.id === btn.dataset.toggleStock);
        if (!product) return;
        product.inStock = !product.inStock;
        saveProducts(state.products);
        showToast(`${product.name} marked ${product.inStock ? 'In Stock' : 'Out of Stock'}`);
        render();
      });
    });

    // Product Modal
    const closeModal = () => {
      state.modalMode = null;
      state.editingProductId = null;
      render();
    };
    root.querySelector('#closeProductModal')?.addEventListener('click', closeModal);
    root.querySelector('#cancelProductModal')?.addEventListener('click', closeModal);
    root.querySelector('#productModalBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'productModalBackdrop') closeModal();
    });
    root.querySelector('#productForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const id = sanitizeLine(fd.get('id'), 80).toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const categoryId = String(fd.get('categoryId'));
      const cat = ADMIN_CATEGORIES.find((c) => c.id === categoryId);
      const payload = {
        id,
        name: sanitizeLine(fd.get('name'), 100),
        categoryId,
        categoryName: cat ? cat.name : categoryId,
        price: Math.max(1, Number(fd.get('price')) || 1),
        unit: sanitizeLine(fd.get('unit'), 30),
        tag: sanitizeLine(fd.get('tag'), 30).toUpperCase(),
        img: sanitizeLine(fd.get('img'), 300),
        desc: sanitizeLine(fd.get('desc'), 400),
        inStock: fd.get('inStock') === 'on',
        isFeatured: fd.get('isFeatured') === 'on',
        isBestseller: fd.get('isBestseller') === 'on'
      };

      if (state.modalMode === 'edit') {
        const idx = state.products.findIndex((p) => p.id === state.editingProductId);
        if (idx !== -1) state.products[idx] = payload;
        showToast(`Updated ${payload.name}`);
      } else {
        if (state.products.some((p) => p.id === id)) {
          showToast(`SKU "${id}" already exists`);
          return;
        }
        state.products.unshift(payload);
        state.inventory[id] = 25;
        saveInventory(state.inventory);
        showToast(`Added ${payload.name}`);
      }
      saveProducts(state.products);
      state.modalMode = null;
      state.editingProductId = null;
      render();
    });

    // Inventory controls
    root.querySelector('#inventoryFilter')?.addEventListener('change', (e) => {
      state.inventoryFilter = e.target.value;
      render();
    });
    root.querySelector('#restockLowBtn')?.addEventListener('click', () => {
      for (const p of state.products) {
        if (Number(state.inventory[p.id] ?? 0) <= LOW_STOCK_THRESHOLD) {
          state.inventory[p.id] = Number(state.inventory[p.id] ?? 0) + 20;
          p.inStock = true;
        }
      }
      saveInventory(state.inventory);
      saveProducts(state.products);
      showToast('Restocked all low-stock SKUs (+20 units)');
      render();
    });
    root.querySelectorAll('[data-inv-dec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.invDec;
        state.inventory[id] = Math.max(0, Number(state.inventory[id] ?? 0) - 1);
        saveInventory(state.inventory);
        render();
      });
    });
    root.querySelectorAll('[data-inv-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.invInc;
        state.inventory[id] = Number(state.inventory[id] ?? 0) + 1;
        saveInventory(state.inventory);
        render();
      });
    });
    root.querySelectorAll('[data-inv-input]').forEach((input) => {
      input.addEventListener('change', () => {
        const id = input.dataset.invInput;
        state.inventory[id] = Math.max(0, Number(input.value) || 0);
        saveInventory(state.inventory);
        render();
      });
    });

    // Settings export & reset
    root.querySelector('#exportOrdersBtn')?.addEventListener('click', () => {
      downloadJson('goorganic-orders.json', state.orders);
      showToast('Exported orders JSON');
    });
    root.querySelector('#exportProductsBtn')?.addEventListener('click', () => {
      downloadJson('goorganic-products.json', state.products);
      showToast('Exported products JSON');
    });
    root.querySelector('#resetDemoBtn')?.addEventListener('click', () => {
      resetAdminDemoData();
      state.products = loadProducts();
      state.inventory = loadInventory();
      state.orders = loadOrders();
      showToast('Demo data restored');
      render();
    });

    if (state.view === 'customizer') {
      customizer.bind(root, render);
    }
  }

  render();
}
