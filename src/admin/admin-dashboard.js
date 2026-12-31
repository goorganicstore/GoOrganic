import { formatINR, formatDateIN } from '../shared/lib/format.js';
import { escapeHtml, sanitizeLine, sanitizeText } from '../shared/lib/sanitize.js';
import { isAdminSubdomain, getStorefrontOrigin } from './admin-route-guard.js';
import {
  fetchAdminCatalog,
  saveAdminProduct,
  deleteAdminProduct,
  saveAdminCategory,
  deleteAdminCategory,
  fetchAdminInventoryMovements,
  adjustAdminInventory,
  fetchAdminOrders,
  updateAdminOrder,
  updateAdminOrderStatus,
  acceptAdminOrder,
  refundAdminOrder,
  deleteAdminOrder,
  clearLastMonthAdminOrders,
  uploadAdminImage,
  fetchAdminSupportTickets,
  updateAdminSupportTicket,
  fetchNewsletterSubscribers,
  updateNewsletterSubscriber,
  sendAdminNewsletter,
  requestAdminPasswordOtp,
  confirmAdminPasswordChange,
  fetchAdminTeam,
  addAdminMember,
  revokeAdminMember,
  fetchPublicSystemStatus,
  aggregateCustomers,
  downloadJson
} from './admin-data.js';
import { createCustomizerController } from './admin-customizer.js';
import { fetchSiteConfig, saveSiteConfig } from '../shared/lib/site-config.js';

const VIEWS = ['overview', 'orders', 'products', 'categories', 'inventory', 'customers', 'newsletter', 'support', 'customizer', 'settings'];
const ORDER_STATUSES = ['Pending', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'cod', 'failed', 'refunded'];
const DELIVERY_PROVIDERS = [
  { id: 'self', label: 'Local / Self Rider' },
  { id: 'porter', label: 'Porter Express' },
  { id: 'store_pickup', label: 'Store Pickup' }
];
const DELIVERY_STATUSES = [
  { id: 'awaiting_quote', label: 'Awaiting Store Acceptance' },
  { id: 'quoted', label: 'Accepted · Preparing' },
  { id: 'assigned', label: 'Rider Assigned' },
  { id: 'picked_up', label: 'Picked Up' },
  { id: 'in_transit', label: 'In Transit' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'cancelled', label: 'Cancelled' }
];
const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const LOW_STOCK_THRESHOLD = 10;

function formatDateTimeIN(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatPaymentLabel(status) {
  switch (String(status || '').toLowerCase()) {
    case 'paid': return 'Paid';
    case 'cod': return 'Cash on Delivery Due';
    case 'pending': return 'Payment Pending';
    case 'failed': return 'Payment Failed';
    case 'refunded': return 'Refunded';
    default: return status ? String(status) : 'Unknown';
  }
}

function formatDispatchStatus(status) {
  const found = DELIVERY_STATUSES.find((s) => s.id === status);
  return found ? found.label : (status || 'Awaiting Dispatch');
}

function formatDispatchProvider(provider) {
  const found = DELIVERY_PROVIDERS.find((p) => p.id === provider);
  return found ? found.label : 'Porter Express';
}

function buildMapsUrl(coords, addressText) {
  if (coords && Number.isFinite(Number(coords.lat)) && Number.isFinite(Number(coords.lng))) {
    return `https://www.google.com/maps?q=${Number(coords.lat)},${Number(coords.lng)}`;
  }
  if (addressText) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText)}`;
  }
  return '';
}

function readInitialView() {
  const pathSegment = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (pathSegment === 'dispatch') return 'orders';
  if (VIEWS.includes(pathSegment)) return pathSegment;
  const hashView = window.location.hash.replace('#', '').toLowerCase();
  return VIEWS.includes(hashView) ? hashView : 'overview';
}

function statusPillClass(status) {
  switch (String(status || '').toLowerCase()) {
    case 'delivered':
    case 'paid':
    case 'assigned':
    case 'picked_up':
      return 'admin-pill-green';
    case 'processing':
    case 'quoted':
    case 'in_transit':
    case 'cod':
      return 'admin-pill-blue';
    case 'out for delivery':
    case 'pending':
    case 'awaiting payment':
    case 'awaiting_quote':
      return 'admin-pill-amber';
    case 'cancelled':
    case 'refunded':
    case 'failed':
      return 'admin-pill-red';
    default:
      return 'admin-pill-muted';
  }
}

function askAdminConfirm({
  title = 'Please Confirm',
  message = 'Are you sure?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'admin-backdrop is-center';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `
      <div class="admin-incoming-modal" style="max-width:420px;width:92vw;padding:24px;">
        <h2 style="margin:0 0 8px;">${escapeHtml(title)}</h2>
        <p class="admin-subtext" style="font-size:14px;line-height:1.55;margin:0 0 18px;">${escapeHtml(message)}</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
          <button type="button" class="admin-btn admin-btn-secondary" style="flex:1 1 120px;min-height:42px;" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
          <button type="button" class="admin-btn ${danger ? 'admin-btn-danger' : 'admin-btn-primary'}" style="flex:1 1 120px;min-height:42px;" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    const cleanup = (res) => {
      document.removeEventListener('keydown', onKey);
      wrap.remove();
      resolve(res);
    };
    const onKey = (e) => { if (e.key === 'Escape') cleanup(false); };
    wrap.querySelector('[data-confirm-ok]').addEventListener('click', () => cleanup(true));
    wrap.querySelector('[data-confirm-cancel]').addEventListener('click', () => cleanup(false));
    wrap.addEventListener('click', (e) => { if (e.target === wrap) cleanup(false); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
  });
}

/**
 * Mounts the GoOrganic Admin Dashboard.
 * @param {HTMLElement} root
 * @param {import('../shared/types/domain.js').User} user
 * @param {{ onSignOut?: () => void }} [options]
 */
export async function mountAdminDashboard(root, user, options = {}) {
  const state = {
    view: readInitialView(),
    loading: true,
    loadError: '',
    categories: [],
    products: [],
    inventory: {},
    inventoryMovements: [],
    orders: [],
    profiles: [],
    supportTickets: [],
    supportFilter: 'all',
    supportSearch: '',
    newsletterSubscribers: [],
    newsletterSearch: '',
    newsletterStatusFilter: 'all',
    newsletterMode: 'all',
    newsletterSelectedEmails: new Set(),
    newsletterSubject: '',
    newsletterMessage: '',
    newsletterPreview: false,
    newsletterSending: false,
    newsletterResult: null,
    newsletterSentLogs: [],
    pwStep: 1,
    pwChallengeToken: '',
    pwBusy: false,
    pwStatusMsg: '',
    pwStatusOk: false,
    adminTeam: [],
    isPrimaryAdmin: false,
    primaryAdminEmail: 'organicstorego@gmail.com',
    teamBusy: false,
    teamMsg: '',
    teamOk: false,
    systemStatus: null,
    orderFilter: 'All',
    orderPaymentFilter: 'All',
    orderSearch: '',
    productCategory: 'all',
    productSearch: '',
    categorySearch: '',
    categoryFilter: 'all',
    inventoryCategory: 'all',
    inventorySearch: '',
    inventoryFilter: 'all',
    collapsedInvCategories: new Set(),
    selectedOrderId: null,
    editingProductId: null,
    modalMode: null,
    categoryModalMode: null,
    editingCategoryId: null,
    expandedAdminCategoryParents: new Set(),
    categoryProductOrder: {},
    orderingCategoryId: null,
    orderingProductIds: [],
    orderingSaving: false,
    sidebarOpen: false,
    incomingOrderQueue: [],
    incomingRefundConfirmId: null,
    incomingActionBusy: false,
    ringtoneActive: false,
    ringtoneSilenced: false,
    audioBlocked: false
  };

  const ACK_STORAGE_KEY = 'goorganic-admin-acked-orders';
  function loadAckedOrderIds() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(ACK_STORAGE_KEY) || '[]');
      return new Set(Array.isArray(raw) ? raw : []);
    } catch {
      return new Set();
    }
  }
  const acknowledgedOrderIds = loadAckedOrderIds();
  function markOrderAcknowledged(orderId) {
    if (!orderId) return;
    acknowledgedOrderIds.add(orderId);
    try {
      sessionStorage.setItem(ACK_STORAGE_KEY, JSON.stringify(Array.from(acknowledgedOrderIds).slice(-200)));
    } catch {
      // Ignore storage quota issues
    }
  }

  const knownOrdersMap = new Map();
  let baselineLoaded = false;
  let orderPollTimer = null;
  let isPollingOrders = false;

  // Web Audio ringtone synthesizer — 4 rotating melodies that play until admin accepts or refunds
  const ORDER_RINGTONES = [
    {
      name: 'Harvest Bell',
      wave: 'triangle',
      gain: 0.24,
      notes: [
        [523.25, 0.0, 0.14],
        [659.25, 0.12, 0.14],
        [783.99, 0.24, 0.16],
        [1046.5, 0.38, 0.22],
        [783.99, 0.66, 0.14],
        [1046.5, 0.80, 0.28]
      ]
    },
    {
      name: 'Morning Marimba',
      wave: 'sine',
      gain: 0.28,
      notes: [
        [587.33, 0.0, 0.13],
        [739.99, 0.11, 0.13],
        [880.0, 0.22, 0.14],
        [1174.66, 0.34, 0.22],
        [880.0, 0.60, 0.13],
        [739.99, 0.72, 0.13],
        [1174.66, 0.86, 0.26]
      ]
    },
    {
      name: 'Counter Ring',
      wave: 'triangle',
      gain: 0.25,
      notes: [
        [987.77, 0.0, 0.09],
        [1318.51, 0.10, 0.11],
        [987.77, 0.26, 0.09],
        [1318.51, 0.36, 0.16],
        [987.77, 0.62, 0.09],
        [1318.51, 0.72, 0.18]
      ]
    },
    {
      name: 'Golden Chime',
      wave: 'sine',
      gain: 0.26,
      notes: [
        [440.0, 0.0, 0.16],
        [554.37, 0.14, 0.16],
        [659.25, 0.28, 0.18],
        [880.0, 0.44, 0.24],
        [1108.73, 0.70, 0.32]
      ]
    }
  ];

  let audioCtx = null;
  let ringInterval = null;
  let activeNodes = [];
  let activeToneIdx = Math.floor(Math.random() * ORDER_RINGTONES.length);

  function pickNextRandomToneIndex() {
    if (ORDER_RINGTONES.length <= 1) return 0;
    let next = activeToneIdx;
    while (next === activeToneIdx) {
      next = Math.floor(Math.random() * ORDER_RINGTONES.length);
    }
    activeToneIdx = next;
    return next;
  }

  function ensureAudioContext() {
    if (audioCtx) return audioCtx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
    return audioCtx;
  }

  function stopActiveOscillators() {
    for (const node of activeNodes) {
      try { node.stop(); } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
    }
    activeNodes = [];
  }

  function playRingBurst() {
    if (!state.ringtoneActive || state.ringtoneSilenced) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        state.audioBlocked = false;
        syncSoundBadges();
      }).catch(() => {});
    }
    if (ctx.state !== 'running') {
      state.audioBlocked = true;
      syncSoundBadges();
      return;
    }
    state.audioBlocked = false;

    const tone = ORDER_RINGTONES[activeToneIdx] || ORDER_RINGTONES[0];
    const baseTime = ctx.currentTime + 0.02;
    for (const [freq, offset, dur] of tone.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tone.wave || 'triangle';
      osc.frequency.setValueAtTime(freq, baseTime + offset);
      gain.gain.setValueAtTime(0.0001, baseTime + offset);
      gain.gain.exponentialRampToValueAtTime(tone.gain || 0.24, baseTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, baseTime + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(baseTime + offset);
      osc.stop(baseTime + offset + dur + 0.02);
      activeNodes.push(osc);
    }
    if (activeNodes.length > 36) activeNodes = activeNodes.slice(-18);
  }

  function startOrderRingtone() {
    state.ringtoneActive = true;
    state.ringtoneSilenced = false;
    pickNextRandomToneIndex();
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(() => {
        state.audioBlocked = false;
        playRingBurst();
        syncSoundBadges();
      }).catch(() => {
        state.audioBlocked = true;
        syncSoundBadges();
      });
    } else {
      playRingBurst();
    }
    if (!ringInterval) {
      ringInterval = setInterval(playRingBurst, 1750);
    }
    syncSoundBadges();
  }

  function stopOrderRingtone() {
    state.ringtoneActive = false;
    state.ringtoneSilenced = false;
    if (ringInterval) {
      clearInterval(ringInterval);
      ringInterval = null;
    }
    stopActiveOscillators();
    syncSoundBadges();
  }

  function unlockAudioGesture() {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        state.audioBlocked = false;
        if (state.ringtoneActive && !state.ringtoneSilenced) playRingBurst();
        syncSoundBadges();
      }).catch(() => {});
    } else {
      state.audioBlocked = false;
      syncSoundBadges();
    }
  }

  function syncSoundBadges() {
    const layer = root.querySelector('#incomingOrderLayer');
    const audioWarn = layer ? layer.querySelector('#incomingAudioWarnBtn') : null;
    if (audioWarn) {
      audioWarn.hidden = !state.audioBlocked || state.ringtoneSilenced;
    }
    const toneNameEl = layer ? layer.querySelector('#incomingTonePill') : null;
    const activeTone = ORDER_RINGTONES[activeToneIdx] || ORDER_RINGTONES[0];
    if (toneNameEl && activeTone) {
      toneNameEl.textContent = `Tone: ${activeTone.name}`;
    }
    const pill = root.querySelector('#soundReadyPill');
    if (pill) {
      if (state.ringtoneActive && !state.ringtoneSilenced) {
        pill.textContent = 'Ringtone Active';
        pill.className = 'admin-pill admin-pill-amber';
      } else if (state.audioBlocked) {
        pill.textContent = 'Click to Enable Sound';
        pill.className = 'admin-pill admin-pill-muted';
      } else {
        pill.textContent = 'Order Alerts On';
        pill.className = 'admin-pill admin-pill-green';
      }
    }
  }

  let titleFlashTimer = null;
  const baseDocumentTitle = document.title || 'Admin Portal — GoOrganic';
  function startTitleFlash(order) {
    if (titleFlashTimer) return;
    let toggle = false;
    titleFlashTimer = setInterval(() => {
      toggle = !toggle;
      const qOrder = state.incomingOrderQueue[0] || order;
      document.title = toggle && qOrder
        ? `NEW ORDER ${formatINR(qOrder.total)} (${qOrder.id})`
        : baseDocumentTitle;
    }, 1000);
  }
  function stopTitleFlash() {
    if (titleFlashTimer) {
      clearInterval(titleFlashTimer);
      titleFlashTimer = null;
    }
    document.title = baseDocumentTitle;
  }

  function fireBrowserOrderNotification(order, kind = 'new') {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !order) return;
    try {
      const isCancelled = kind === 'cancelled';
      const notif = new Notification(
        isCancelled ? `Order Cancelled by Customer: ${order.id}` : `New GoOrganic Order ${order.id}`,
        {
          body: isCancelled
            ? `${order.customerName || 'Customer'} cancelled ${order.id} (${formatINR(order.total)}) — do not pack or dispatch.`
            : `${order.customerName || 'Customer'} · ${formatINR(order.total)} (${formatPaymentLabel(order.paymentStatus)})`,
          tag: isCancelled ? `order-cancel-${order.id}` : `order-${order.id}`,
          requireInteraction: true
        }
      );
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
    } catch {
      // Ignore notification API errors on restricted browsers
    }
  }

  function isActionableIncomingOrder(order) {
    if (!order || !order.id) return false;
    const st = String(order.status || '');
    const pay = String(order.paymentStatus || '').toLowerCase();
    const dispatchStatus = String(order.porter?.status || 'awaiting_quote').toLowerCase();
    if (st === 'Cancelled' || st === 'Delivered' || pay === 'failed' || pay === 'refunded') return false;
    if (dispatchStatus !== 'awaiting_quote') return false;
    return pay === 'cod' || pay === 'paid';
  }

  function reconcileIncomingOrders(orders, { isInitial = false } = {}) {
    const incomingIds = new Set(orders.map((o) => o.id));
    let queueChanged = false;

    const filteredQueue = state.incomingOrderQueue.filter((q) => {
      if (!incomingIds.has(q.id)) {
        queueChanged = true;
        return false;
      }
      const latest = orders.find((o) => o.id === q.id);
      if (!latest) {
        queueChanged = true;
        return false;
      }
      if (q._alertType === 'cancelled_by_customer') {
        if (acknowledgedOrderIds.has('cancel:' + q.id)) {
          queueChanged = true;
          return false;
        }
        return true;
      }
      if (!isActionableIncomingOrder(latest)) {
        queueChanged = true;
        return false;
      }
      return true;
    });
    if (filteredQueue.length !== state.incomingOrderQueue.length) {
      state.incomingOrderQueue = filteredQueue;
      queueChanged = true;
    }

    const nowMs = Date.now();
    for (const order of orders) {
      const prev = knownOrdersMap.get(order.id);
      const pay = String(order.paymentStatus || '').toLowerCase();
      knownOrdersMap.set(order.id, { status: order.status, paymentStatus: pay });

      // Detect customer cancellation transition and alert admin just like a new order
      const cancelAckKey = 'cancel:' + order.id;
      const justCancelled = !isInitial && prev && prev.status !== 'Cancelled' && order.status === 'Cancelled';
      if (justCancelled && !acknowledgedOrderIds.has(cancelAckKey)) {
        const cancelAlert = { ...order, _alertType: 'cancelled_by_customer' };
        const existingIdx = state.incomingOrderQueue.findIndex((q) => q.id === order.id);
        if (existingIdx >= 0) {
          state.incomingOrderQueue[existingIdx] = cancelAlert;
        } else {
          state.incomingOrderQueue.push(cancelAlert);
        }
        queueChanged = true;
        fireBrowserOrderNotification(order, 'cancelled');
        continue;
      }

      if (acknowledgedOrderIds.has(order.id)) continue;
      if (!isActionableIncomingOrder(order)) continue;

      let shouldTrigger = false;
      if (isInitial) {
        // Alert immediately for unaccepted live COD/paid orders placed in the last 24 hours
        const createdMs = order.createdAt ? new Date(order.createdAt).getTime() : 0;
        if (!createdMs || nowMs - createdMs <= 24 * 60 * 60 * 1000) {
          shouldTrigger = true;
        }
      } else {
        const becamePaid = prev && prev.paymentStatus === 'pending' && pay === 'paid';
        const brandNew = !prev;
        if (brandNew || becamePaid) {
          shouldTrigger = true;
        }
      }

      if (shouldTrigger && !state.incomingOrderQueue.some((q) => q.id === order.id)) {
        state.incomingOrderQueue.push(order);
        queueChanged = true;
        if (!isInitial) fireBrowserOrderNotification(order);
      } else if (state.incomingOrderQueue.some((q) => q.id === order.id)) {
        state.incomingOrderQueue = state.incomingOrderQueue.map((q) => (q.id === order.id ? order : q));
      }
    }

    if (state.incomingOrderQueue.length > 0) {
      startTitleFlash(state.incomingOrderQueue[0]);
      if (!state.ringtoneActive && !state.ringtoneSilenced) {
        startOrderRingtone();
      }
    } else {
      stopTitleFlash();
      if (state.ringtoneActive) stopOrderRingtone();
    }

    if (queueChanged) {
      renderIncomingOrderLayer();
    }
  }

  function buildInventoryMap(products) {
    const map = {};
    for (const p of products) {
      map[p.id] = Number(p.stockQty ?? 0);
    }
    return map;
  }

  function categoryOptions() {
    const raw = Array.isArray(state.categories) ? [...state.categories] : [];
    const tops = raw.filter((c) => !c.parentId);
    const topIds = new Set(tops.map((c) => c.id));
    const byParent = new Map();
    const orphans = [];
    for (const c of raw) {
      if (!c.parentId) continue;
      if (topIds.has(c.parentId)) {
        if (!byParent.has(c.parentId)) byParent.set(c.parentId, []);
        byParent.get(c.parentId).push(c);
      } else {
        orphans.push(c);
      }
    }
    const ordered = [];
    for (const t of tops) {
      ordered.push(t);
      for (const kid of (byParent.get(t.id) || [])) ordered.push(kid);
    }
    return ordered.concat(orphans);
  }

  function categoryLabel(c, byId = null) {
    if (!c) return '';
    if (!c.parentId) return c.name;
    const map = byId || new Map(state.categories.map((x) => [x.id, x]));
    const parent = map.get(c.parentId);
    return parent ? `${parent.name} → ${c.name}` : `↳ ${c.name}`;
  }

  async function refreshAllData(silent = false) {
    if (!silent) {
      state.loading = true;
      state.loadError = '';
      render();
    }
    try {
      const [catRes, ordRes, movRes, ticketRes, subRes, teamRes, pubCfg, siteCfg] = await Promise.all([
        fetchAdminCatalog(),
        fetchAdminOrders(),
        fetchAdminInventoryMovements().catch(() => ({ movements: [] })),
        fetchAdminSupportTickets().catch(() => ({ tickets: [] })),
        fetchNewsletterSubscribers().catch(() => ({ subscribers: [] })),
        fetchAdminTeam().catch(() => ({ admins: [], isPrimaryAdmin: false, primaryAdminEmail: 'organicstorego@gmail.com' })),
        fetchPublicSystemStatus().catch(() => null),
        fetchSiteConfig().catch(() => null)
      ]);
      state.categories = Array.isArray(catRes.categories) ? catRes.categories : [];
      state.products = Array.isArray(catRes.products) ? catRes.products : [];
      state.inventory = buildInventoryMap(state.products);
      state.inventoryMovements = Array.isArray(movRes.movements) ? movRes.movements : [];
      state.orders = Array.isArray(ordRes.orders) ? ordRes.orders : [];
      state.profiles = Array.isArray(ordRes.profiles) ? ordRes.profiles : [];
      state.supportTickets = Array.isArray(ticketRes.tickets) ? ticketRes.tickets : [];
      state.newsletterSubscribers = Array.isArray(subRes.subscribers) ? subRes.subscribers : [];
      state.adminTeam = Array.isArray(teamRes.admins) ? teamRes.admins : [];
      state.isPrimaryAdmin = Boolean(teamRes.isPrimaryAdmin) || String(user.email || '').trim().toLowerCase() === 'organicstorego@gmail.com';
      state.primaryAdminEmail = teamRes.primaryAdminEmail || 'organicstorego@gmail.com';
      state.systemStatus = pubCfg;
      state.categoryProductOrder = (siteCfg && typeof siteCfg.categoryProductOrder === 'object' && siteCfg.categoryProductOrder)
        ? siteCfg.categoryProductOrder
        : {};
      state.loadError = '';
      reconcileIncomingOrders(state.orders, { isInitial: !baselineLoaded });
      baselineLoaded = true;
    } catch (err) {
      state.loadError = err.message || 'Could not connect to Supabase backend';
      if (!silent) showToast(state.loadError);
    } finally {
      state.loading = false;
      render();
    }
  }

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

    // 7-day local-timezone sales & order analytics
    const toLocalDayKey = (val) => {
      const dt = val instanceof Date ? val : new Date(val);
      if (Number.isNaN(dt.getTime())) return String(val || '').slice(0, 10);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };

    const dayBuckets = [];
    const bucketMap = new Map();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const iso = toLocalDayKey(d);
      const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
      const dateShort = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      const entry = { iso, label, dateShort, orders: 0, cancelled: 0, revenue: 0 };
      dayBuckets.push(entry);
      bucketMap.set(iso, entry);
    }
    const productSales = new Map();
    let paidOnlineCount = 0;
    let paidOnlineTotal = 0;
    let codCount = 0;
    let codTotal = 0;
    let cancelledCount = 0;
    let cancelledTotal = 0;
    let refundedCount = 0;
    let refundedTotal = 0;

    for (const order of state.orders) {
      const pay = String(order.paymentStatus || '').toLowerCase();
      const st = String(order.status || '');
      const ordTotal = Number(order.total || 0);
      const dateKey = toLocalDayKey(order.createdAt || order.date);
      const bucket = bucketMap.get(dateKey);

      if (st === 'Cancelled') {
        cancelledCount += 1;
        cancelledTotal += ordTotal;
        if (bucket) bucket.cancelled += 1;
      }
      if (pay === 'refunded') {
        refundedCount += 1;
        refundedTotal += ordTotal;
      } else if (pay === 'paid') {
        paidOnlineCount += 1;
        paidOnlineTotal += ordTotal;
      } else if (pay === 'cod') {
        codCount += 1;
        codTotal += ordTotal;
      }

      if (st !== 'Cancelled') {
        if (bucket) {
          bucket.orders += 1;
          bucket.revenue += ordTotal;
        }
        for (const item of (order.items || [])) {
          const key = item.name || getProductName(item.productId);
          const qty = Number(item.qty || item.quantity || 1);
          const rev = Number(item.lineTotal != null ? item.lineTotal : (Number(item.price || 0) * qty));
          const prev = productSales.get(key) || { name: key, qty: 0, revenue: 0 };
          prev.qty += qty;
          prev.revenue += rev;
          productSales.set(key, prev);
        }
      }
    }

    const maxDayRev = Math.max(100, ...dayBuckets.map((b) => b.revenue));
    const weekRevenue = dayBuckets.reduce((s, b) => s + b.revenue, 0);
    const weekOrders = dayBuckets.reduce((s, b) => s + b.orders, 0);
    const activeOrdersCount = Math.max(0, state.orders.length - cancelledCount);
    const fulfillmentRate = state.orders.length ? Math.round((activeOrdersCount / state.orders.length) * 100) : 100;
    const topProducts = Array.from(productSales.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    const maxTopProdRev = Math.max(1, ...topProducts.map((p) => p.revenue));
    const activeSubs = (state.newsletterSubscribers || []).filter((s) => s.status === 'subscribed').length;

    const svgW = 540;
    const svgH = 210;
    const padL = 48;
    const padR = 14;
    const padT = 24;
    const padB = 42;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const colW = plotW / 7;
    const barW = Math.min(34, colW * 0.52);

    const gridTicks = [0, 0.5, 1].map((frac) => {
      const y = Math.round(padT + plotH * (1 - frac));
      const val = Math.round(maxDayRev * frac);
      const label = val >= 1000 ? `₹${(val / 1000).toFixed(1).replace(/\.0$/, '')}k` : `₹${val}`;
      return { y, label };
    });

    const barEls = dayBuckets.map((b, idx) => {
      const cx = padL + colW * idx + colW / 2;
      const barX = Math.round(cx - barW / 2);
      const barH = b.revenue > 0 ? Math.max(10, Math.round((b.revenue / maxDayRev) * plotH)) : 4;
      const barY = Math.round(padT + plotH - barH);
      const fill = b.revenue > 0 ? '#089048' : '#E2DFD1';
      const valText = b.revenue > 0 ? formatINR(b.revenue) : (b.cancelled > 0 ? `${b.cancelled} canc.` : '');
      return `
        <g>
          <title>${escapeHtml(`${b.dateShort}: ${b.orders} active order(s), ${formatINR(b.revenue)} (${b.cancelled} cancelled)`)}</title>
          ${valText ? `<text x="${cx}" y="${Math.max(12, barY - 6)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${b.revenue > 0 ? '#075C35' : '#8a6230'}">${escapeHtml(valText)}</text>` : ''}
          <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="6" fill="${fill}"></rect>
          <text x="${cx}" y="${svgH - 22}" text-anchor="middle" font-size="11" font-weight="700" fill="#303A33">${escapeHtml(b.label)}</text>
          <text x="${cx}" y="${svgH - 8}" text-anchor="middle" font-size="9.5" fill="#788076">${escapeHtml(b.dateShort)}</text>
        </g>
      `;
    }).join('');

    const mixRows = [
      { label: 'Online Paid', count: paidOnlineCount, total: paidOnlineTotal, color: '#089048' },
      { label: 'Cash on Delivery', count: codCount, total: codTotal, color: '#2f5484' },
      { label: 'Cancelled', count: cancelledCount, total: cancelledTotal, color: '#d97706' },
      { label: 'Refunded', count: refundedCount, total: refundedTotal, color: '#b42318' }
    ];
    const totalMixCount = Math.max(1, state.orders.length);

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
          <div class="admin-kpi-sub">${metrics.pendingDispatch} awaiting dispatch · ${fulfillmentRate}% active</div>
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

      <section class="admin-panel" style="margin-bottom:16px;">
        <div class="admin-panel-head">
          <div>
            <h2>Store Analytics &amp; Revenue Graph (Last 7 Days)</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">
              7-Day Revenue: <strong>${formatINR(weekRevenue)}</strong> &middot;
              7-Day Active Orders: <strong>${weekOrders}</strong> &middot;
              Completion Rate: <strong>${fulfillmentRate}%</strong>
            </p>
          </div>
          <span class="admin-pill admin-pill-green">${state.profiles.length} customers &middot; ${activeSubs} subscribers</span>
        </div>

        <div class="admin-grid-2" style="align-items:start;">
          <div style="background:#FFF8ED;border:1px solid #F0E6D8;border-radius:14px;padding:12px 14px;">
            <svg viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block;height:auto;max-height:230px;" role="img" aria-label="7-day store revenue bar graph">
              ${gridTicks.map((t) => `
                <line x1="${padL}" y1="${t.y}" x2="${svgW - padR}" y2="${t.y}" stroke="#E6DEC9" stroke-dasharray="3 3" stroke-width="1"></line>
                <text x="${padL - 8}" y="${t.y + 4}" text-anchor="end" font-size="10" fill="#788076">${escapeHtml(t.label)}</text>
              `).join('')}
              ${barEls}
            </svg>
          </div>

          <div style="display:flex;flex-direction:column;gap:16px;">
            <div>
              <strong style="font-size:13px;color:var(--forest);">Payment &amp; Order Breakdown</strong>
              <div class="admin-breakdown-list" style="margin-top:8px;">
                ${mixRows.map((row) => {
                  const pct = Math.round((row.count / totalMixCount) * 100);
                  return `
                    <div class="admin-breakdown-row">
                      <div class="admin-breakdown-meta">
                        <span>${escapeHtml(row.label)} <small class="admin-subtext" style="display:inline;">(${row.count} &middot; ${pct}%)</small></span>
                        <strong>${formatINR(row.total)}</strong>
                      </div>
                      <div class="admin-bar-track">
                        <div class="admin-bar-fill" style="width:${row.count ? Math.max(4, pct) : 0}%;background:${row.color};"></div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>

            <div>
              <strong style="font-size:13px;color:var(--forest);">Top Selling Products</strong>
              ${topProducts.length ? `
                <div class="admin-breakdown-list" style="margin-top:8px;">
                  ${topProducts.map((tp) => {
                    const pct = Math.round((tp.revenue / maxTopProdRev) * 100);
                    return `
                      <div class="admin-breakdown-row">
                        <div class="admin-breakdown-meta">
                          <span>${escapeHtml(tp.name)} <small class="admin-subtext" style="display:inline;">(${tp.qty} sold)</small></span>
                          <strong>${formatINR(tp.revenue)}</strong>
                        </div>
                        <div class="admin-bar-track">
                          <div class="admin-bar-fill" style="width:${Math.max(8, pct)}%;"></div>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : `<p class="admin-subtext" style="margin-top:8px;">Top selling products will appear here once orders are placed.</p>`}
            </div>
          </div>
        </div>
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
                ${state.orders.length ? state.orders.slice(0, 5).map((order) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(order.id)}</strong>
                      <span class="admin-subtext">${escapeHtml(formatDateIN(order.date) || order.date)}</span>
                    </td>
                    <td>${escapeHtml(order.customerName || 'Customer')}</td>
                    <td><strong>${formatINR(order.total)}</strong></td>
                    <td><span class="admin-pill ${statusPillClass(order.status)}">${escapeHtml(order.status)}</span></td>
                  </tr>
                `).join('') : `
                  <tr><td colspan="4" class="admin-subtext" style="text-align:center;padding:20px;">No orders yet.</td></tr>
                `}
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
          ` : `<p class="admin-subtext">${state.products.length ? 'All products are well stocked.' : 'No products in catalogue yet.'}</p>`}
        </section>

        <section class="admin-panel" style="grid-column:1 / -1;">
          <div class="admin-panel-head">
            <div>
              <h2>Admin Team &amp; Access Control</h2>
              <p class="admin-subtext" style="margin:4px 0 0;">
                Primary Admin: <strong>${escapeHtml(state.primaryAdminEmail)}</strong>
                ${state.isPrimaryAdmin ? ' — You can add new admins, promote existing accounts, or revoke admin access.' : ' — Only the primary admin can add or remove admins.'}
              </p>
            </div>
            <span class="admin-pill ${state.isPrimaryAdmin ? 'admin-pill-green' : 'admin-pill-muted'}">
              ${state.isPrimaryAdmin ? 'Primary Admin' : 'Standard Admin'}
            </span>
          </div>

          ${state.teamMsg ? `
            <div class="admin-panel" style="margin:0 0 12px;padding:10px 12px;border-color:${state.teamOk ? '#16a34a' : '#d92d20'};background:${state.teamOk ? '#f0fdf4' : '#fef2f2'};">
              ${escapeHtml(state.teamMsg)}
            </div>
          ` : ''}

          <div class="admin-table-wrap" style="margin-bottom:${state.isPrimaryAdmin ? '16px' : '0'};">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${state.adminTeam.length ? state.adminTeam.map((adm) => `
                  <tr>
                    <td><strong>${escapeHtml(adm.name || 'Admin')}</strong></td>
                    <td>${escapeHtml(adm.email)}</td>
                    <td>
                      <span class="admin-pill ${adm.isPrimary ? 'admin-pill-green' : 'admin-pill-blue'}">
                        ${adm.isPrimary ? 'Primary Admin' : 'Admin'}
                      </span>
                    </td>
                    <td>
                      ${adm.isPrimary
                        ? '<span class="admin-subtext">Protected</span>'
                        : (state.isPrimaryAdmin
                            ? `<button type="button" class="admin-btn admin-btn-danger admin-btn-sm" data-revoke-admin="${escapeHtml(adm.id)}" data-revoke-email="${escapeHtml(adm.email)}" ${state.teamBusy ? 'disabled' : ''}>Revoke Admin</button>`
                            : '<span class="admin-subtext">—</span>')}
                    </td>
                  </tr>
                `).join('') : `
                  <tr><td colspan="4" class="admin-subtext" style="text-align:center;padding:16px;">No admin accounts found.</td></tr>
                `}
              </tbody>
            </table>
          </div>

          ${state.isPrimaryAdmin ? `
            <form id="addAdminForm" class="admin-form-grid">
              <label class="admin-field">
                <span>Full Name</span>
                <input type="text" id="newAdminNameInput" required maxlength="120" placeholder="Enter admin full name">
              </label>
              <label class="admin-field">
                <span>Admin Email</span>
                <input type="email" id="newAdminEmailInput" required maxlength="160" placeholder="Enter admin email">
              </label>
              <label class="admin-field">
                <span>Phone Number (Optional)</span>
                <input type="tel" id="newAdminPhoneInput" maxlength="24" placeholder="Enter phone number">
              </label>
              <label class="admin-field">
                <span>Temporary Password (min 6 chars for new users)</span>
                <input type="password" id="newAdminPasswordInput" minlength="6" autocomplete="new-password" placeholder="Enter temporary password">
              </label>
              <div class="is-full" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="admin-subtext">If the email already has a customer account, they will be promoted to Admin immediately.</span>
                <button type="submit" class="admin-btn admin-btn-primary" ${state.teamBusy ? 'disabled' : ''}>
                  ${state.teamBusy ? 'Adding Admin…' : '+ Add / Promote Admin'}
                </button>
              </div>
            </form>
          ` : ''}
        </section>
      </div>
    `;
  }

  function filterOrders() {
    const query = state.orderSearch.trim().toLowerCase();
    return state.orders.filter((order) => {
      const matchesStatus = state.orderFilter === 'All' || order.status === state.orderFilter;
      if (!matchesStatus) return false;
      const payStatus = String(order.paymentStatus || '').toLowerCase();
      if (state.orderPaymentFilter !== 'All' && payStatus !== state.orderPaymentFilter) return false;
      if (!query) return true;
      const tracking = (order.porter && order.porter.trackingId) || '';
      const hay = `${order.id} ${order.customerName || ''} ${order.customerEmail || ''} ${order.customerPhone || ''} ${order.deliveryAddress || ''} ${tracking}`.toLowerCase();
      return hay.includes(query);
    });
  }

  function renderOrdersTableHtml() {
    const filtered = filterOrders();

    return `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer &amp; Drop</th>
              <th>Total</th>
              <th>Payment</th>
              <th>Order Stage</th>
              <th>Dispatch</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length ? filtered.map((order) => {
              const itemCount = order.items.reduce((sum, i) => sum + Number(i.qty || i.quantity || 1), 0);
              const coords = order.deliveryAddressObj && order.deliveryAddressObj.coordinates;
              const hasGps = Boolean(coords && Number.isFinite(Number(coords.lat)) && Number.isFinite(Number(coords.lng)));
              const mapsUrl = buildMapsUrl(coords, order.deliveryAddress);
              const porter = order.porter || {};
              const dispatchStatus = porter.status || 'awaiting_quote';
              const quickNext = order.status === 'Pending' && order.paymentStatus === 'paid'
                ? { status: 'Processing', label: 'Accept' }
                : order.status === 'Out for Delivery'
                  ? { status: 'Delivered', label: 'Delivered' }
                  : null;
              return `
                <tr>
                  <td>
                    <strong>${escapeHtml(order.id)}</strong>
                    <span class="admin-subtext">${escapeHtml(formatDateTimeIN(order.createdAt) || formatDateIN(order.date) || order.date)}</span>
                  </td>
                  <td>
                    <strong style="font-size:14px;">${escapeHtml(order.customerName || 'Customer')}</strong>
                    <span class="admin-subtext" style="font-weight:700;color:var(--forest);">
                      ${order.customerPhone ? `<a class="admin-inline-link" href="tel:${escapeHtml(order.customerPhone)}">${escapeHtml(order.customerPhone)}</a>` : 'No phone'}
                      ${order.customerEmail ? ` &middot; ${escapeHtml(order.customerEmail)}` : ''}
                    </span>
                    <span class="admin-subtext admin-addr-clamp" title="${escapeHtml(order.deliveryAddress || '')}">
                      ${escapeHtml(order.deliveryAddress || 'Address not specified')}
                      ${hasGps && mapsUrl ? ` &middot; <a class="admin-inline-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">GPS Pin</a>` : ''}
                    </span>
                  </td>
                  <td>
                    <strong>${formatINR(order.total)}</strong>
                    <span class="admin-subtext">${itemCount} ${itemCount === 1 ? 'item' : 'items'} &middot; ${escapeHtml(order.paymentMethod || '—')}</span>
                  </td>
                  <td>
                    <span class="admin-pill ${statusPillClass(order.paymentStatus)}">${escapeHtml(formatPaymentLabel(order.paymentStatus))}</span>
                  </td>
                  <td>
                    <select class="admin-select" data-order-status="${escapeHtml(order.id)}" aria-label="Order status for ${escapeHtml(order.id)}">
                      ${ORDER_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${order.status === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                    </select>
                  </td>
                  <td>
                    <span class="admin-pill ${statusPillClass(dispatchStatus)}">
                      ${escapeHtml(formatDispatchStatus(dispatchStatus))}
                    </span>
                    <span class="admin-subtext">
                      ${escapeHtml(formatDispatchProvider(porter.provider))}${porter.trackingId ? ` &middot; ${escapeHtml(porter.trackingId)}` : ''}
                    </span>
                  </td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="admin-btn admin-btn-primary admin-btn-sm" data-open-order="${escapeHtml(order.id)}">
                        ${order.status === 'Processing' ? 'Dispatch' : 'Manage'}
                      </button>
                      ${quickNext ? `<button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-quick-order-status="${escapeHtml(quickNext.status)}" data-order-id="${escapeHtml(order.id)}">${escapeHtml(quickNext.label)}</button>` : ''}
                      ${state.isPrimaryAdmin ? `<button type="button" class="admin-btn admin-btn-danger admin-btn-sm" data-delete-order="${escapeHtml(order.id)}">Delete</button>` : ''}
                    </div>
                  </td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="7" class="admin-subtext" style="text-align:center;padding:28px;">No orders match the selected queue or search filter.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderOrders() {
    const filteredCount = filterOrders().length;
    const countBy = (st) => state.orders.filter((o) => o.status === st).length;
    const confirmedRevenue = state.orders
      .filter((o) => o.status !== 'Cancelled' && String(o.paymentStatus || '').toLowerCase() !== 'failed')
      .reduce((sum, o) => sum + Number(o.total || 0), 0);

    const queueTabs = [
      { id: 'All', label: 'All Orders', count: state.orders.length },
      { id: 'Processing', label: 'Ready to Dispatch', count: countBy('Processing') },
      { id: 'Out for Delivery', label: 'Out for Delivery', count: countBy('Out for Delivery') },
      { id: 'Pending', label: 'Pending Payment', count: countBy('Pending') },
      { id: 'Delivered', label: 'Delivered', count: countBy('Delivered') },
      { id: 'Cancelled', label: 'Cancelled', count: countBy('Cancelled') }
    ];

    return `
      <section class="admin-kpi-grid admin-dispatch-kpis">
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Ready to Dispatch</div>
          <div class="admin-kpi-value">${countBy('Processing')}</div>
          <div class="admin-kpi-sub">Paid or Cash on Delivery confirmed orders to pack</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Out for Delivery</div>
          <div class="admin-kpi-value">${countBy('Out for Delivery')}</div>
          <div class="admin-kpi-sub">Active riders &amp; pickups in transit</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Awaiting Payment</div>
          <div class="admin-kpi-value">${countBy('Pending')}</div>
          <div class="admin-kpi-sub">Unpaid / pending online checkouts</div>
        </article>
        <article class="admin-kpi-card">
          <div class="admin-kpi-label">Delivered &amp; Active Value</div>
          <div class="admin-kpi-value">${formatINR(confirmedRevenue)}</div>
          <div class="admin-kpi-sub">${countBy('Delivered')} completed deliveries</div>
        </article>
      </section>

      <section class="admin-panel">
        <div class="admin-queue-tabs" role="tablist" aria-label="Order dispatch queues">
          ${queueTabs.map((tab) => `
            <button type="button" class="admin-queue-tab ${state.orderFilter === tab.id ? 'active' : ''}" data-order-queue="${escapeHtml(tab.id)}">
              <span>${escapeHtml(tab.label)}</span>
              <span class="admin-queue-count">${tab.count}</span>
            </button>
          `).join('')}
        </div>

        <div class="admin-toolbar" style="margin-bottom:14px;">
          <div class="admin-toolbar-group">
            <input class="admin-input admin-search-input" type="search" id="orderSearchInput" placeholder="Search order ID, customer, phone, address, tracking ID…" value="${escapeHtml(state.orderSearch)}" autocomplete="off">
            <select class="admin-select" id="orderStatusFilter">
              <option value="All" ${state.orderFilter === 'All' ? 'selected' : ''}>All stages</option>
              ${ORDER_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${state.orderFilter === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
            </select>
            <select class="admin-select" id="orderPaymentFilter">
              <option value="All" ${state.orderPaymentFilter === 'All' ? 'selected' : ''}>All payments</option>
              ${PAYMENT_STATUSES.map((p) => `<option value="${escapeHtml(p)}" ${state.orderPaymentFilter === p ? 'selected' : ''}>${escapeHtml(formatPaymentLabel(p))}</option>`).join('')}
            </select>
          </div>
          <div class="admin-toolbar-group">
            <span class="admin-subtext" id="ordersCountNote">${filteredCount} order(s) shown</span>
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="refreshOrdersBtn">Refresh</button>
            ${state.isPrimaryAdmin ? `<button type="button" class="admin-btn admin-btn-danger admin-btn-sm" id="clearLastMonthOrdersBtn">Clear Last Month</button>` : ''}
          </div>
        </div>

        <div id="ordersResults">${renderOrdersTableHtml()}</div>
      </section>
    `;
  }

  function getAdminCatScopeIds(catId) {
    const scope = new Set();
    if (!catId || catId === 'all') return scope;
    const queue = [catId];
    while (queue.length) {
      const curr = queue.shift();
      if (!curr || scope.has(curr)) continue;
      scope.add(curr);
      for (const c of state.categories) {
        if (c && c.parentId === curr && !scope.has(c.id)) queue.push(c.id);
      }
    }
    return scope;
  }

  function filterProducts() {
    const query = state.productSearch.trim().toLowerCase();
    const catScope = getAdminCatScopeIds(state.productCategory);
    return state.products.filter((p) => {
      const matchesCat = state.productCategory === 'all' || catScope.has(p.categoryId);
      if (!matchesCat) return false;
      if (!query) return true;
      const hay = `${p.name || ''} ${p.id || ''} ${p.unit || ''} ${p.tag || ''} ${p.categoryName || ''} ${p.desc || ''}`.toLowerCase();
      return hay.includes(query);
    });
  }

  function renderProductsTableHtml() {
    const filtered = filterProducts();
    const hasFilter = Boolean(state.productSearch.trim() || state.productCategory !== 'all');

    return `
      <div class="admin-inv-summary" style="margin-top:0;margin-bottom:14px;padding-top:0;border-top:0;">
        <span><strong>${filtered.length}</strong> ${filtered.length === 1 ? 'product' : 'products'} shown</span>
        ${state.productSearch.trim() ? `<span>&middot; matching "${escapeHtml(state.productSearch.trim())}"</span>` : ''}
      </div>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              <th>Price</th>
              <th>Database</th>
              <th>Stock</th>
              <th>Flags</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length ? filtered.map((p) => {
              return `
                <tr>
                  <td>
                    <div class="admin-product-cell">
                      ${p.img ? `<img class="admin-product-thumb" src="${escapeHtml(p.img)}" alt="">` : '<div class="admin-product-thumb" style="display:grid;place-items:center;background:#E8F5EC;color:#36A968;font-size:11px;">No img</div>'}
                      <div>
                        <strong>${escapeHtml(p.name)}</strong>
                        <span class="admin-subtext">${escapeHtml(p.id)} · ${escapeHtml(p.unit || '')}</span>
                        <span class="admin-subtext" style="display:block;max-width:300px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${p.desc ? '#5d675b' : '#b24328'};">${escapeHtml(p.desc || 'No description added yet')}</span>
                      </div>
                    </div>
                  </td>
                  <td>${escapeHtml(p.categoryName || p.categoryId)}</td>
                  <td><strong>${formatINR(p.price)}</strong></td>
                  <td>
                    <span class="admin-pill ${p.isActive ? 'admin-pill-green' : 'admin-pill-muted'}">${p.isActive ? 'Live DB' : 'Archived'}</span>
                  </td>
                  <td>
                    <button class="admin-btn admin-btn-sm ${p.inStock ? 'admin-btn-secondary' : 'admin-btn-danger'}" data-toggle-stock="${escapeHtml(p.id)}">
                      ${p.inStock ? `In Stock (${Number(p.stockQty ?? 0)})` : 'Out of Stock'}
                    </button>
                  </td>
                  <td>
                    <span class="admin-pill ${p.isFeatured ? 'admin-pill-green' : 'admin-pill-muted'}">${p.isFeatured ? 'Featured' : 'Standard'}</span>
                  </td>
                  <td>
                    <div style="display:flex;gap:6px;">
                      <button class="admin-btn admin-btn-secondary admin-btn-sm" data-edit-product="${escapeHtml(p.id)}">Edit</button>
                      <button class="admin-btn admin-btn-danger admin-btn-sm" data-delete-product="${escapeHtml(p.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="7" class="admin-subtext" style="text-align:center;padding:24px;">${hasFilter ? 'No products match the current search or category filter.' : 'No products in Supabase yet. Click + Add Product to add one.'}</td></tr>
            `}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderProducts() {
    const cats = categoryOptions();
    return `
      <section class="admin-panel">
        <div class="admin-toolbar" style="margin-bottom:14px;">
          <div class="admin-toolbar-group">
            <input class="admin-input admin-search-input" type="search" id="productSearchInput" placeholder="Search product name, SKU, unit, or category…" value="${escapeHtml(state.productSearch)}" autocomplete="off">
            <select class="admin-select" id="productCatFilter">
              <option value="all" ${state.productCategory === 'all' ? 'selected' : ''}>All categories (${cats.length})</option>
              ${cats.map((c) => `<option value="${escapeHtml(c.id)}" ${state.productCategory === c.id ? 'selected' : ''}>${escapeHtml(categoryLabel(c))}</option>`).join('')}
            </select>
          </div>
          <div class="admin-toolbar-group">
            <button class="admin-btn admin-btn-secondary" id="addCategoryBtn">+ Add Category</button>
            <button class="admin-btn admin-btn-primary" id="addProductBtn">+ Add Product</button>
          </div>
        </div>

        <div id="productsResults">${renderProductsTableHtml()}</div>
      </section>
    `;
  }

  function filterInventoryProducts() {
    const query = state.inventorySearch.trim().toLowerCase();
    const catScope = getAdminCatScopeIds(state.inventoryCategory);
    return state.products.filter((p) => {
      if (state.inventoryCategory !== 'all' && !catScope.has(p.categoryId)) {
        return false;
      }
      if (query) {
        const hay = `${p.name || ''} ${p.id || ''} ${p.unit || ''} ${p.tag || ''} ${p.categoryName || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      const qty = Number(state.inventory[p.id] ?? 0);
      if (state.inventoryFilter === 'low') return qty <= LOW_STOCK_THRESHOLD;
      if (state.inventoryFilter === 'out') return qty === 0 || !p.inStock;
      return true;
    });
  }

  function groupProductsByCategory(products) {
    const groups = new Map();
    const byId = new Map(state.categories.map((x) => [x.id, x]));
    for (const c of categoryOptions()) {
      groups.set(c.id, {
        id: c.id,
        name: categoryLabel(c, byId),
        items: [],
        totalUnits: 0,
        lowCount: 0,
        outCount: 0
      });
    }

    for (const p of products) {
      const catId = p.categoryId || 'uncategorized';
      if (!groups.has(catId)) {
        groups.set(catId, {
          id: catId,
          name: p.categoryName || 'Other Products',
          items: [],
          totalUnits: 0,
          lowCount: 0,
          outCount: 0
        });
      }
      const group = groups.get(catId);
      const qty = Number(state.inventory[p.id] ?? 0);
      group.items.push(p);
      group.totalUnits += qty;
      if (qty === 0 || !p.inStock) group.outCount += 1;
      else if (qty <= LOW_STOCK_THRESHOLD) group.lowCount += 1;
    }

    return Array.from(groups.values()).filter((g) => g.items.length > 0);
  }

  function renderInventoryResultsHtml() {
    const filtered = filterInventoryProducts();
    const groups = groupProductsByCategory(filtered);
    const totalVisibleUnits = filtered.reduce((sum, p) => sum + Number(state.inventory[p.id] ?? 0), 0);
    const isSearching = Boolean(state.inventorySearch.trim());

    return `
      <div class="admin-inv-summary" style="margin-bottom:14px;">
        <span><strong>${groups.length}</strong> ${groups.length === 1 ? 'category' : 'categories'}</span>
        <span>&middot;</span>
        <span><strong>${filtered.length}</strong> SKUs</span>
        <span>&middot;</span>
        <span><strong>${totalVisibleUnits.toLocaleString('en-IN')}</strong> units available</span>
        ${isSearching ? `<span>&middot; matching "${escapeHtml(state.inventorySearch.trim())}"</span>` : ''}
      </div>

      ${groups.length ? `
        <div class="admin-inv-categories">
          ${groups.map((group) => {
            const collapsed = !isSearching && state.collapsedInvCategories.has(group.id);
            return `
              <section class="admin-panel admin-inv-category-card">
                <div class="admin-inv-cat-head">
                  <div>
                    <h3>${escapeHtml(group.name)}</h3>
                    <span class="admin-subtext">${group.items.length} ${group.items.length === 1 ? 'SKU' : 'SKUs'} &middot; ${group.totalUnits.toLocaleString('en-IN')} units in stock</span>
                  </div>
                  <div class="admin-inv-cat-actions">
                    ${group.outCount ? `<span class="admin-pill admin-pill-red">${group.outCount} out of stock</span>` : ''}
                    ${group.lowCount ? `<span class="admin-pill admin-pill-amber">${group.lowCount} low stock</span>` : ''}
                    ${!group.outCount && !group.lowCount ? `<span class="admin-pill admin-pill-green">All healthy</span>` : ''}
                    <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-toggle-inv-cat="${escapeHtml(group.id)}">
                      ${collapsed ? 'Expand' : 'Collapse'}
                    </button>
                  </div>
                </div>
                ${collapsed ? '' : `
                  <div class="admin-table-wrap">
                    <table class="admin-table">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Status</th>
                          <th>Units Available</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${group.items.map((p) => {
                          const qty = Number(state.inventory[p.id] ?? 0);
                          const pill = qty === 0 || !p.inStock
                            ? ['admin-pill-red', 'Out of stock']
                            : qty <= LOW_STOCK_THRESHOLD
                              ? ['admin-pill-amber', 'Low stock']
                              : ['admin-pill-green', 'Healthy'];
                          return `
                            <tr>
                              <td>
                                <strong>${escapeHtml(p.name)}</strong>
                                <span class="admin-subtext">${escapeHtml(p.id)}${p.unit ? ` &middot; ${escapeHtml(p.unit)}` : ''}</span>
                              </td>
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
                `}
              </section>
            `;
          }).join('')}
        </div>
      ` : `
        <section class="admin-panel">
          <p class="admin-subtext" style="text-align:center;padding:24px;margin:0;">No inventory items match the selected category or search filter.</p>
        </section>
      `}
    `;
  }

  function renderInventory() {
    const cats = categoryOptions();
    const categorySkuCounts = state.products.reduce((acc, p) => {
      const key = p.categoryId || 'uncategorized';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    const filtered = filterInventoryProducts();
    const groups = groupProductsByCategory(filtered);
    const anyExpanded = groups.some((g) => !state.collapsedInvCategories.has(g.id));

    return `
      <section class="admin-panel">
        <div class="admin-toolbar">
          <div class="admin-toolbar-group">
            <input class="admin-input admin-search-input" type="search" id="inventorySearchInput" placeholder="Search inventory by name, SKU, unit, or category…" value="${escapeHtml(state.inventorySearch)}" autocomplete="off">
            <select class="admin-select" id="inventoryCatFilter">
              <option value="all" ${state.inventoryCategory === 'all' ? 'selected' : ''}>All categories (${cats.length})</option>
              ${cats.map((c) => {
                const directCnt = categorySkuCounts[c.id] || 0;
                const childCnt = cats.filter((sub) => sub.parentId === c.id).reduce((s, sub) => s + (categorySkuCounts[sub.id] || 0), 0);
                return `<option value="${escapeHtml(c.id)}" ${state.inventoryCategory === c.id ? 'selected' : ''}>${escapeHtml(categoryLabel(c))} (${directCnt + childCnt})</option>`;
              }).join('')}
            </select>
            <select class="admin-select" id="inventoryFilter">
              <option value="all" ${state.inventoryFilter === 'all' ? 'selected' : ''}>All SKUs (${state.products.length})</option>
              <option value="low" ${state.inventoryFilter === 'low' ? 'selected' : ''}>Low stock (&le; ${LOW_STOCK_THRESHOLD})</option>
              <option value="out" ${state.inventoryFilter === 'out' ? 'selected' : ''}>Out of stock</option>
            </select>
          </div>
          <div class="admin-toolbar-group">
            ${groups.length > 1 ? `<button class="admin-btn admin-btn-secondary admin-btn-sm" id="inventoryToggleAllBtn">${anyExpanded ? 'Collapse all' : 'Expand all'}</button>` : ''}
            <button class="admin-btn admin-btn-secondary admin-btn-sm" id="restockLowBtn">Restock low SKUs (+20)</button>
          </div>
        </div>
      </section>

      <div id="inventoryResults">${renderInventoryResultsHtml()}</div>

      <section class="admin-panel" style="margin-top:4px;">
        <div class="admin-panel-head">
          <h2>Recent Stock Audit Log (Supabase <code>inventory_movements</code>)</h2>
          <span class="admin-subtext">${state.inventoryMovements.length} latest movement(s)</span>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Product</th>
                <th>Reason</th>
                <th>Change</th>
                <th>New Stock</th>
                <th>Order Ref</th>
              </tr>
            </thead>
            <tbody>
              ${state.inventoryMovements.length ? state.inventoryMovements.slice(0, 25).map((m) => `
                <tr>
                  <td>${escapeHtml(formatDateIN(m.createdAt) || m.createdAt)}</td>
                  <td>
                    <strong>${escapeHtml(m.productName)}</strong>
                    <span class="admin-subtext">${escapeHtml(m.productId)}</span>
                  </td>
                  <td><span class="admin-pill admin-pill-muted">${escapeHtml(m.reason)}</span></td>
                  <td><strong style="color:${m.deltaQty >= 0 ? '#17542b' : '#9b2c2c'};">${m.deltaQty >= 0 ? `+${m.deltaQty}` : m.deltaQty}</strong></td>
                  <td>${m.newQty}</td>
                  <td>${escapeHtml(m.referenceOrderId || '—')}</td>
                </tr>
              `).join('') : `
                <tr><td colspan="6" class="admin-subtext" style="text-align:center;padding:20px;">No inventory movements recorded yet.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function filterCategories() {
    const query = state.categorySearch.trim().toLowerCase();
    const byId = new Map(state.categories.map((x) => [x.id, x]));
    return categoryOptions().filter((c) => {
      if (state.categoryFilter === 'active' && c.isActive === false) return false;
      if (state.categoryFilter === 'archived' && c.isActive !== false) return false;
      if (!query) return true;
      const parentName = c.parentId && byId.get(c.parentId) ? byId.get(c.parentId).name : '';
      const hay = `${c.name || ''} ${c.id || ''} ${c.desc || ''} ${parentName}`.toLowerCase();
      return hay.includes(query);
    });
  }

  function renderCategoriesTableHtml() {
    const filtered = filterCategories();
    const byId = new Map(state.categories.map((x) => [x.id, x]));
    const childCountMap = state.categories.reduce((acc, c) => {
      if (c.parentId) acc[c.parentId] = (acc[c.parentId] || 0) + 1;
      return acc;
    }, {});
    const isSearching = Boolean(state.categorySearch.trim());
    const visibleRows = isSearching
      ? filtered
      : filtered.filter((c) => !c.parentId || state.expandedAdminCategoryParents.has(c.parentId));
    const productCounts = state.products.reduce((acc, p) => {
      const cid = p.categoryId || '';
      acc[cid] = (acc[cid] || 0) + 1;
      return acc;
    }, {});

    return `
      <div class="admin-inv-summary" style="margin-top:0;margin-bottom:14px;padding-top:0;border-top:0;">
        <span><strong>${visibleRows.length}</strong> of <strong>${state.categories.length}</strong> categories shown</span>
        ${isSearching ? `<span>&middot; matching "${escapeHtml(state.categorySearch.trim())}"</span>` : ''}
      </div>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Description</th>
              <th>Order</th>
              <th>Products</th>
              <th>Visibility</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${visibleRows.length ? visibleRows.map((c) => {
              const directCount = productCounts[c.id] || 0;
              const childCount = state.categories
                .filter((sub) => sub.parentId === c.id)
                .reduce((sum, sub) => sum + (productCounts[sub.id] || 0), 0);
              const count = directCount + childCount;
              const parentCat = c.parentId ? byId.get(c.parentId) : null;
              const subTotal = childCountMap[c.id] || 0;
              const isExpanded = state.expandedAdminCategoryParents.has(c.id);
              return `
                <tr>
                  <td>
                    <div class="admin-product-cell" style="${parentCat ? 'padding-left:20px;' : ''}">
                      ${c.img ? `<img class="admin-product-thumb" src="${escapeHtml(c.img)}" alt="">` : '<div class="admin-product-thumb" style="display:grid;place-items:center;background:#E8F5EC;color:#36A968;font-size:11px;">No img</div>'}
                      <div>
                        <strong>${parentCat ? '<span style="color:#E88A3C;">↳</span> ' : ''}${escapeHtml(c.name)}</strong>
                        ${parentCat ? `<span class="admin-subtext" style="color:#089048;font-weight:600;">Subcategory of ${escapeHtml(parentCat.name)}</span>` : ''}
                        <span class="admin-subtext">
                          <span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${escapeHtml(c.color || '#36A968')};vertical-align:middle;margin-right:4px;"></span>
                          ${escapeHtml(c.id)}
                        </span>
                        ${subTotal > 0 && !isSearching ? `<div style="margin-top:4px;"><button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-toggle-cat-children="${escapeHtml(c.id)}" style="padding:3px 9px;font-size:11.5px;">${isExpanded ? '▾' : '▸'} ${subTotal} subcategor${subTotal === 1 ? 'y' : 'ies'}</button></div>` : ''}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="admin-subtext" style="max-width:280px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#4e5a4d;">
                      ${escapeHtml(c.desc || '—')}
                    </span>
                  </td>
                  <td><strong>${Number(c.sortOrder || 0)}</strong></td>
                  <td>${count} ${count === 1 ? 'item' : 'items'}</td>
                  <td>
                    <button type="button" class="admin-btn admin-btn-sm ${c.isActive !== false ? 'admin-btn-secondary' : 'admin-btn-danger'}" data-toggle-cat-active="${escapeHtml(c.id)}">
                      ${c.isActive !== false ? 'Live on Store' : 'Archived'}
                    </button>
                  </td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-order-cat-products="${escapeHtml(c.id)}">Order Products</button>
                      <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-edit-category="${escapeHtml(c.id)}">Edit</button>
                      <button type="button" class="admin-btn admin-btn-danger admin-btn-sm" data-delete-category="${escapeHtml(c.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="6" class="admin-subtext" style="text-align:center;padding:24px;">No categories match the current filter.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderCategories() {
    return `
      <section class="admin-panel">
        <div class="admin-toolbar" style="margin-bottom:14px;">
          <div class="admin-toolbar-group">
            <input class="admin-input admin-search-input" type="search" id="categorySearchInput" placeholder="Search category name, slug, or description…" value="${escapeHtml(state.categorySearch)}" autocomplete="off">
            <select class="admin-select" id="categoryStatusFilter">
              <option value="all" ${state.categoryFilter === 'all' ? 'selected' : ''}>All (${state.categories.length})</option>
              <option value="active" ${state.categoryFilter === 'active' ? 'selected' : ''}>Live only</option>
              <option value="archived" ${state.categoryFilter === 'archived' ? 'selected' : ''}>Archived only</option>
            </select>
          </div>
          <div class="admin-toolbar-group">
            <button type="button" class="admin-btn admin-btn-primary" id="openNewCategoryBtn">+ Add Category</button>
          </div>
        </div>

        <div id="categoriesResults">${renderCategoriesTableHtml()}</div>
      </section>
    `;
  }

  function renderCustomers() {
    const customers = aggregateCustomers(state.orders);
    const profiles = state.profiles || [];
    const subscribers = state.newsletterSubscribers || [];
    return `
      <section class="admin-panel">
        <div class="admin-panel-head">
          <h2>Registered Accounts (Supabase <code>profiles</code>)</h2>
          <span class="admin-subtext">${profiles.length} account(s)</span>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Role</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              ${profiles.length ? profiles.map((p) => `
                <tr>
                  <td><strong>${escapeHtml(p.name || '—')}</strong></td>
                  <td>${escapeHtml(p.email || '—')}</td>
                  <td>${escapeHtml(p.phone || '—')}</td>
                  <td><span class="admin-pill ${p.role === 'admin' ? 'admin-pill-green' : 'admin-pill-muted'}">${escapeHtml(p.role)}</span></td>
                  <td>${escapeHtml(formatDateIN(p.createdAt) || p.createdAt)}</td>
                </tr>
              `).join('') : `
                <tr><td colspan="5" class="admin-subtext" style="text-align:center;padding:20px;">No registered user profiles in Supabase yet.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </section>

      <section class="admin-panel">
        <div class="admin-panel-head">
          <h2>Order Customers</h2>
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
              ${customers.length ? customers.map((c) => `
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
              `).join('') : `
                <tr><td colspan="5" class="admin-subtext" style="text-align:center;padding:20px;">No customer order records yet.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </section>

      <section class="admin-panel">
        <div class="admin-panel-head">
          <div>
            <h2>Newsletter Subscribers</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">${subscribers.filter((s) => s.status === 'subscribed').length} active of ${subscribers.length} total subscriber(s) in Supabase</p>
          </div>
          <button type="button" class="admin-btn admin-btn-primary admin-btn-sm" data-nav="newsletter">Open Newsletter Page &rarr;</button>
        </div>
      </section>
    `;
  }

  function getFilteredNewsletterSubscribers() {
    const query = String(state.newsletterSearch || '').trim().toLowerCase();
    const filter = state.newsletterStatusFilter || 'all';
    return (state.newsletterSubscribers || []).filter((s) => {
      if (filter !== 'all' && s.status !== filter) return false;
      if (query && !String(s.email || '').toLowerCase().includes(query)) return false;
      return true;
    });
  }

  function renderNewsletterRowsHtml() {
    const rows = getFilteredNewsletterSubscribers();
    if (!rows.length) {
      return '<tr><td colspan="5" class="admin-subtext" style="text-align:center;padding:20px;">No newsletter subscribers match the current filter.</td></tr>';
    }
    return rows.map((s) => {
      const email = String(s.email || '').toLowerCase();
      const isSubscribed = s.status === 'subscribed';
      const checked = isSubscribed && state.newsletterSelectedEmails.has(email);
      return `
        <tr>
          <td style="width:36px;">
            <input type="checkbox" class="nl-sub-check" data-nl-check="${escapeHtml(email)}" ${checked ? 'checked' : ''} ${isSubscribed ? '' : 'disabled title="Unsubscribed users cannot receive campaigns"'}>
          </td>
          <td><strong>${escapeHtml(s.email)}</strong></td>
          <td><span class="admin-pill ${isSubscribed ? 'admin-pill-green' : 'admin-pill-muted'}">${escapeHtml(s.status)}</span></td>
          <td>${escapeHtml(formatDateIN(s.createdAt) || s.createdAt)}</td>
          <td>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${isSubscribed ? `<button type="button" class="admin-btn admin-btn-primary admin-btn-sm" data-nl-direct="${escapeHtml(email)}">Send Mail</button>` : ''}
              <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-toggle-sub="${escapeHtml(s.id)}" data-next-status="${isSubscribed ? 'unsubscribed' : 'subscribed'}">
                ${isSubscribed ? 'Unsubscribe' : 'Resubscribe'}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderNewsletter() {
    const allSubscribers = state.newsletterSubscribers || [];
    const activeSubscribers = allSubscribers.filter((s) => s.status === 'subscribed');
    const activeEmailSet = new Set(activeSubscribers.map((s) => String(s.email || '').toLowerCase()));
    const selectedActiveEmails = Array.from(state.newsletterSelectedEmails).filter((e) => activeEmailSet.has(e));
    const targetCount = state.newsletterMode === 'selected' ? selectedActiveEmails.length : activeSubscribers.length;
    const mailReady = state.systemStatus?.newsletterMailConfigured !== false;
    const adminSenderEmail = user.email || 'admin@goorganic.co.in';
    const adminSenderName = user.name || 'GoOrganic Admin';

    const previewParagraphs = String(state.newsletterMessage || '')
      .trim()
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p style="margin:0 0 12px;line-height:1.6;">${p.split('\n').map(escapeHtml).join('<br>')}</p>`)
      .join('');

    return `
      <section class="admin-panel" style="margin-bottom:16px;">
        <div class="admin-panel-head">
          <div>
            <h2>Sender Identity (Logged-in Admin)</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">
              Emails are sent from <strong>${escapeHtml(adminSenderName)} &lt;${escapeHtml(adminSenderEmail)}&gt;</strong> with Reply-To set to your login email.
            </p>
          </div>
          <span class="admin-pill ${mailReady ? 'admin-pill-green' : 'admin-pill-amber'}">
            ${mailReady ? 'Resend Mail Ready' : 'RESEND_API_KEY Not Configured'}
          </span>
        </div>
      </section>

      <section class="admin-panel" style="margin-bottom:16px;">
        <div class="admin-panel-head">
          <div>
            <h2>Compose Newsletter Campaign</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">Send updates, harvest announcements, or offers directly to subscribers.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-nl-template="harvest">Harvest Template</button>
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-nl-template="arrivals">New Arrivals</button>
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-nl-template="offer">Weekend Offer</button>
          </div>
        </div>

        <form id="newsletterComposeForm" style="display:flex;flex-direction:column;gap:14px;">
          <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
              <input type="radio" name="nlMode" value="all" ${state.newsletterMode === 'all' ? 'checked' : ''}>
              All Subscribed (${activeSubscribers.length})
            </label>
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
              <input type="radio" name="nlMode" value="selected" ${state.newsletterMode === 'selected' ? 'checked' : ''}>
              Selected Subscribers (${selectedActiveEmails.length})
            </label>
            ${state.newsletterMode === 'selected' && selectedActiveEmails.length ? `
              <span class="admin-subtext">Sending to: <strong>${escapeHtml(selectedActiveEmails.slice(0, 4).join(', '))}${selectedActiveEmails.length > 4 ? ` +${selectedActiveEmails.length - 4} more` : ''}</strong></span>
            ` : ''}
          </div>

          <div class="admin-field">
            <label for="nlSubjectInput">Email Subject</label>
            <input id="nlSubjectInput" type="text" maxlength="180" placeholder="Enter newsletter subject" value="${escapeHtml(state.newsletterSubject)}" required>
          </div>

          <div class="admin-field">
            <label for="nlMessageInput">Message Body</label>
            <textarea id="nlMessageInput" rows="7" placeholder="Write your newsletter message here. Blank lines create new paragraphs..." required>${escapeHtml(state.newsletterMessage)}</textarea>
          </div>

          ${state.newsletterPreview ? `
            <div style="border:1px solid #EFE4D4;border-radius:12px;overflow:hidden;background:#FAF7F0;padding:16px;">
              <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #EFE4D4;border-radius:12px;overflow:hidden;">
                <div style="background:#075C35;color:#FFFFFF;padding:16px 20px;">
                  <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;opacity:0.85;">GoOrganic Store · From ${escapeHtml(adminSenderEmail)}</div>
                  <h3 style="margin:6px 0 0;color:#FFFFFF;">${escapeHtml(state.newsletterSubject || '(No subject yet)')}</h3>
                </div>
                <div style="padding:18px 20px;color:#223026;font-size:14px;">
                  ${previewParagraphs || '<p class="admin-subtext">Your formatted message preview will appear here.</p>'}
                </div>
              </div>
            </div>
          ` : ''}

          ${state.newsletterResult ? `
            <div class="admin-panel" style="margin:0;padding:12px 14px;border-color:${state.newsletterResult.ok ? '#16a34a' : '#d92d20'};background:${state.newsletterResult.ok ? '#f0fdf4' : '#fef2f2'};">
              <strong>${state.newsletterResult.ok ? 'Newsletter Sent' : 'Delivery Issue'}:</strong>
              <span>${escapeHtml(state.newsletterResult.summary)}</span>
              ${state.newsletterResult.meta ? `<div class="admin-subtext" style="margin-top:4px;">${escapeHtml(state.newsletterResult.meta)}</div>` : ''}
            </div>
          ` : ''}

          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <button type="button" class="admin-btn admin-btn-secondary" id="nlPreviewToggleBtn">
              ${state.newsletterPreview ? 'Hide Preview' : 'Preview Email'}
            </button>
            <button type="submit" class="admin-btn admin-btn-primary" id="nlSendBtn" ${state.newsletterSending || targetCount === 0 ? 'disabled' : ''}>
              ${state.newsletterSending ? 'Sending…' : `Send from ${escapeHtml(adminSenderEmail)} to ${targetCount} Subscriber(s)`}
            </button>
          </div>
        </form>
      </section>

      <section class="admin-panel" style="margin-bottom:16px;">
        <div class="admin-panel-head">
          <div>
            <h2>Newsletter Subscribers (Supabase <code>newsletter_subscribers</code>)</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">${activeSubscribers.length} subscribed · ${allSubscribers.length - activeSubscribers.length} unsubscribed</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="nlSelectAllSubBtn">Select All Active</button>
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="nlClearSelBtn">Clear Selection</button>
          </div>
        </div>

        <div class="admin-toolbar" style="margin-bottom:12px;">
          <input id="nlSearchInput" class="admin-input" type="search" placeholder="Search subscriber email…" value="${escapeHtml(state.newsletterSearch)}" style="max-width:300px;">
          <select id="nlStatusFilter" class="admin-select" style="max-width:180px;">
            <option value="all" ${state.newsletterStatusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="subscribed" ${state.newsletterStatusFilter === 'subscribed' ? 'selected' : ''}>Subscribed Only</option>
            <option value="unsubscribed" ${state.newsletterStatusFilter === 'unsubscribed' ? 'selected' : ''}>Unsubscribed Only</option>
          </select>
        </div>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="width:36px;">Pick</th>
                <th>Email</th>
                <th>Status</th>
                <th>Subscribed At</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="nlSubscribersBody">
              ${renderNewsletterRowsHtml()}
            </tbody>
          </table>
        </div>
      </section>

      ${state.newsletterSentLogs.length ? `
        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Sent in This Session</h2>
            <span class="admin-subtext">${state.newsletterSentLogs.length} campaign(s)</span>
          </div>
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Subject</th>
                  <th>Sent From</th>
                  <th>Delivered</th>
                </tr>
              </thead>
              <tbody>
                ${state.newsletterSentLogs.map((log) => `
                  <tr>
                    <td>${escapeHtml(log.sentAt)}</td>
                    <td><strong>${escapeHtml(log.subject)}</strong></td>
                    <td>${escapeHtml(log.fromUsed)}</td>
                    <td><span class="admin-pill admin-pill-green">${log.sentCount}/${log.totalRecipients} sent</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}
    `;
  }

  function renderSupport() {
    const allTickets = state.supportTickets || [];
    const profileById = new Map((state.profiles || []).map((p) => [p.id, p]));
    const profileByEmail = new Map((state.profiles || []).filter((p) => p.email).map((p) => [p.email.toLowerCase(), p]));

    const counts = { all: allTickets.length, open: 0, in_progress: 0, resolved: 0, closed: 0 };
    for (const t of allTickets) {
      if (counts[t.status] !== undefined) counts[t.status] += 1;
    }

    const q = (state.supportSearch || '').trim().toLowerCase();
    const tickets = allTickets.filter((t) => {
      if (state.supportFilter !== 'all' && t.status !== state.supportFilter) return false;
      if (!q) return true;
      const prof = (t.userId && profileById.get(t.userId)) || (t.contactEmail && profileByEmail.get(t.contactEmail.toLowerCase()));
      const hay = [
        t.id, t.category, t.subject, t.message, t.contactEmail, t.orderId,
        prof?.full_name, prof?.phone
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });

    const statusPillClass = (st) => {
      if (st === 'resolved') return 'admin-pill-green';
      if (st === 'in_progress') return 'admin-pill-blue';
      if (st === 'closed') return 'admin-pill-muted';
      return 'admin-pill-amber';
    };

    const filterLabels = [
      ['all', `All (${counts.all})`],
      ['open', `Open (${counts.open})`],
      ['in_progress', `In Progress (${counts.in_progress})`],
      ['resolved', `Resolved (${counts.resolved})`],
      ['closed', `Closed (${counts.closed})`]
    ];

    return `
      <section class="admin-panel">
        <div class="admin-panel-head" style="flex-wrap:wrap;gap:12px;">
          <div>
            <h2>Support Tickets</h2>
            <p class="admin-subtext" style="margin:4px 0 0;">Customer issues, order references, and direct call/email actions.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input type="search" id="supportSearchInput" class="admin-input" style="min-width:220px;" placeholder="Search name, phone, email, order, subject..." value="${escapeHtml(state.supportSearch || '')}">
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 16px;">
          ${filterLabels.map(([key, label]) => `
            <button type="button" class="admin-btn admin-btn-sm ${state.supportFilter === key ? 'admin-btn-primary' : 'admin-btn-secondary'}" data-support-filter="${key}">
              ${label}
            </button>
          `).join('')}
        </div>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Ticket &amp; Message</th>
                <th>Customer &amp; Contact</th>
                <th>Order Ref</th>
                <th>Created</th>
                <th>Status &amp; Actions</th>
              </tr>
            </thead>
            <tbody>
              ${tickets.length ? tickets.map((t) => {
                const prof = (t.userId && profileById.get(t.userId)) || (t.contactEmail && profileByEmail.get(t.contactEmail.toLowerCase())) || null;
                const custName = (prof && (prof.full_name || prof.name)) || '';
                const custPhone = (prof && prof.phone) || '';
                const custEmail = t.contactEmail || (prof && prof.email) || '';
                const mailSubject = `Re: [GoOrganic Support] ${t.subject || 'Your Inquiry'}`;
                const mailBody = `Hi${custName ? ` ${custName}` : ''},\n\nThank you for contacting GoOrganic Store regarding "${t.subject || ''}".\n\n`;
                return `
                  <tr>
                    <td style="max-width:360px;min-width:220px;">
                      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
                        <span class="admin-pill admin-pill-blue">${escapeHtml(t.category)}</span>
                        <span class="admin-pill ${statusPillClass(t.status)}">${escapeHtml(String(t.status || 'open').replace(/_/g, ' '))}</span>
                      </div>
                      <strong style="display:block;margin-bottom:4px;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(t.subject)}</strong>
                      <div class="admin-subtext" style="white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;line-height:1.45;max-width:340px;">${escapeHtml(t.message)}</div>
                    </td>
                    <td>
                      ${custName ? `<strong style="display:block;">${escapeHtml(custName)}</strong>` : ''}
                      ${custPhone ? `<div style="margin:2px 0;"><a class="admin-inline-link" href="tel:${escapeHtml(custPhone.replace(/\s+/g, ''))}">${escapeHtml(custPhone)}</a></div>` : ''}
                      ${custEmail ? `<div><a class="admin-inline-link" href="mailto:${escapeHtml(custEmail)}?subject=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}">${escapeHtml(custEmail)}</a></div>` : '<span class="admin-subtext">—</span>'}
                    </td>
                    <td>
                      ${t.orderId
                        ? `<button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-open-ticket-order="${escapeHtml(t.orderId)}">${escapeHtml(t.orderId)} &rarr;</button>`
                        : '<span class="admin-subtext">—</span>'}
                    </td>
                    <td>${escapeHtml(formatDateIN(t.createdAt) || t.createdAt)}</td>
                    <td>
                      <div style="display:flex;flex-direction:column;gap:6px;min-width:140px;">
                        <select class="admin-select" data-ticket-status="${escapeHtml(t.id)}">
                          ${TICKET_STATUSES.map((st) => `<option value="${st}" ${t.status === st ? 'selected' : ''}>${st.replace(/_/g, ' ')}</option>`).join('')}
                        </select>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                          ${custEmail ? `<a class="admin-btn admin-btn-secondary admin-btn-sm" href="mailto:${escapeHtml(custEmail)}?subject=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}">Reply Email</a>` : ''}
                          ${custPhone ? `<a class="admin-btn admin-btn-secondary admin-btn-sm" href="tel:${escapeHtml(custPhone.replace(/\s+/g, ''))}">Call</a>` : ''}
                        </div>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('') : `
                <tr><td colspan="5" class="admin-subtext" style="text-align:center;padding:24px;">No matching support tickets found.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderSettings() {
    const sys = state.systemStatus || {};
    return `
      <div class="admin-grid-2">
        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Supabase Connectivity &amp; Services</h2>
            <span class="admin-pill ${sys.configured ? 'admin-pill-green' : 'admin-pill-amber'}">
              ${sys.configured ? 'Supabase Connected' : 'Check Config'}
            </span>
          </div>
          <p class="admin-subtext" style="font-size:14px; line-height:1.7;">
            Supabase Project: <strong>${escapeHtml(sys.supabaseUrl || 'Not loaded')}</strong><br>
            Catalogue &amp; Orders: <strong>${state.categories.length} categories &middot; ${state.products.length} products &middot; ${state.orders.length} orders</strong><br>
            Customer Directory &amp; Support: <strong>${state.profiles.length} profiles &middot; ${state.supportTickets.length} tickets &middot; ${state.newsletterSubscribers.length} subscribers</strong><br>
            Razorpay Checkout: <strong>${sys.razorpayConfigured ? `Configured (${escapeHtml(sys.razorpayMode || 'test')})` : 'Not configured'}</strong><br>
            Storage Buckets: <code>product-images</code>, <code>site-assets</code>
          </p>
        </section>

        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Subdomain &amp; Routing Status</h2>
            <span class="admin-pill ${subdomainActive ? 'admin-pill-green' : 'admin-pill-amber'}">
              ${subdomainActive ? 'Subdomain Active' : 'Path Mode'}
            </span>
          </div>
          <p class="admin-subtext" style="font-size:14px; line-height:1.6;">
            Current host: <strong>${escapeHtml(window.location.host)}</strong><br>
            Primary domain: <strong>https://goorganic.co.in</strong> (<code>www.goorganic.co.in</code> redirects here)<br>
            Shop subdomains: <strong>https://shop.goorganic.co.in</strong> · <strong>https://store.goorganic.co.in</strong><br>
            Admin subdomain: <strong>https://admin.goorganic.co.in</strong><br>
            Delivery subdomain: <strong>https://delivery.goorganic.co.in</strong><br>
            Routing configured in <code>vercel.json</code>, <code>nginx-security.conf</code>, and <code>scripts/dev-server.mjs</code>.
          </p>
          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:16px;">
            <a class="admin-btn admin-btn-secondary" href="${escapeHtml(storefrontUrl)}" rel="noopener">Open Storefront</a>
            <button class="admin-btn admin-btn-danger" id="signOutSettingsBtn">Sign Out</button>
          </div>
        </section>

        <section class="admin-panel">
          <div class="admin-panel-head">
            <h2>Database &amp; Data Export</h2>
          </div>
          <p class="admin-subtext" style="font-size:14px; line-height:1.6;">
            Catalogue, inventory, orders, profiles, support tickets, subscribers, and storefront config are synced live with Supabase PostgreSQL.
          </p>
          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:16px;">
            <button class="admin-btn admin-btn-primary" id="exportOrdersBtn">Export Orders JSON</button>
            <button class="admin-btn admin-btn-secondary" id="exportProductsBtn">Export Products JSON</button>
            <button class="admin-btn admin-btn-secondary" id="refreshDbBtn">Refresh from Supabase</button>
          </div>
        </section>

        <section class="admin-panel">
          <div class="admin-panel-head">
            <div>
              <h2>Change Admin Password</h2>
              <p class="admin-subtext" style="margin:4px 0 0;">Change your admin login password with two-step verification. Verify your current password, then enter the 6-digit code sent to <strong>${escapeHtml(user.email || 'admin')}</strong> to set a new password.</p>
            </div>
            <span class="admin-pill ${state.pwStep === 2 ? 'admin-pill-blue' : 'admin-pill-green'}">
              Step ${state.pwStep} of 2
            </span>
          </div>

          ${state.pwStatusMsg ? `
            <div class="admin-panel" style="margin:0 0 12px;padding:10px 12px;border-color:${state.pwStatusOk ? '#16a34a' : '#d92d20'};background:${state.pwStatusOk ? '#f0fdf4' : '#fef2f2'};">
              ${escapeHtml(state.pwStatusMsg)}
            </div>
          ` : ''}

          ${state.pwStep === 1 ? `
            <form id="adminPwStep1Form" style="display:flex;flex-direction:column;gap:12px;">
              <label class="admin-field">
                <span>Current Password</span>
                <input type="password" id="adminCurrentPwInput" required autocomplete="current-password" placeholder="Enter your current admin password">
              </label>
              <div style="display:flex;justify-content:flex-end;">
                <button type="submit" class="admin-btn admin-btn-primary" ${state.pwBusy ? 'disabled' : ''}>
                  ${state.pwBusy ? 'Sending 6-Digit Code…' : 'Send 6-Digit Verification Code →'}
                </button>
              </div>
            </form>
          ` : `
            <form id="adminPwStep2Form" style="display:flex;flex-direction:column;gap:12px;">
              <label class="admin-field">
                <span>6-Digit Verification Code (sent to ${escapeHtml(user.email || '')})</span>
                <input type="text" id="adminOtpCodeInput" required pattern="\\d{6}" maxlength="6" inputmode="numeric" placeholder="Enter 6-digit verification code">
              </label>
              <label class="admin-field">
                <span>New Password (min 6 characters)</span>
                <input type="password" id="adminNewPwInput" required minlength="6" autocomplete="new-password" placeholder="Enter new password">
              </label>
              <label class="admin-field">
                <span>Confirm New Password</span>
                <input type="password" id="adminConfirmPwInput" required minlength="6" autocomplete="new-password" placeholder="Re-enter new password">
              </label>
              <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <button type="button" class="admin-btn admin-btn-secondary" id="adminPwResetStepBtn" ${state.pwBusy ? 'disabled' : ''}>Back / Resend Code</button>
                <button type="submit" class="admin-btn admin-btn-primary" ${state.pwBusy ? 'disabled' : ''}>
                  ${state.pwBusy ? 'Updating Password…' : 'Verify Code & Update Password'}
                </button>
              </div>
            </form>
          `}
        </section>

        <section class="admin-panel" style="grid-column:1 / -1;">
          <div class="admin-panel-head">
            <div>
              <h2>Admin Team &amp; Access Control</h2>
              <p class="admin-subtext" style="margin:4px 0 0;">
                Primary Admin: <strong>${escapeHtml(state.primaryAdminEmail)}</strong>
                ${state.isPrimaryAdmin ? ' — You can add new admins, promote existing accounts, or revoke admin access.' : ' — Only the primary admin can add or remove admins.'}
              </p>
            </div>
            <span class="admin-pill ${state.isPrimaryAdmin ? 'admin-pill-green' : 'admin-pill-muted'}">
              ${state.isPrimaryAdmin ? 'Primary Admin' : 'Standard Admin'}
            </span>
          </div>

          ${state.teamMsg ? `
            <div class="admin-panel" style="margin:0 0 12px;padding:10px 12px;border-color:${state.teamOk ? '#16a34a' : '#d92d20'};background:${state.teamOk ? '#f0fdf4' : '#fef2f2'};">
              ${escapeHtml(state.teamMsg)}
            </div>
          ` : ''}

          <div class="admin-table-wrap" style="margin-bottom:${state.isPrimaryAdmin ? '16px' : '0'};">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${state.adminTeam.length ? state.adminTeam.map((adm) => `
                  <tr>
                    <td><strong>${escapeHtml(adm.name || 'Admin')}</strong></td>
                    <td>${escapeHtml(adm.email)}</td>
                    <td>
                      <span class="admin-pill ${adm.isPrimary ? 'admin-pill-green' : 'admin-pill-blue'}">
                        ${adm.isPrimary ? 'Primary Admin' : 'Admin'}
                      </span>
                    </td>
                    <td>
                      ${adm.isPrimary
                        ? '<span class="admin-subtext">Protected</span>'
                        : (state.isPrimaryAdmin
                            ? `<button type="button" class="admin-btn admin-btn-danger admin-btn-sm" data-revoke-admin="${escapeHtml(adm.id)}" data-revoke-email="${escapeHtml(adm.email)}" ${state.teamBusy ? 'disabled' : ''}>Revoke Admin</button>`
                            : '<span class="admin-subtext">—</span>')}
                    </td>
                  </tr>
                `).join('') : `
                  <tr><td colspan="4" class="admin-subtext" style="text-align:center;padding:16px;">No admin accounts found.</td></tr>
                `}
              </tbody>
            </table>
          </div>

          ${state.isPrimaryAdmin ? `
            <form id="addAdminForm" class="admin-form-grid">
              <label class="admin-field">
                <span>Full Name</span>
                <input type="text" id="newAdminNameInput" required maxlength="120" placeholder="Enter admin full name">
              </label>
              <label class="admin-field">
                <span>Admin Email</span>
                <input type="email" id="newAdminEmailInput" required maxlength="160" placeholder="Enter admin email">
              </label>
              <label class="admin-field">
                <span>Phone Number (Optional)</span>
                <input type="tel" id="newAdminPhoneInput" maxlength="24" placeholder="Enter phone number">
              </label>
              <label class="admin-field">
                <span>Temporary Password (min 6 chars for new users)</span>
                <input type="password" id="newAdminPasswordInput" minlength="6" autocomplete="new-password" placeholder="Enter temporary password">
              </label>
              <div class="is-full" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="admin-subtext">If the email already has a customer account, they will be promoted to Admin immediately.</span>
                <button type="submit" class="admin-btn admin-btn-primary" ${state.teamBusy ? 'disabled' : ''}>
                  ${state.teamBusy ? 'Adding Admin…' : '+ Add / Promote Admin'}
                </button>
              </div>
            </form>
          ` : ''}
        </section>
      </div>
    `;
  }

  function renderOrderDrawer() {
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (!order) return '';

    const addrObj = order.deliveryAddressObj || {};
    const coords = addrObj.coordinates;
    const hasGps = Boolean(coords && Number.isFinite(Number(coords.lat)) && Number.isFinite(Number(coords.lng)));
    const mapsUrl = buildMapsUrl(coords, order.deliveryAddress);
    const porter = order.porter || {};
    const currentProvider = DELIVERY_PROVIDERS.some((p) => p.id === porter.provider) ? porter.provider : 'self';
    const currentDispatchStatus = porter.status || 'awaiting_quote';
    const showCodCollect = String(order.paymentStatus || '').toLowerCase() === 'cod';
    const isCancelled = order.status === 'Cancelled';

    return `
      <div class="admin-backdrop" id="orderDrawerBackdrop">
        <aside class="admin-drawer" role="dialog" aria-label="Order and dispatch details">
          <div class="admin-modal-head">
            <div>
              <h3>${escapeHtml(order.id)}</h3>
              <span class="admin-subtext">${escapeHtml(formatDateTimeIN(order.createdAt) || order.date)} &middot; ${escapeHtml(order.paymentMethod || 'ONLINE')}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="admin-pill ${statusPillClass(order.status)}">${escapeHtml(order.status)}</span>
              <button class="admin-close-btn" id="closeOrderDrawer" aria-label="Close">&times;</button>
            </div>
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div class="admin-drawer-section-head">
              <strong>Customer &amp; Delivery Drop</strong>
              <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="copyDispatchBtn">Copy Summary</button>
            </div>
            <div style="font-weight:600;margin-top:6px;">${escapeHtml(order.customerName || 'Customer')}</div>
            <div class="admin-subtext" style="margin-top:2px;">
              ${order.customerPhone ? `<a class="admin-inline-link" href="tel:${escapeHtml(order.customerPhone)}">${escapeHtml(order.customerPhone)}</a>` : 'No phone provided'}
              ${order.customerEmail ? ` &middot; <a class="admin-inline-link" href="mailto:${escapeHtml(order.customerEmail)}">${escapeHtml(order.customerEmail)}</a>` : ''}
            </div>
            <div style="font-size:13px;line-height:1.5;margin-top:8px;color:var(--ink);">
              ${escapeHtml(String(order.deliveryAddress || 'Address not specified'))}
              ${addrObj.pincode ? `<span class="admin-subtext">PIN: ${escapeHtml(addrObj.pincode)}</span>` : ''}
            </div>
            ${hasGps ? `
              <div class="admin-gps-box">
                <span>GPS: ${Number(coords.lat).toFixed(5)}, ${Number(coords.lng).toFixed(5)}</span>
                <a class="admin-inline-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">Open in Google Maps &rarr;</a>
              </div>
            ` : (mapsUrl ? `<div style="margin-top:8px;"><a class="admin-inline-link" style="font-size:12px;" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">Search address on Google Maps &rarr;</a></div>` : '')}
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div class="admin-drawer-section-head">
              <strong>Items &amp; Billing</strong>
              <span class="admin-pill ${statusPillClass(order.paymentStatus)}">${escapeHtml(formatPaymentLabel(order.paymentStatus))}</span>
            </div>
            <div style="margin-top:8px;">
              ${order.items.map((item) => {
                const qty = Number(item.qty || item.quantity || 1);
                const lineTotal = item.lineTotal != null ? Number(item.lineTotal) : (Number(item.price || 0) * qty);
                const label = item.name || getProductName(item.productId);
                return `
                  <div class="admin-drawer-item-row">
                    <div>
                      <span>${escapeHtml(label)}${item.unit ? ` <span class="admin-subtext" style="display:inline;">(${escapeHtml(item.unit)})</span>` : ''} &times; ${qty}</span>
                      ${item.note ? `<span class="admin-subtext">Note: ${escapeHtml(item.note)}</span>` : ''}
                    </div>
                    <strong>${formatINR(lineTotal)}</strong>
                  </div>
                `;
              }).join('')}
            </div>
            <div class="admin-drawer-totals">
              <div><span>Subtotal</span><span>${formatINR(order.subtotal ?? order.total)}</span></div>
              <div><span>Delivery Fee</span><span>${Number(order.deliveryFee || 0) === 0 ? 'Free' : formatINR(order.deliveryFee)}</span></div>
              <div class="admin-drawer-grand"><span>Total (${escapeHtml(order.paymentMethod || 'ONLINE')})</span><span>${formatINR(order.total)}</span></div>
            </div>
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div class="admin-drawer-section-head">
              <strong>Order &amp; Payment Stage</strong>
              ${showCodCollect ? `<button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="markCodPaidBtn">Mark Cash on Delivery Collected</button>` : ''}
            </div>
            <form id="drawerStageForm" class="admin-form-grid" style="margin-top:10px;">
              <label class="admin-field">
                <span>Order Status</span>
                <select name="status" ${isCancelled ? 'disabled' : ''}>
                  ${ORDER_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${order.status === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                </select>
              </label>
              <label class="admin-field">
                <span>Payment Status</span>
                <select name="paymentStatus">
                  ${PAYMENT_STATUSES.map((p) => `<option value="${escapeHtml(p)}" ${String(order.paymentStatus || '').toLowerCase() === p ? 'selected' : ''}>${escapeHtml(formatPaymentLabel(p))}</option>`).join('')}
                </select>
              </label>
              <div class="is-full" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="admin-subtext">
                  ${isCancelled ? 'Cancelled orders already restored inventory.' : 'Marking Cancelled automatically restores SKU stock.'}
                  ${!isCancelled && order.customerPhone ? ` · Call customer: <a class="admin-inline-link" href="tel:${escapeHtml(order.customerPhone)}"><strong>${escapeHtml(order.customerPhone)}</strong></a>` : ''}
                </span>
                <button type="submit" class="admin-btn admin-btn-secondary admin-btn-sm">Update Stage</button>
              </div>
            </form>
          </div>

          <div class="admin-panel" style="padding:14px;">
            <div class="admin-drawer-section-head">
              <strong>Dispatch &amp; Rider Assignment</strong>
              <span class="admin-pill ${statusPillClass(currentDispatchStatus)}">${escapeHtml(formatDispatchStatus(currentDispatchStatus))}</span>
            </div>
            <form id="dispatchForm" class="admin-form-grid" style="margin-top:10px;">
              <label class="admin-field">
                <span>Fulfillment Partner</span>
                <select name="provider">
                  ${DELIVERY_PROVIDERS.map((p) => `<option value="${escapeHtml(p.id)}" ${currentProvider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
                </select>
              </label>
              <label class="admin-field">
                <span>Dispatch Stage</span>
                <select name="dispatchStatus">
                  ${DELIVERY_STATUSES.map((s) => `<option value="${escapeHtml(s.id)}" ${currentDispatchStatus === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
                </select>
              </label>
              <label class="admin-field">
                <span>Rider Name / Tracking ID</span>
                <input name="trackingId" maxlength="120" placeholder="e.g. Karthik · TN09XX1234" value="${escapeHtml(porter.trackingId || '')}">
              </label>
              <label class="admin-field">
                <span>ETA Window</span>
                <input name="eta" maxlength="80" placeholder="e.g. Today 4:30 PM" value="${escapeHtml(porter.eta || '')}">
              </label>
              <label class="admin-field">
                <span>Delivery Fare (INR)</span>
                <input name="fareInr" type="number" min="0" placeholder="0" value="${porter.fareInr != null ? Number(porter.fareInr) : ''}">
              </label>
              <label class="admin-field">
                <span>Tracking URL (Optional)</span>
                <input name="trackingUrl" type="url" maxlength="500" placeholder="https://..." value="${escapeHtml(porter.trackingUrl || '')}">
              </label>
              <div class="admin-checkbox-row is-full">
                <label><input type="checkbox" name="advanceOrder" ${!isCancelled && order.status !== 'Delivered' ? 'checked' : ''}> Sync order status to "Out for Delivery" when assigned / in transit</label>
              </div>
              <div class="is-full" style="display:flex;justify-content:flex-end;gap:8px;">
                <button type="submit" class="admin-btn admin-btn-primary admin-btn-sm" ${isCancelled ? 'disabled' : ''}>Save Dispatch</button>
              </div>
            </form>

            ${porter.trackingUrl ? `
            <div class="admin-porter-bar">
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <a class="admin-btn admin-btn-secondary admin-btn-sm" href="${escapeHtml(porter.trackingUrl)}" target="_blank" rel="noopener">Open Tracking &rarr;</a>
              </div>
            </div>` : ''}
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
    const cats = categoryOptions();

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
              <input name="id" required maxlength="64" ${existing ? 'readonly' : ''} placeholder="product-sku" value="${escapeHtml(existing ? existing.id : '')}">
            </label>
            <label class="admin-field">
              <span>Category</span>
              <select name="categoryId">
                ${cats.map((c) => `<option value="${escapeHtml(c.id)}" ${existing && existing.categoryId === c.id ? 'selected' : ''}>${escapeHtml(categoryLabel(c))}</option>`).join('')}
              </select>
            </label>
            <label class="admin-field">
              <span>Price (INR)</span>
              <input name="price" type="number" min="1" required placeholder="Price" value="${existing ? Number(existing.price) : ''}">
            </label>
            <label class="admin-field">
              <span>Original Price / MRP (Optional)</span>
              <input name="originalPrice" type="number" min="1" placeholder="Optional MRP" value="${existing && existing.originalPrice ? Number(existing.originalPrice) : ''}">
            </label>
            <label class="admin-field">
              <span>Unit / Weight</span>
              <input name="unit" required maxlength="30" placeholder="Unit (e.g. 500 g)" value="${escapeHtml(existing ? existing.unit : '')}">
            </label>
            <label class="admin-field">
              <span>Stock Quantity</span>
              <input name="stockQty" type="number" min="0" ${existing ? 'readonly' : ''} placeholder="0" value="${existing ? Number(existing.stockQty ?? 0) : 25}">
            </label>
            <label class="admin-field">
              <span>Badge Tag</span>
              <input name="tag" maxlength="30" placeholder="Tag" value="${escapeHtml(existing ? existing.tag : '')}">
            </label>
            <div class="admin-field">
              <span>Upload Product Image (Supabase Storage)</span>
              <input id="productImageFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif">
              <span class="admin-subtext" id="productUploadStatus"></span>
            </div>
            <label class="admin-field is-full">
              <span>Image URL (auto-filled on upload)</span>
              <input name="img" id="productImgUrlInput" type="text" placeholder="https://..." value="${escapeHtml(existing ? existing.img : '')}">
              ${existing && existing.img ? `<img id="productImgPreview" src="${escapeHtml(existing.img)}" alt="Preview" style="margin-top:8px;max-height:90px;border-radius:8px;object-fit:cover;">` : '<img id="productImgPreview" src="" alt="" hidden style="margin-top:8px;max-height:90px;border-radius:8px;object-fit:cover;">'}
            </label>
            <label class="admin-field is-full">
              <span>Product Description <small style="font-weight:400;color:#6f786d;">(shown on customer product page, max 1000 chars)</small></span>
              <textarea name="desc" rows="4" maxlength="1000" placeholder="Describe origin, taste, traditional preparation, benefits, or storage instructions...">${escapeHtml(existing ? existing.desc : '')}</textarea>
            </label>
            <div class="admin-checkbox-row is-full">
              <label><input type="checkbox" name="inStock" ${!existing || existing.inStock ? 'checked' : ''}> In Stock</label>
              <label><input type="checkbox" name="isFeatured" ${existing && existing.isFeatured ? 'checked' : ''}> Featured</label>
              <label><input type="checkbox" name="isBestseller" ${existing && existing.isBestseller ? 'checked' : ''}> Bestseller</label>
              <label><input type="checkbox" name="isNew" ${existing && existing.isNew ? 'checked' : ''}> New Arrival</label>
              <label><input type="checkbox" name="isTraditional" ${existing && existing.isTraditional ? 'checked' : ''}> Traditional</label>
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

  function renderCategoryModal() {
    if (!state.categoryModalMode) return '';
    const existing = state.categoryModalMode === 'edit'
      ? state.categories.find((c) => c.id === state.editingCategoryId)
      : null;

    return `
      <div class="admin-backdrop is-center" id="categoryModalBackdrop">
        <div class="admin-modal" role="dialog" aria-label="Category form">
          <div class="admin-modal-head">
            <h3>${existing ? 'Edit Category' : 'Add Category'}</h3>
            <button class="admin-close-btn" id="closeCategoryModal" aria-label="Close">&times;</button>
          </div>
          <form id="categoryForm" class="admin-form-grid">
            <label class="admin-field">
              <span>Category Name</span>
              <input name="name" id="catNameInput" required maxlength="80" placeholder="e.g. Whole Grains" value="${escapeHtml(existing ? existing.name : '')}">
            </label>
            <label class="admin-field">
              <span>Slug ID</span>
              <input name="id" id="catSlugInput" required maxlength="64" ${existing ? 'readonly' : ''} placeholder="e.g. whole-grains" value="${escapeHtml(existing ? existing.id : '')}">
            </label>
            <label class="admin-field is-full">
              <span>Parent Category (Optional — leave empty for top-level)</span>
              <select name="parentId">
                <option value="">None (Top-Level Category)</option>
                ${categoryOptions()
                  .filter((c) => !c.parentId && (!existing || c.id !== existing.id))
                  .map((c) => `<option value="${escapeHtml(c.id)}" ${existing && existing.parentId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
                  .join('')}
              </select>
            </label>
            <label class="admin-field">
              <span>Sort Order</span>
              <input name="sortOrder" type="number" min="0" max="9999" value="${existing ? Number(existing.sortOrder || 0) : state.categories.length + 1}">
            </label>
            <label class="admin-field">
              <span>Accent Color</span>
              <input name="color" type="color" value="${escapeHtml(existing && /^#[0-9a-f]{6}$/i.test(existing.color || '') ? existing.color : '#36A968')}" style="height:40px;padding:4px;">
            </label>
            <div class="admin-field is-full">
              <span>Upload Category Image (Supabase Storage)</span>
              <input id="categoryImageFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif">
              <span class="admin-subtext" id="categoryUploadStatus"></span>
            </div>
            <label class="admin-field is-full">
              <span>Image URL</span>
              <input name="img" id="categoryImgUrlInput" type="text" placeholder="https://..." value="${escapeHtml(existing ? existing.img : '')}">
              ${existing && existing.img ? `<img id="categoryImgPreview" src="${escapeHtml(existing.img)}" alt="Preview" style="margin-top:8px;max-height:80px;border-radius:8px;object-fit:contain;">` : '<img id="categoryImgPreview" src="" alt="" hidden style="margin-top:8px;max-height:80px;border-radius:8px;object-fit:contain;">'}
            </label>
            <label class="admin-field is-full">
              <span>Description</span>
              <textarea name="desc" rows="2" maxlength="300" placeholder="Describe this collection for shoppers...">${escapeHtml(existing ? existing.desc : '')}</textarea>
            </label>
            <div class="admin-checkbox-row is-full">
              <label><input type="checkbox" name="isActive" ${!existing || existing.isActive !== false ? 'checked' : ''}> Visible on Storefront</label>
            </div>
            <div class="is-full" style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-top:8px;">
              <div>
                ${existing ? `<button type="button" class="admin-btn admin-btn-secondary" id="openCatProdOrderFromEditBtn">Order Products in Category &rarr;</button>` : ''}
              </div>
              <div style="display:flex; gap:10px;">
                <button type="button" class="admin-btn admin-btn-secondary" id="cancelCategoryModal">Cancel</button>
                <button type="submit" class="admin-btn admin-btn-primary">${existing ? 'Save Changes' : 'Save Category'}</button>
              </div>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function getOrderedProductsForCategory(catId) {
    const scopeIds = getAdminCatScopeIds(catId);
    const items = state.products.filter((p) => scopeIds.has(p.categoryId));
    const savedIds = Array.isArray(state.categoryProductOrder && state.categoryProductOrder[catId])
      ? state.categoryProductOrder[catId]
      : [];
    const rank = new Map(savedIds.map((id, idx) => [id, idx]));
    return items.slice().sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      const sa = (a.isFeatured ? 2 : 0) + (a.isBestseller ? 1 : 0);
      const sb = (b.isFeatured ? 2 : 0) + (b.isBestseller ? 1 : 0);
      if (sa !== sb) return sb - sa;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }

  function renderCategoryProductOrderModal() {
    if (!state.orderingCategoryId) return '';
    const cat = state.categories.find((c) => c.id === state.orderingCategoryId);
    if (!cat) return '';
    const byId = new Map(state.products.map((p) => [p.id, p]));
    const ordered = state.orderingProductIds
      .map((id) => byId.get(id))
      .filter(Boolean);

    return `
      <div class="admin-backdrop is-center" id="catProdOrderBackdrop">
        <div class="admin-modal" style="max-width:680px;width:96%;" role="dialog" aria-modal="true" aria-label="Order products in ${escapeHtml(cat.name)}">
          <div class="admin-modal-head">
            <div>
              <h3>Order Products — ${escapeHtml(cat.name)}</h3>
              <p class="admin-subtext" style="margin:2px 0 0;">Customize how products appear in this category on the storefront.</p>
            </div>
            <button class="admin-close-btn" id="closeCatProdOrderModal" aria-label="Close">&times;</button>
          </div>
          ${ordered.length ? `
            <div class="admin-order-list">
              ${ordered.map((p, idx) => `
                <div class="admin-order-row" data-order-row-id="${escapeHtml(p.id)}">
                  <span class="admin-order-pos">#${idx + 1}</span>
                  ${p.img ? `<img class="admin-product-thumb" src="${escapeHtml(p.img)}" alt="" style="width:38px;height:38px;">` : ''}
                  <div class="admin-order-info">
                    <strong>${escapeHtml(p.name)}</strong>
                    <span class="admin-subtext">${escapeHtml(p.unit || 'Standard')} &middot; ${formatINR(p.price)}</span>
                  </div>
                  <div class="admin-order-controls">
                    <input type="number" class="admin-input admin-order-pos-input" min="1" max="${ordered.length}" value="${idx + 1}" data-prod-pos-input="${idx}" aria-label="Position for ${escapeHtml(p.name)}">
                    <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-move-prod-top="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move to top">Top</button>
                    <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-move-prod-up="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                    <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-move-prod-down="${idx}" ${idx === ordered.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<p class="admin-subtext" style="padding:18px 0;text-align:center;">No products in this category yet.</p>'}
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:16px;">
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="resetCatProdOrderBtn" ${state.orderingSaving ? 'disabled' : ''}>Reset to Default</button>
            <div style="display:flex;gap:10px;">
              <button type="button" class="admin-btn admin-btn-secondary" id="cancelCatProdOrderModal" ${state.orderingSaving ? 'disabled' : ''}>Cancel</button>
              <button type="button" class="admin-btn admin-btn-primary" id="saveCatProdOrderBtn" ${state.orderingSaving || !ordered.length ? 'disabled' : ''}>${state.orderingSaving ? 'Saving…' : 'Save Order'}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const metrics = computeMetrics();
    const viewTitles = {
      overview: 'Overview',
      orders: 'Orders & Dispatch',
      products: 'Product Catalogue',
      categories: 'Categories Configuration',
      inventory: 'Inventory Control',
      customers: 'Customers & Accounts',
      newsletter: 'Newsletter Campaigns',
      support: 'Support Tickets',
      customizer: 'Storefront Editor',
      settings: 'Subdomain & Settings'
    };

    let bodyHtml = '';
    if (state.view === 'overview') bodyHtml = renderOverview(metrics);
    else if (state.view === 'orders') bodyHtml = renderOrders();
    else if (state.view === 'products') bodyHtml = renderProducts();
    else if (state.view === 'categories') bodyHtml = renderCategories();
    else if (state.view === 'inventory') bodyHtml = renderInventory();
    else if (state.view === 'customers') bodyHtml = renderCustomers();
    else if (state.view === 'newsletter') bodyHtml = renderNewsletter();
    else if (state.view === 'support') bodyHtml = renderSupport();
    else if (state.view === 'customizer') bodyHtml = customizer.render(() => render());
    else bodyHtml = renderSettings();

    root.innerHTML = `
      <div class="admin-shell">
        <aside class="admin-sidebar ${state.sidebarOpen ? 'open' : ''}">
          <div>
            <a class="brand" href="${subdomainActive ? '/' : '/admin'}">
              <img class="brand-logo-img" src="/media/goorganic%20navigation%20icon.png" alt="GoOrganic">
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
              <button class="admin-nav-btn ${state.view === 'categories' ? 'active' : ''}" data-nav="categories">
                <span>Categories</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'inventory' ? 'active' : ''}" data-nav="inventory">
                <span>Inventory</span>
                ${metrics.lowStockCount ? `<span class="admin-nav-badge">${metrics.lowStockCount}</span>` : ''}
              </button>
              <button class="admin-nav-btn ${state.view === 'customers' ? 'active' : ''}" data-nav="customers">
                <span>Customers</span>
              </button>
              <button class="admin-nav-btn ${state.view === 'newsletter' ? 'active' : ''}" data-nav="newsletter">
                <span>Newsletter</span>
                ${state.newsletterSubscribers.filter((s) => s.status === 'subscribed').length ? `<span class="admin-nav-badge">${state.newsletterSubscribers.filter((s) => s.status === 'subscribed').length}</span>` : ''}
              </button>
              <button class="admin-nav-btn ${state.view === 'support' ? 'active' : ''}" data-nav="support">
                <span>Support Tickets</span>
                ${state.supportTickets.filter((t) => t.status === 'open').length ? `<span class="admin-nav-badge">${state.supportTickets.filter((t) => t.status === 'open').length}</span>` : ''}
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
              <button type="button" class="admin-pill admin-pill-green" id="soundReadyPill" title="Click to unlock order alert audio &amp; browser notifications" style="cursor:pointer;border:0;">Order Alerts On</button>
              <span class="admin-host-pill ${subdomainActive ? 'is-subdomain' : ''}">
                ${escapeHtml(subdomainActive ? window.location.host : `${window.location.host}/admin`)}
              </span>
              <button class="admin-btn admin-btn-primary admin-btn-sm" id="quickAddProductBtn">+ New Product</button>
            </div>
          </header>

          <div class="admin-content">
            ${state.loadError ? `<div class="admin-panel" style="border-color:#d92d20;margin-bottom:16px;"><strong style="color:#b42318;">Backend Connection Notice:</strong> <span class="admin-subtext">${escapeHtml(state.loadError)}</span></div>` : ''}
            ${state.loading ? '<div class="admin-panel"><p class="admin-subtext">Syncing with Supabase database…</p></div>' : bodyHtml}
          </div>
        </main>
      </div>
      ${renderOrderDrawer()}
      ${renderProductModal()}
      ${renderCategoryModal()}
      ${renderCategoryProductOrderModal()}
      <div id="incomingOrderLayer"></div>
      <div class="admin-toast" id="adminToast" role="status" aria-live="polite"></div>
    `;

    bindEvents();
    renderIncomingOrderLayer();
    syncSoundBadges();
  }

  function renderIncomingOrderLayer() {
    const hostEl = root.querySelector('#incomingOrderLayer');
    if (!hostEl) return;
    const order = state.incomingOrderQueue[0];
    if (!order) {
      hostEl.innerHTML = '';
      return;
    }

    const totalQueued = state.incomingOrderQueue.length;
    const isCancelAlert = order._alertType === 'cancelled_by_customer';
    const payStatus = String(order.paymentStatus || '').toLowerCase();
    const isPaidOnline = payStatus === 'paid';
    const items = Array.isArray(order.items) ? order.items : [];
    const refundConfirmOpen = !isCancelAlert && state.incomingRefundConfirmId === order.id;
    const addrText = typeof order.deliveryAddress === 'string'
      ? order.deliveryAddress
      : (order.deliveryAddress?.fullAddress || order.deliveryAddress?.line1 || '—');
    const mapsUrl = buildMapsUrl(order.deliveryCoords, addrText);

    hostEl.innerHTML = `
      <div class="admin-backdrop is-center admin-incoming-backdrop" id="incomingOrderPopup" role="dialog" aria-modal="true" aria-label="${isCancelAlert ? 'Order cancelled by customer alert' : 'New incoming order alert'}">
        <div class="admin-incoming-modal">
          <div class="admin-incoming-head">
            <div class="admin-incoming-badge-row">
              <span class="admin-incoming-ring-dot" aria-hidden="true"></span>
              <span class="admin-incoming-kicker" style="${isCancelAlert ? 'color:#b42318;' : ''}">${isCancelAlert ? 'ORDER CANCELLED BY CUSTOMER · DO NOT PACK' : 'NEW ORDER ARRIVED · ACTION REQUIRED'}</span>
              <span class="admin-pill admin-pill-muted" id="incomingTonePill">Tone: ${escapeHtml((ORDER_RINGTONES[activeToneIdx] || ORDER_RINGTONES[0]).name)}</span>
              ${totalQueued > 1 ? `<span class="admin-pill admin-pill-amber">1 of ${totalQueued} waiting</span>` : ''}
            </div>
            <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" id="incomingMuteBtn">
              ${state.ringtoneSilenced ? 'Resume Ringtone' : 'Silence Ringtone'}
            </button>
          </div>

          <button type="button" class="admin-incoming-audio-warn" id="incomingAudioWarnBtn" ${state.audioBlocked && !state.ringtoneSilenced ? '' : 'hidden'}>
            Browser paused autoplay audio — click here to play ringtone sound
          </button>

          <div class="admin-incoming-summary">
            <div>
              <h2>${escapeHtml(order.customerName || 'Customer')} &middot; ${order.customerPhone ? `<a class="admin-inline-link" href="tel:${escapeHtml(order.customerPhone)}">${escapeHtml(order.customerPhone)}</a>` : 'No phone'}</h2>
              <p class="admin-subtext"><strong>${escapeHtml(order.id)}</strong> &middot; ${escapeHtml(formatDateTimeIN(order.createdAt) || 'Just now')} &middot; ${escapeHtml(String(order.paymentMethod || 'razorpay').toUpperCase())}</p>
            </div>
            <div style="text-align:right;">
              <div class="admin-incoming-total">${formatINR(order.total)}</div>
              <span class="admin-pill ${statusPillClass(order.paymentStatus)}">${escapeHtml(formatPaymentLabel(order.paymentStatus))}</span>
            </div>
          </div>

          <div class="admin-incoming-grid">
            <div class="admin-incoming-card">
              <span class="admin-incoming-label">Customer &amp; Delivery</span>
              <strong style="font-size:15px;">${escapeHtml(order.customerName || 'Customer')}</strong>
              <p style="margin:4px 0;">
                ${order.customerPhone
                  ? `<a class="admin-inline-link" href="tel:${escapeHtml(order.customerPhone)}" style="font-weight:700;font-size:14px;">📞 ${escapeHtml(order.customerPhone)}</a>`
                  : '<span>No phone provided</span>'}
                ${order.customerEmail ? ` &middot; ${escapeHtml(order.customerEmail)}` : ''}
              </p>
              <p class="admin-incoming-addr">${escapeHtml(addrText)}</p>
              ${mapsUrl ? `<a class="admin-inline-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">View delivery pin on Maps &rarr;</a>` : ''}
            </div>

            <div class="admin-incoming-card">
              <span class="admin-incoming-label">Ordered Items (${items.length})</span>
              <ul class="admin-incoming-items">
                ${items.length ? items.map((item) => `
                  <li>
                    <span><strong>${Number(item.qty || 1)} &times;</strong> ${escapeHtml(item.name || item.productId)}${item.unit ? ` <small>(${escapeHtml(item.unit)})</small>` : ''}</span>
                    <b>${formatINR(Number(item.price || 0) * Number(item.qty || 1))}</b>
                  </li>
                `).join('') : '<li><span>Order line items recorded in database</span><b>—</b></li>'}
              </ul>
              <div class="admin-incoming-fees">
                <span>Subtotal ${formatINR(order.subtotal ?? order.total)}</span>
                <span>Delivery ${Number(order.deliveryFee || 0) === 0 ? 'Free' : formatINR(order.deliveryFee)}</span>
              </div>
            </div>
          </div>

          ${isCancelAlert ? `
            <div class="admin-incoming-refund-box" style="background:#FEF3F2;border:1px solid #FECDCA;">
              <p style="margin:0 0 12px;color:#B42318;font-weight:600;font-size:14px;">
                The customer cancelled this order within the 5-minute cancellation window${payStatus === 'refunded' ? ' (online payment refunded automatically)' : ''}. Please stop packing/dispatch for <strong>${escapeHtml(order.id)}</strong>.
              </p>
              <div class="admin-incoming-actions">
                <button type="button" class="admin-btn admin-btn-primary" id="incomingAckCancelBtn">
                  Acknowledge Cancellation &rarr;
                </button>
              </div>
            </div>
          ` : refundConfirmOpen ? `
            <div class="admin-incoming-refund-box">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;margin-bottom:10px;border-radius:10px;background:#FFF8ED;border:1px solid #F3D9B1;">
                <div>
                  <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.6px;color:#8a4f0e;font-weight:700;">Call Customer Before Cancelling</div>
                  <div style="font-size:14px;font-weight:700;color:#1f2d23;margin-top:2px;">
                    ${escapeHtml(order.customerName || 'Customer')} &middot; ${order.customerPhone ? escapeHtml(order.customerPhone) : 'No phone number'}
                  </div>
                </div>
                ${order.customerPhone ? `<a class="admin-btn admin-btn-secondary admin-btn-sm" href="tel:${escapeHtml(order.customerPhone)}">Call ${escapeHtml(order.customerPhone)}</a>` : ''}
              </div>
              <label class="admin-field">
                <span>Reason for offering refund (cancels order &amp; restores stock${isPaidOnline ? ' + refunds Razorpay payment' : ''})</span>
                <input type="text" id="incomingRefundReason" maxlength="200" value="Item unavailable / unable to fulfil right now" placeholder="Reason for refund">
              </label>
              <div class="admin-incoming-actions">
                <button type="button" class="admin-btn admin-btn-secondary" id="incomingCancelRefundStep" ${state.incomingActionBusy ? 'disabled' : ''}>Back</button>
                <button type="button" class="admin-btn admin-btn-danger" id="incomingConfirmRefundBtn" ${state.incomingActionBusy ? 'disabled' : ''}>
                  ${state.incomingActionBusy ? 'Processing Refund…' : (isPaidOnline ? 'Confirm Razorpay Refund & Cancel Order' : 'Confirm Cancel & Mark Refunded')}
                </button>
              </div>
            </div>
          ` : `
            <div class="admin-incoming-actions">
              <button type="button" class="admin-btn admin-btn-danger" id="incomingOfferRefundBtn" ${state.incomingActionBusy ? 'disabled' : ''}>
                Offer Refund &amp; Cancel
              </button>
              <button type="button" class="admin-btn admin-btn-primary" id="incomingAcceptBtn" ${state.incomingActionBusy ? 'disabled' : ''}>
                ${state.incomingActionBusy ? 'Accepting…' : 'Accept & Proceed with Order →'}
              </button>
            </div>
          `}
        </div>
      </div>
    `;

    hostEl.querySelector('#incomingAudioWarnBtn')?.addEventListener('click', () => {
      unlockAudioGesture();
    });
    hostEl.querySelector('#incomingMuteBtn')?.addEventListener('click', () => {
      if (state.ringtoneSilenced) {
        state.ringtoneSilenced = false;
        unlockAudioGesture();
        playRingBurst();
      } else {
        state.ringtoneSilenced = true;
        stopActiveOscillators();
      }
      renderIncomingOrderLayer();
      syncSoundBadges();
    });

    hostEl.querySelector('#incomingAckCancelBtn')?.addEventListener('click', () => {
      markOrderAcknowledged('cancel:' + order.id);
      state.incomingOrderQueue = state.incomingOrderQueue.filter((q) => q.id !== order.id);
      if (!state.incomingOrderQueue.length) {
        stopTitleFlash();
        stopOrderRingtone();
      } else {
        pickNextRandomToneIndex();
        syncSoundBadges();
      }
      state.view = 'orders';
      state.selectedOrderId = order.id;
      renderIncomingOrderLayer();
      render();
    });

    hostEl.querySelector('#incomingOfferRefundBtn')?.addEventListener('click', () => {
      state.incomingRefundConfirmId = order.id;
      renderIncomingOrderLayer();
    });
    hostEl.querySelector('#incomingCancelRefundStep')?.addEventListener('click', () => {
      state.incomingRefundConfirmId = null;
      renderIncomingOrderLayer();
    });

    hostEl.querySelector('#incomingAcceptBtn')?.addEventListener('click', async () => {
      state.incomingActionBusy = true;
      renderIncomingOrderLayer();
      try {
        await acceptAdminOrder(order.id);
        markOrderAcknowledged(order.id);
        state.incomingOrderQueue = state.incomingOrderQueue.filter((q) => q.id !== order.id);
        state.incomingRefundConfirmId = null;
        if (!state.incomingOrderQueue.length) {
          stopTitleFlash();
          stopOrderRingtone();
        } else {
          pickNextRandomToneIndex();
          syncSoundBadges();
        }
        state.view = 'orders';
        state.selectedOrderId = order.id;
        showToast(`Order ${order.id} accepted! Ready for dispatch.`);
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not accept order');
      } finally {
        state.incomingActionBusy = false;
        renderIncomingOrderLayer();
      }
    });

    hostEl.querySelector('#incomingConfirmRefundBtn')?.addEventListener('click', async () => {
      const reason = String(hostEl.querySelector('#incomingRefundReason')?.value || '').trim() || 'Refund offered by store admin';
      state.incomingActionBusy = true;
      renderIncomingOrderLayer();
      try {
        const res = await refundAdminOrder(order.id, reason);
        markOrderAcknowledged(order.id);
        markOrderAcknowledged('cancel:' + order.id);
        state.incomingOrderQueue = state.incomingOrderQueue.filter((q) => q.id !== order.id);
        state.incomingRefundConfirmId = null;
        if (!state.incomingOrderQueue.length) {
          stopTitleFlash();
          stopOrderRingtone();
        } else {
          pickNextRandomToneIndex();
          syncSoundBadges();
        }
        const notified = res.customerNotified || {};
        const notifyNote = notified.emailSent
          ? 'Customer notified via email & storefront alert.'
          : 'Customer notified on storefront Order History & Tracking.';
        showToast(
          res.gatewayRefundId
            ? `Razorpay refund ${res.gatewayRefundId} issued for ${order.id}. ${notifyNote}`
            : `Order ${order.id} cancelled & marked refunded. ${notifyNote}`
        );
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not process refund');
      } finally {
        state.incomingActionBusy = false;
        renderIncomingOrderLayer();
      }
    });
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

    const signOutHandler = async () => {
      const first = await askAdminConfirm({
        title: 'Sign Out of Admin?',
        message: 'Are you sure you want to sign out of GoOrganic Admin?',
        confirmLabel: 'Continue',
        cancelLabel: 'Stay Signed In'
      });
      if (!first) return;
      const second = await askAdminConfirm({
        title: 'Confirm Sign Out (Step 2 of 2)',
        message: 'Please confirm again: Are you really sure you want to log out?',
        confirmLabel: 'Yes, Sign Out',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!second) return;
      if (orderPollTimer) {
        clearInterval(orderPollTimer);
        orderPollTimer = null;
      }
      stopTitleFlash();
      stopOrderRingtone();
      document.removeEventListener('pointerdown', unlockAudioGesture);
      document.removeEventListener('keydown', unlockAudioGesture);
      document.removeEventListener('visibilitychange', handleVisibilityPoll);
      if (typeof options.onSignOut === 'function') options.onSignOut();
    };
    root.querySelector('#sidebarSignOutBtn')?.addEventListener('click', signOutHandler);
    root.querySelector('#signOutSettingsBtn')?.addEventListener('click', signOutHandler);

    root.querySelector('#soundReadyPill')?.addEventListener('click', async () => {
      unlockAudioGesture();
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
      if (!state.ringtoneActive) {
        state.ringtoneActive = true;
        state.ringtoneSilenced = false;
        playRingBurst();
        setTimeout(() => {
          if (!state.incomingOrderQueue.length) stopOrderRingtone();
        }, 950);
      }
      showToast('Order alert sound & notifications enabled');
    });

    root.querySelector('#quickAddProductBtn')?.addEventListener('click', () => {
      state.modalMode = 'create';
      state.editingProductId = null;
      render();
    });

    function bindOrdersResultsEvents() {
      const container = root.querySelector('#ordersResults') || root;
      container.querySelectorAll('[data-order-status]').forEach((select) => {
        select.addEventListener('change', async (e) => {
          const order = state.orders.find((o) => o.id === select.dataset.orderStatus);
          if (!order) return;
          const nextStatus = e.target.value;
          if (nextStatus === 'Cancelled' && order.status !== 'Cancelled') {
            const ok = await askAdminConfirm({
              title: `Cancel Order ${order.id}?`,
              message: 'This will cancel the order and restore item stock.',
              confirmLabel: 'Cancel Order',
              cancelLabel: 'Keep Order',
              danger: true
            });
            if (!ok) {
              select.value = order.status;
              return;
            }
          }
          try {
            await updateAdminOrderStatus(order.id, nextStatus);
            showToast(`Order ${order.id} marked ${nextStatus}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not update order status');
            render();
          }
        });
      });
      container.querySelectorAll('[data-quick-order-status]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const orderId = btn.dataset.orderId;
          const nextStatus = btn.dataset.quickOrderStatus;
          if (!orderId || !nextStatus) return;
          try {
            await updateAdminOrderStatus(orderId, nextStatus);
            showToast(`Order ${orderId} marked ${nextStatus}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not update order status');
          }
        });
      });
      container.querySelectorAll('[data-open-order]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedOrderId = btn.dataset.openOrder;
          render();
        });
      });
      container.querySelectorAll('[data-delete-order]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const orderId = btn.dataset.deleteOrder;
          if (!orderId) return;
          const ok = await showAdminConfirmModal(
            'Delete Order',
            `Permanently delete order ${orderId}? This removes the order and its payment/delivery records.`,
            { confirmLabel: 'Delete Order', danger: true }
          );
          if (!ok) return;
          try {
            await deleteAdminOrder(orderId);
            if (state.selectedOrderId === orderId) state.selectedOrderId = null;
            showToast(`Order ${orderId} deleted`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not delete order');
          }
        });
      });
    }

    function updateOrdersResults() {
      const container = root.querySelector('#ordersResults');
      if (!container) return render();
      container.innerHTML = renderOrdersTableHtml();
      const countNote = root.querySelector('#ordersCountNote');
      if (countNote) {
        countNote.textContent = `${filterOrders().length} order(s) shown`;
      }
      bindOrdersResultsEvents();
    }

    // Orders queue tabs, filters & actions
    root.querySelectorAll('[data-order-queue]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.orderFilter = btn.dataset.orderQueue || 'All';
        render();
      });
    });
    root.querySelector('#orderSearchInput')?.addEventListener('input', (e) => {
      state.orderSearch = e.target.value;
      updateOrdersResults();
    });
    root.querySelector('#orderStatusFilter')?.addEventListener('change', (e) => {
      state.orderFilter = e.target.value;
      render();
    });
    root.querySelector('#orderPaymentFilter')?.addEventListener('change', (e) => {
      state.orderPaymentFilter = e.target.value;
      updateOrdersResults();
    });
    root.querySelector('#refreshOrdersBtn')?.addEventListener('click', () => {
      refreshAllData(false);
    });
    root.querySelector('#clearLastMonthOrdersBtn')?.addEventListener('click', async () => {
      const ok = await showAdminConfirmModal(
        'Clear Last Month Orders',
        'Permanently delete all orders from last month and earlier? Current month orders will be kept.',
        { confirmLabel: 'Clear Last Month', danger: true }
      );
      if (!ok) return;
      try {
        const res = await clearLastMonthAdminOrders();
        const count = Number(res?.deletedCount || 0);
        showToast(count ? `Cleared ${count} past order(s)` : 'No past-month orders to clear');
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not clear past orders');
      }
    });
    bindOrdersResultsEvents();

    // Order & Dispatch drawer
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
    root.querySelector('#copyDispatchBtn')?.addEventListener('click', async () => {
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      if (!order) return;
      const coords = order.deliveryAddressObj && order.deliveryAddressObj.coordinates;
      const mapsUrl = buildMapsUrl(coords, order.deliveryAddress);
      const lines = [
        `Order ${order.id} (${formatINR(order.total)} · ${formatPaymentLabel(order.paymentStatus)})`,
        `Customer: ${order.customerName || 'Customer'}${order.customerPhone ? ` · ${order.customerPhone}` : ''}`,
        `Address: ${order.deliveryAddress || '—'}`,
        mapsUrl ? `Map: ${mapsUrl}` : '',
        `Items: ${order.items.map((i) => `${i.name || getProductName(i.productId)} x${i.qty || i.quantity || 1}`).join(', ')}`
      ].filter(Boolean).join('\n');
      try {
        await navigator.clipboard.writeText(lines);
        showToast('Dispatch summary copied');
      } catch {
        showToast('Could not copy automatically');
      }
    });
    root.querySelector('#markCodPaidBtn')?.addEventListener('click', async () => {
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      if (!order) return;
      try {
        await updateAdminOrder(order.id, { paymentStatus: 'paid' });
        showToast(`Marked ${order.id} payment as Paid`);
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not update payment status');
      }
    });
    root.querySelector('#drawerStageForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      if (!order) return;
      const fd = new FormData(e.currentTarget);
      const nextStatus = fd.get('status') ? String(fd.get('status')) : order.status;
      const nextPay = String(fd.get('paymentStatus') || order.paymentStatus);
      if (nextStatus === 'Cancelled' && order.status !== 'Cancelled') {
        const ok = await askAdminConfirm({
          title: `Cancel Order ${order.id}?`,
          message: 'This will cancel the order and restore item stock.',
          confirmLabel: 'Cancel Order',
          cancelLabel: 'Keep Order',
          danger: true
        });
        if (!ok) return;
      }
      try {
        const patch = { paymentStatus: nextPay };
        if (nextStatus !== order.status) patch.status = nextStatus;
        await updateAdminOrder(order.id, patch);
        showToast(`Updated ${order.id}`);
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not update order stage');
      }
    });
    root.querySelector('#dispatchForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const order = state.orders.find((o) => o.id === state.selectedOrderId);
      if (!order) return;
      const fd = new FormData(e.currentTarget);
      const dispatchStatus = String(fd.get('dispatchStatus') || 'assigned');
      const advanceOrder = fd.get('advanceOrder') === 'on';
      let nextOrderStatus;
      if (dispatchStatus === 'delivered') {
        nextOrderStatus = 'Delivered';
      } else if (advanceOrder && ['assigned', 'picked_up', 'in_transit'].includes(dispatchStatus) && order.status !== 'Delivered' && order.status !== 'Cancelled') {
        nextOrderStatus = 'Out for Delivery';
      }
      const fareRaw = String(fd.get('fareInr') || '').trim();
      try {
        await updateAdminOrder(order.id, {
          ...(nextOrderStatus ? { status: nextOrderStatus } : {}),
          dispatch: {
            provider: String(fd.get('provider') || 'self'),
            status: dispatchStatus,
            trackingId: sanitizeLine(fd.get('trackingId'), 120),
            eta: sanitizeLine(fd.get('eta'), 80),
            fareInr: fareRaw ? Math.max(0, Number(fareRaw)) : null,
            trackingUrl: sanitizeLine(fd.get('trackingUrl'), 500)
          }
        });
        showToast(`Dispatch saved for ${order.id}`);
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not save dispatch');
      }
    });

    function bindProductResultsEvents() {
      const container = root.querySelector('#productsResults') || root;
      container.querySelectorAll('[data-edit-product]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.modalMode = 'edit';
          state.editingProductId = btn.dataset.editProduct;
          render();
        });
      });
      container.querySelectorAll('[data-delete-product]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.deleteProduct;
          const ok = await askAdminConfirm({
            title: 'Remove Product?',
            message: `Delete or archive product "${id}"?`,
            confirmLabel: 'Remove Product',
            cancelLabel: 'Cancel',
            danger: true
          });
          if (!ok) return;
          try {
            await deleteAdminProduct(id);
            showToast(`Removed ${id}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not delete product');
          }
        });
      });
      container.querySelectorAll('[data-toggle-stock]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const product = state.products.find((p) => p.id === btn.dataset.toggleStock);
          if (!product) return;
          try {
            await saveAdminProduct({ id: product.id, inStock: !product.inStock }, 'edit');
            showToast(`${product.name} updated`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not update stock status');
          }
        });
      });
    }

    function updateProductResults() {
      const container = root.querySelector('#productsResults');
      if (!container) return render();
      container.innerHTML = renderProductsTableHtml();
      bindProductResultsEvents();
    }

    // Products filters & actions
    root.querySelector('#productSearchInput')?.addEventListener('input', (e) => {
      state.productSearch = e.target.value;
      updateProductResults();
    });
    root.querySelector('#productCatFilter')?.addEventListener('change', (e) => {
      state.productCategory = e.target.value;
      updateProductResults();
    });
    root.querySelector('#addCategoryBtn')?.addEventListener('click', () => {
      state.categoryModalMode = 'create';
      state.editingCategoryId = null;
      render();
    });
    root.querySelector('#openNewCategoryBtn')?.addEventListener('click', () => {
      state.categoryModalMode = 'create';
      state.editingCategoryId = null;
      render();
    });

    function bindCategoriesResultsEvents() {
      const container = root.querySelector('#categoriesResults') || root;
      container.querySelectorAll('[data-toggle-cat-children]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = btn.dataset.toggleCatChildren;
          if (!cid) return;
          if (state.expandedAdminCategoryParents.has(cid)) {
            state.expandedAdminCategoryParents.delete(cid);
          } else {
            state.expandedAdminCategoryParents.add(cid);
          }
          updateCategoriesResults();
        });
      });
      container.querySelectorAll('[data-order-cat-products]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = btn.dataset.orderCatProducts;
          if (!cid) return;
          state.orderingCategoryId = cid;
          state.orderingProductIds = getOrderedProductsForCategory(cid).map((p) => p.id);
          render();
        });
      });
      container.querySelectorAll('[data-edit-category]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.categoryModalMode = 'edit';
          state.editingCategoryId = btn.dataset.editCategory;
          render();
        });
      });
      container.querySelectorAll('[data-toggle-cat-active]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const cat = state.categories.find((c) => c.id === btn.dataset.toggleCatActive);
          if (!cat) return;
          try {
            await saveAdminCategory({ id: cat.id, isActive: cat.isActive === false }, 'edit');
            showToast(`${cat.name} ${cat.isActive === false ? 'published' : 'archived'}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not update category');
          }
        });
      });
      container.querySelectorAll('[data-delete-category]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.deleteCategory;
          const ok = await askAdminConfirm({
            title: 'Delete Category?',
            message: `Delete category "${id}"?`,
            confirmLabel: 'Delete Category',
            cancelLabel: 'Cancel',
            danger: true
          });
          if (!ok) return;
          try {
            await deleteAdminCategory(id);
            showToast(`Deleted category ${id}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not delete category');
          }
        });
      });
    }

    function updateCategoriesResults() {
      const container = root.querySelector('#categoriesResults');
      if (!container) return render();
      container.innerHTML = renderCategoriesTableHtml();
      bindCategoriesResultsEvents();
    }

    root.querySelector('#categorySearchInput')?.addEventListener('input', (e) => {
      state.categorySearch = e.target.value;
      updateCategoriesResults();
    });
    root.querySelector('#categoryStatusFilter')?.addEventListener('change', (e) => {
      state.categoryFilter = e.target.value;
      updateCategoriesResults();
    });
    bindCategoriesResultsEvents();
    root.querySelector('#addProductBtn')?.addEventListener('click', () => {
      state.modalMode = 'create';
      state.editingProductId = null;
      render();
    });
    bindProductResultsEvents();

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
    root.querySelector('#productImageFile')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const status = root.querySelector('#productUploadStatus');
      const urlInput = root.querySelector('#productImgUrlInput');
      const preview = root.querySelector('#productImgPreview');
      if (status) status.textContent = 'Uploading to Supabase Storage…';
      try {
        const uploaded = await uploadAdminImage(file, 'product-images');
        if (urlInput) urlInput.value = uploaded.url;
        if (preview) {
          preview.src = uploaded.url;
          preview.hidden = false;
        }
        if (status) status.textContent = 'Uploaded!';
        showToast('Product image uploaded');
      } catch (err) {
        if (status) status.textContent = err.message || 'Upload failed';
        showToast(err.message || 'Image upload failed');
      }
    });
    root.querySelector('#productForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const id = sanitizeLine(fd.get('id'), 64).toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const categoryId = String(fd.get('categoryId'));
      const cat = categoryOptions().find((c) => c.id === categoryId);
      const originalPriceRaw = String(fd.get('originalPrice') || '').trim();
      const payload = {
        id,
        name: sanitizeLine(fd.get('name'), 100),
        categoryId,
        categoryName: cat ? cat.name : categoryId,
        price: Math.max(1, Number(fd.get('price')) || 1),
        originalPrice: originalPriceRaw ? Number(originalPriceRaw) : null,
        unit: sanitizeLine(fd.get('unit'), 30),
        stockQty: Math.max(0, Number(fd.get('stockQty')) || 0),
        tag: sanitizeLine(fd.get('tag'), 30).toUpperCase(),
        img: sanitizeLine(fd.get('img'), 500),
        desc: sanitizeText(fd.get('desc'), 1000),
        inStock: fd.get('inStock') === 'on',
        isFeatured: fd.get('isFeatured') === 'on',
        isBestseller: fd.get('isBestseller') === 'on',
        isNew: fd.get('isNew') === 'on',
        isTraditional: fd.get('isTraditional') === 'on'
      };

      try {
        await saveAdminProduct(payload, state.modalMode === 'edit' ? 'edit' : 'create');
        showToast(state.modalMode === 'edit' ? `Updated ${payload.name}` : `Created ${payload.name}`);
        state.modalMode = null;
        state.editingProductId = null;
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not save product');
      }
    });

    // Category Modal
    const closeCategoryModal = () => {
      state.categoryModalMode = null;
      state.editingCategoryId = null;
      render();
    };
    root.querySelector('#closeCategoryModal')?.addEventListener('click', closeCategoryModal);
    root.querySelector('#cancelCategoryModal')?.addEventListener('click', closeCategoryModal);
    root.querySelector('#openCatProdOrderFromEditBtn')?.addEventListener('click', () => {
      const cid = state.editingCategoryId;
      if (!cid) return;
      state.categoryModalMode = null;
      state.editingCategoryId = null;
      state.orderingCategoryId = cid;
      state.orderingProductIds = getOrderedProductsForCategory(cid).map((p) => p.id);
      render();
    });
    root.querySelector('#categoryModalBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'categoryModalBackdrop') closeCategoryModal();
    });
    if (state.categoryModalMode === 'create') {
      const nameIn = root.querySelector('#catNameInput');
      const slugIn = root.querySelector('#catSlugInput');
      if (nameIn && slugIn) {
        nameIn.addEventListener('input', () => {
          if (!slugIn.dataset.manual) {
            slugIn.value = nameIn.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
          }
        });
        slugIn.addEventListener('input', () => {
          slugIn.dataset.manual = slugIn.value.trim() ? '1' : '';
        });
      }
    }
    root.querySelector('#categoryImageFile')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const status = root.querySelector('#categoryUploadStatus');
      const urlInput = root.querySelector('#categoryImgUrlInput');
      const preview = root.querySelector('#categoryImgPreview');
      if (status) status.textContent = 'Uploading to Supabase Storage…';
      try {
        const uploaded = await uploadAdminImage(file, 'product-images');
        if (urlInput) urlInput.value = uploaded.url;
        if (preview) {
          preview.src = uploaded.url;
          preview.hidden = false;
        }
        if (status) status.textContent = 'Uploaded!';
        showToast('Category image uploaded');
      } catch (err) {
        if (status) status.textContent = err.message || 'Upload failed';
        showToast(err.message || 'Image upload failed');
      }
    });
    root.querySelector('#categoryForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const isEdit = state.categoryModalMode === 'edit';
      const payload = {
        id: sanitizeLine(fd.get('id'), 64).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        name: sanitizeLine(fd.get('name'), 80),
        parentId: sanitizeLine(fd.get('parentId'), 64) || null,
        sortOrder: Math.max(0, Number(fd.get('sortOrder')) || 0),
        color: sanitizeLine(fd.get('color'), 20) || '#36A968',
        img: sanitizeLine(fd.get('img'), 500),
        desc: sanitizeLine(fd.get('desc'), 300),
        isActive: fd.get('isActive') === 'on'
      };
      try {
        await saveAdminCategory(payload, isEdit ? 'edit' : 'create');
        showToast(isEdit ? `Updated category ${payload.name}` : `Created category ${payload.name}`);
        state.categoryModalMode = null;
        state.editingCategoryId = null;
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not save category');
      }
    });

    const closeCatOrderModal = () => {
      state.orderingCategoryId = null;
      state.orderingProductIds = [];
      state.orderingSaving = false;
      render();
    };
    root.querySelector('#closeCatProdOrderModal')?.addEventListener('click', closeCatOrderModal);
    root.querySelector('#cancelCatProdOrderModal')?.addEventListener('click', closeCatOrderModal);
    root.querySelector('#catProdOrderBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'catProdOrderBackdrop') closeCatOrderModal();
    });
    const moveOrderedProduct = (fromIdx, toIdx) => {
      const list = state.orderingProductIds.slice();
      if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length || fromIdx === toIdx) return;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      state.orderingProductIds = list;
      render();
    };
    root.querySelectorAll('[data-move-prod-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.moveProdUp);
        moveOrderedProduct(idx, idx - 1);
      });
    });
    root.querySelectorAll('[data-move-prod-down]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.moveProdDown);
        moveOrderedProduct(idx, idx + 1);
      });
    });
    root.querySelectorAll('[data-move-prod-top]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.moveProdTop);
        moveOrderedProduct(idx, 0);
      });
    });
    root.querySelectorAll('[data-prod-pos-input]').forEach((input) => {
      input.addEventListener('change', () => {
        const fromIdx = Number(input.dataset.prodPosInput);
        const targetPos = Math.max(1, Math.min(state.orderingProductIds.length, Math.round(Number(input.value) || 1)));
        moveOrderedProduct(fromIdx, targetPos - 1);
      });
    });
    root.querySelector('#resetCatProdOrderBtn')?.addEventListener('click', async () => {
      const cid = state.orderingCategoryId;
      if (!cid) return;
      state.orderingSaving = true;
      render();
      try {
        const cfg = await fetchSiteConfig();
        const nextMap = { ...(cfg.categoryProductOrder || {}) };
        delete nextMap[cid];
        const saved = await saveSiteConfig({ ...cfg, categoryProductOrder: nextMap });
        if (!saved.ok) throw new Error(saved.error || 'Could not reset order');
        state.categoryProductOrder = nextMap;
        showToast('Reset category product order to default');
        closeCatOrderModal();
      } catch (err) {
        state.orderingSaving = false;
        showToast(err.message || 'Could not reset order');
        render();
      }
    });
    root.querySelector('#saveCatProdOrderBtn')?.addEventListener('click', async () => {
      const cid = state.orderingCategoryId;
      if (!cid) return;
      state.orderingSaving = true;
      render();
      try {
        const cfg = await fetchSiteConfig();
        const nextMap = {
          ...(cfg.categoryProductOrder || {}),
          [cid]: state.orderingProductIds.slice()
        };
        const saved = await saveSiteConfig({ ...cfg, categoryProductOrder: nextMap });
        if (!saved.ok) throw new Error(saved.error || 'Could not save order');
        state.categoryProductOrder = nextMap;
        showToast('Category product order saved & live!');
        closeCatOrderModal();
      } catch (err) {
        state.orderingSaving = false;
        showToast(err.message || 'Could not save product order');
        render();
      }
    });

    function bindInventoryResultsEvents() {
      const container = root.querySelector('#inventoryResults') || root;
      container.querySelectorAll('[data-toggle-inv-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const catId = btn.dataset.toggleInvCat;
          if (state.collapsedInvCategories.has(catId)) {
            state.collapsedInvCategories.delete(catId);
          } else {
            state.collapsedInvCategories.add(catId);
          }
          updateInventoryResults();
        });
      });
      container.querySelectorAll('[data-inv-dec]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.invDec;
          const nextQty = Math.max(0, Number(state.inventory[id] ?? 0) - 1);
          try {
            await adjustAdminInventory({ productId: id, stockQty: nextQty, reason: 'manual_adjustment' });
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Stock update failed');
          }
        });
      });
      container.querySelectorAll('[data-inv-inc]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.invInc;
          const nextQty = Number(state.inventory[id] ?? 0) + 1;
          try {
            await adjustAdminInventory({ productId: id, stockQty: nextQty, reason: 'manual_adjustment' });
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Stock update failed');
          }
        });
      });
      container.querySelectorAll('[data-inv-input]').forEach((input) => {
        input.addEventListener('change', async () => {
          const id = input.dataset.invInput;
          const nextQty = Math.max(0, Number(input.value) || 0);
          try {
            await adjustAdminInventory({ productId: id, stockQty: nextQty, reason: 'manual_adjustment' });
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Stock update failed');
          }
        });
      });
    }

    function updateInventoryResults() {
      const container = root.querySelector('#inventoryResults');
      if (!container) return render();
      container.innerHTML = renderInventoryResultsHtml();
      bindInventoryResultsEvents();
    }

    // Inventory controls
    root.querySelector('#inventorySearchInput')?.addEventListener('input', (e) => {
      state.inventorySearch = e.target.value;
      updateInventoryResults();
    });
    root.querySelector('#inventoryCatFilter')?.addEventListener('change', (e) => {
      state.inventoryCategory = e.target.value;
      updateInventoryResults();
    });
    root.querySelector('#inventoryFilter')?.addEventListener('change', (e) => {
      state.inventoryFilter = e.target.value;
      updateInventoryResults();
    });
    root.querySelector('#inventoryToggleAllBtn')?.addEventListener('click', () => {
      const groups = groupProductsByCategory(filterInventoryProducts());
      const anyExpanded = groups.some((g) => !state.collapsedInvCategories.has(g.id));
      if (anyExpanded) {
        groups.forEach((g) => state.collapsedInvCategories.add(g.id));
      } else {
        state.collapsedInvCategories.clear();
      }
      render();
    });
    root.querySelector('#restockLowBtn')?.addEventListener('click', async () => {
      const adjustments = filterInventoryProducts()
        .filter((p) => Number(state.inventory[p.id] ?? 0) <= LOW_STOCK_THRESHOLD)
        .map((p) => ({
          productId: p.id,
          stockQty: Number(state.inventory[p.id] ?? 0) + 20,
          reason: 'restock'
        }));
      if (!adjustments.length) {
        showToast('No low-stock SKUs to restock');
        return;
      }
      try {
        await adjustAdminInventory(adjustments);
        showToast(`Restocked ${adjustments.length} SKU(s) (+20 units)`);
        await refreshAllData(true);
      } catch (err) {
        showToast(err.message || 'Could not restock');
      }
    });
    bindInventoryResultsEvents();

    // Support tickets & newsletter management
    root.querySelector('#supportSearchInput')?.addEventListener('input', (e) => {
      state.supportSearch = e.target.value || '';
      render();
      const el = root.querySelector('#supportSearchInput');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
    root.querySelectorAll('[data-support-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.supportFilter = btn.dataset.supportFilter || 'all';
        render();
      });
    });
    root.querySelectorAll('[data-open-ticket-order]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const oid = btn.dataset.openTicketOrder;
        if (!oid) return;
        state.view = 'orders';
        state.selectedOrderId = oid;
        render();
      });
    });
    root.querySelectorAll('[data-ticket-status]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.ticketStatus;
        const status = sel.value;
        try {
          await updateAdminSupportTicket(id, status);
          showToast(`Ticket updated to ${status}`);
          await refreshAllData(true);
        } catch (err) {
          showToast(err.message || 'Could not update ticket');
        }
      });
    });

    function bindNewsletterSubscriberRowEvents() {
      root.querySelectorAll('[data-toggle-sub]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.toggleSub;
          const nextStatus = btn.dataset.nextStatus;
          try {
            await updateNewsletterSubscriber(id, nextStatus);
            showToast(`Subscriber marked as ${nextStatus}`);
            await refreshAllData(true);
          } catch (err) {
            showToast(err.message || 'Could not update subscriber');
          }
        });
      });

      root.querySelectorAll('[data-nl-check]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const email = cb.dataset.nlCheck;
          if (!email) return;
          if (cb.checked) {
            state.newsletterSelectedEmails.add(email);
            state.newsletterMode = 'selected';
          } else {
            state.newsletterSelectedEmails.delete(email);
          }
          render();
        });
      });

      root.querySelectorAll('[data-nl-direct]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const email = btn.dataset.nlDirect;
          if (!email) return;
          state.newsletterSelectedEmails = new Set([email]);
          state.newsletterMode = 'selected';
          state.newsletterResult = null;
          render();
          root.querySelector('#nlSubjectInput')?.focus();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
    }
    bindNewsletterSubscriberRowEvents();

    if (state.view === 'newsletter') {
      root.querySelectorAll('input[name="nlMode"]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.newsletterMode = radio.value === 'selected' ? 'selected' : 'all';
          render();
        });
      });

      root.querySelector('#nlSubjectInput')?.addEventListener('input', (e) => {
        state.newsletterSubject = e.target.value;
      });
      root.querySelector('#nlMessageInput')?.addEventListener('input', (e) => {
        state.newsletterMessage = e.target.value;
      });

      root.querySelector('#nlPreviewToggleBtn')?.addEventListener('click', () => {
        state.newsletterPreview = !state.newsletterPreview;
        render();
      });

      root.querySelectorAll('[data-nl-template]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.nlTemplate;
          if (key === 'harvest') {
            state.newsletterSubject = 'Fresh Seasonal Harvest at GoOrganic Anna Nagar';
            state.newsletterMessage = 'Vanakkam from GoOrganic Store!\n\nThis week’s fresh harvest of native Tamil heirloom rice (Karuppu Kavuni, Mapillai Samba), wood-pressed chekku oils, and wild forest honey is now in stock.\n\nOrder online at goorganic.co.in for free delivery on orders above ₹500 across Chennai.';
          } else if (key === 'arrivals') {
            state.newsletterSubject = 'New Organic Arrivals — Millets, A2 Dairy & Pantry Staples';
            state.newsletterMessage = 'Hello from GoOrganic,\n\nWe have added fresh small-batch traditional foods, native millets, and A2 products to our online catalogue.\n\nVisit goorganic.co.in/shop to explore what just arrived.';
          } else if (key === 'offer') {
            state.newsletterSubject = 'Weekend Farm-Fresh Picks & Free Delivery Above ₹500';
            state.newsletterMessage = 'Warm greetings from GoOrganic Store!\n\nStock up on chemical-free kitchen staples, cold-pressed oils, and healthy snacks this weekend with doorstep delivery across Chennai.';
          }
          render();
        });
      });

      root.querySelector('#nlSelectAllSubBtn')?.addEventListener('click', () => {
        const active = (state.newsletterSubscribers || [])
          .filter((s) => s.status === 'subscribed')
          .map((s) => String(s.email || '').toLowerCase());
        state.newsletterSelectedEmails = new Set(active);
        state.newsletterMode = 'selected';
        render();
      });

      root.querySelector('#nlClearSelBtn')?.addEventListener('click', () => {
        state.newsletterSelectedEmails.clear();
        render();
      });

      root.querySelector('#nlSearchInput')?.addEventListener('input', (e) => {
        state.newsletterSearch = e.target.value;
        const tbody = root.querySelector('#nlSubscribersBody');
        if (tbody) {
          tbody.innerHTML = renderNewsletterRowsHtml();
          bindNewsletterSubscriberRowEvents();
        }
      });

      root.querySelector('#nlStatusFilter')?.addEventListener('change', (e) => {
        state.newsletterStatusFilter = e.target.value;
        const tbody = root.querySelector('#nlSubscribersBody');
        if (tbody) {
          tbody.innerHTML = renderNewsletterRowsHtml();
          bindNewsletterSubscriberRowEvents();
        }
      });

      root.querySelector('#newsletterComposeForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (state.newsletterSending) return;
        const subject = String(state.newsletterSubject || '').trim();
        const message = String(state.newsletterMessage || '').trim();
        const sendToAll = state.newsletterMode === 'all';
        const recipientEmails = sendToAll ? [] : Array.from(state.newsletterSelectedEmails);

        if (!subject || !message) {
          showToast('Please enter both subject and message');
          return;
        }

        state.newsletterSending = true;
        state.newsletterResult = null;
        render();

        try {
          const res = await sendAdminNewsletter({
            subject,
            message,
            recipientEmails,
            sendToAll
          });
          state.newsletterSending = false;
          state.newsletterResult = {
            ok: true,
            summary: `Sent to ${res.sentCount} of ${res.totalRecipients} subscriber(s)${res.failedCount ? ` (${res.failedCount} failed)` : ''}.`,
            meta: `From: ${res.fromUsed} · Reply-To: ${res.replyTo}${res.usedFallback ? ' (Verified domain sender used with Reply-To set to your login email)' : ''}`
          };
          state.newsletterSentLogs.unshift({
            sentAt: formatDateTimeIN(new Date().toISOString()),
            subject,
            fromUsed: res.fromUsed || user.email,
            sentCount: res.sentCount,
            totalRecipients: res.totalRecipients
          });
          showToast(`Newsletter sent to ${res.sentCount} subscriber(s)`);
        } catch (err) {
          state.newsletterSending = false;
          state.newsletterResult = {
            ok: false,
            summary: err.message || 'Could not send newsletter',
            meta: ''
          };
          showToast(err.message || 'Could not send newsletter');
        }
        render();
      });
    }

    // Settings export & refresh
    root.querySelector('#exportOrdersBtn')?.addEventListener('click', () => {
      downloadJson('goorganic-orders.json', state.orders);
      showToast('Exported orders JSON');
    });
    root.querySelector('#exportProductsBtn')?.addEventListener('click', () => {
      downloadJson('goorganic-products.json', state.products);
      showToast('Exported products JSON');
    });
    root.querySelector('#refreshDbBtn')?.addEventListener('click', () => {
      refreshAllData(false);
    });

    root.querySelector('#adminPwStep1Form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.pwBusy) return;
      const currentPassword = String(root.querySelector('#adminCurrentPwInput')?.value || '');
      if (!currentPassword) return;
      state.pwBusy = true;
      state.pwStatusMsg = '';
      render();
      try {
        const res = await requestAdminPasswordOtp(currentPassword);
        state.pwBusy = false;
        state.pwChallengeToken = res.challengeToken || '';
        state.pwStep = 2;
        state.pwStatusOk = true;
        state.pwStatusMsg = `6-digit verification code sent to ${res.email || user.email}. Valid for 10 minutes.`;
        showToast('Verification code sent to your admin email');
      } catch (err) {
        state.pwBusy = false;
        state.pwStatusOk = false;
        state.pwStatusMsg = err.message || 'Could not send verification code';
        showToast(state.pwStatusMsg);
      }
      render();
    });

    root.querySelector('#adminPwResetStepBtn')?.addEventListener('click', () => {
      state.pwStep = 1;
      state.pwChallengeToken = '';
      state.pwStatusMsg = '';
      render();
    });

    root.querySelector('#adminPwStep2Form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.pwBusy) return;
      const otpCode = String(root.querySelector('#adminOtpCodeInput')?.value || '').trim();
      const newPassword = String(root.querySelector('#adminNewPwInput')?.value || '');
      const confirmPassword = String(root.querySelector('#adminConfirmPwInput')?.value || '');
      state.pwBusy = true;
      state.pwStatusMsg = '';
      render();
      try {
        const res = await confirmAdminPasswordChange({
          challengeToken: state.pwChallengeToken,
          otpCode,
          newPassword,
          confirmPassword
        });
        state.pwBusy = false;
        state.pwStep = 1;
        state.pwChallengeToken = '';
        state.pwStatusOk = true;
        state.pwStatusMsg = res.message || 'Password updated successfully.';
        showToast('Admin password updated!');
      } catch (err) {
        state.pwBusy = false;
        state.pwStatusOk = false;
        state.pwStatusMsg = err.message || 'Could not update password';
        showToast(state.pwStatusMsg);
      }
      render();
    });

    root.querySelector('#addAdminForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.teamBusy) return;
      const fullName = String(root.querySelector('#newAdminNameInput')?.value || '').trim();
      const email = String(root.querySelector('#newAdminEmailInput')?.value || '').trim().toLowerCase();
      const phone = String(root.querySelector('#newAdminPhoneInput')?.value || '').trim();
      const password = String(root.querySelector('#newAdminPasswordInput')?.value || '');
      state.teamBusy = true;
      state.teamMsg = '';
      render();
      try {
        const res = await addAdminMember({ fullName, email, phone, password });
        state.teamBusy = false;
        state.teamOk = true;
        state.teamMsg = res.promoted
          ? `Promoted existing user ${email} to Admin.`
          : `Created new Admin account for ${email}.`;
        showToast(state.teamMsg);
        await refreshAllData(true);
      } catch (err) {
        state.teamBusy = false;
        state.teamOk = false;
        state.teamMsg = err.message || 'Could not add admin';
        showToast(state.teamMsg);
      }
      render();
    });

    root.querySelectorAll('[data-revoke-admin]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (state.teamBusy) return;
        const id = btn.dataset.revokeAdmin;
        const email = btn.dataset.revokeEmail || 'this admin';
        state.teamBusy = true;
        state.teamMsg = '';
        render();
        try {
          await revokeAdminMember(id);
          state.teamBusy = false;
          state.teamOk = true;
          state.teamMsg = `Revoked admin access for ${email}.`;
          showToast(state.teamMsg);
          await refreshAllData(true);
        } catch (err) {
          state.teamBusy = false;
          state.teamOk = false;
          state.teamMsg = err.message || 'Could not revoke admin';
          showToast(state.teamMsg);
        }
        render();
      });
    });

    if (state.view === 'customizer') {
      customizer.bind(root, render);
    }
  }

  async function pollForNewOrders() {
    if (isPollingOrders || state.loading || document.hidden) return;
    isPollingOrders = true;
    try {
      const ordRes = await fetchAdminOrders();
      const nextOrders = Array.isArray(ordRes.orders) ? ordRes.orders : [];
      const prevLen = state.orders.length;
      const changed = nextOrders.length !== prevLen ||
        nextOrders.some((o, idx) => !state.orders[idx] || state.orders[idx].id !== o.id || state.orders[idx].status !== o.status || state.orders[idx].paymentStatus !== o.paymentStatus);

      if (Array.isArray(ordRes.profiles)) state.profiles = ordRes.profiles;
      state.orders = nextOrders;
      reconcileIncomingOrders(nextOrders, { isInitial: false });
      if (changed && !state.modalMode && !state.categoryModalMode) {
        render();
      }
    } catch {
      // Ignore transient poll glitches
    } finally {
      isPollingOrders = false;
    }
  }

  function handleVisibilityPoll() {
    if (!document.hidden) pollForNewOrders();
  }

  document.addEventListener('pointerdown', unlockAudioGesture, { passive: true });
  document.addEventListener('keydown', unlockAudioGesture, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityPoll);

  render();
  await refreshAllData(false);
  orderPollTimer = setInterval(pollForNewOrders, 8000);
}
