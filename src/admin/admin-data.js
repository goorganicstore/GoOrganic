import { apiRequest } from '../shared/lib/api-client.js';

const PRODUCTS_KEY = 'goorganic-admin-products';
const INVENTORY_KEY = 'goorganic-admin-inventory';
const ORDERS_KEY = 'goorganic-orders';

export const ADMIN_CATEGORIES = [
  { id: 'sugar-sweeteners', name: 'Sugar & Sweeteners' },
  { id: 'whole-grains', name: 'Whole Grains' },
  { id: 'spices-masala', name: 'Spices & Masala' },
  { id: 'cooking-oils', name: 'Cooking Oils' },
  { id: 'pulses-dals', name: 'Pulses & Dals' },
  { id: 'skincare', name: 'Skin Care' },
  { id: 'papads-vathal', name: 'Papads & Vathal' },
  { id: 'clay-vessels', name: 'Clay Vessels' },
  { id: 'seeds', name: 'Seeds' },
  { id: 'salt', name: 'Salt' },
  { id: 'beverages', name: 'Beverages' },
  { id: 'superfoods', name: 'Superfoods' }
];

/** Mirrors server/catalog.js SERVER_PRICES_INR for drift detection. */
export const SERVER_PRICE_BOOK = {
  'wildflower-honey-500g': 385,
  'karupatti-palm-jaggery-500g': 220,
  'traditional-millet-mix-500g': 180,
  'bamboo-rice-500g': 340,
  'heritage-spice-blend-100g': 145,
  'turmeric-powder-100g': 120,
  'cold-pressed-sesame-oil-500ml': 320,
  'coconut-oil-cold-pressed-500ml': 290,
  'peanut-oil-wood-pressed-500ml': 275,
  'native-green-gram-500g': 125,
  'urad-dal-black-500g': 155,
  'herbal-bath-soap-100g': 95,
  'neem-handmade-soap-100g': 85,
  'traditional-rice-papad-200g': 110,
  'sundakkai-vathal-100g': 130,
  'handcrafted-clay-cup': 240,
  'terracotta-water-pot': 580,
  'black-sesame-seeds-250g': 160,
  'rock-salt-1kg': 85,
  'nannari-sherbet-500ml': 195,
  'moringa-leaf-powder-100g': 185,
  'rose-water-mist-100ml': 140,
  'palm-sugar-powder-500g': 165
};

const DEFAULT_PRODUCTS = [
  { id: 'wildflower-honey-500g', name: 'Wildflower Honey', categoryId: 'sugar-sweeteners', categoryName: 'Sugar & Sweeteners', price: 385, unit: '500 g', tag: 'STORE FAVOURITE', inStock: true, isFeatured: true, isBestseller: true, img: 'https://images.unsplash.com/photo-1587049352851-8d4e89133924?auto=format&fit=crop&w=700&q=85', desc: 'Raw wildflower honey harvested by traditional beekeepers.' },
  { id: 'karupatti-palm-jaggery-500g', name: 'Karupatti Palm Jaggery', categoryId: 'sugar-sweeteners', categoryName: 'Sugar & Sweeteners', price: 220, unit: '500 g', tag: 'TRADITIONAL', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1604495772376-9657f0035eb5?auto=format&fit=crop&w=700&q=85', desc: 'Unrefined Palmyra palm jaggery hand-made in Tamil Nadu.' },
  { id: 'traditional-millet-mix-500g', name: 'Traditional Millet Mix', categoryId: 'whole-grains', categoryName: 'Whole Grains', price: 180, unit: '500 g', tag: 'TRADITIONAL', inStock: true, isFeatured: true, isBestseller: false, img: 'https://images.unsplash.com/photo-1574323347407-f5e1ad6d020b?auto=format&fit=crop&w=700&q=85', desc: 'Stone-ground heritage millet blend for daily nutrition.' },
  { id: 'bamboo-rice-500g', name: 'Bamboo Rice', categoryId: 'whole-grains', categoryName: 'Whole Grains', price: 340, unit: '500 g', tag: 'FOREST HARVEST', inStock: true, isFeatured: true, isBestseller: true, img: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85', desc: 'Rare wild bamboo seeds with earthy, nutty aroma.' },
  { id: 'heritage-spice-blend-100g', name: 'Heritage Spice Blend', categoryId: 'spices-masala', categoryName: 'Spices & Masala', price: 145, unit: '100 g', tag: 'SMALL BATCH', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=700&q=85', desc: 'Slow-roasted whole spices ground in small batches.' },
  { id: 'turmeric-powder-100g', name: 'Erode Turmeric Powder', categoryId: 'spices-masala', categoryName: 'Spices & Masala', price: 120, unit: '100 g', tag: 'HIGH CURCUMIN', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1615485500704-8e990f9900f7?auto=format&fit=crop&w=700&q=85', desc: 'Sun-dried Erode turmeric root with rich natural colour.' },
  { id: 'cold-pressed-sesame-oil-500ml', name: 'Cold-Pressed Sesame Oil', categoryId: 'cooking-oils', categoryName: 'Cooking Oils', price: 320, unit: '500 ml', tag: 'WOOD PRESSED', inStock: true, isFeatured: true, isBestseller: true, img: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=700&q=85', desc: 'Chekku-pressed gingelly oil from heirloom black sesame.' },
  { id: 'coconut-oil-cold-pressed-500ml', name: 'Cold-Pressed Coconut Oil', categoryId: 'cooking-oils', categoryName: 'Cooking Oils', price: 290, unit: '500 ml', tag: 'PURE VIRGIN', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1526947425960-945c6e72858f?auto=format&fit=crop&w=700&q=85', desc: 'Unrefined wood-pressed coconut oil for cooking and care.' },
  { id: 'peanut-oil-wood-pressed-500ml', name: 'Wood-Pressed Peanut Oil', categoryId: 'cooking-oils', categoryName: 'Cooking Oils', price: 275, unit: '500 ml', tag: 'UNREFINED', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=700&q=85', desc: 'Naturally aromatic groundnut oil cold-pressed in wooden mills.' },
  { id: 'native-green-gram-500g', name: 'Native Green Gram', categoryId: 'pulses-dals', categoryName: 'Pulses & Dals', price: 125, unit: '500 g', tag: 'UNPOLISHED', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1515543904379-3d757afe72e4?auto=format&fit=crop&w=700&q=85', desc: 'Unpolished whole moong dal rich in plant protein.' },
  { id: 'urad-dal-black-500g', name: 'Black Urad Dal', categoryId: 'pulses-dals', categoryName: 'Pulses & Dals', price: 155, unit: '500 g', tag: 'TRADITIONAL', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85', desc: 'Whole black urad dal ideal for traditional batters.' },
  { id: 'herbal-bath-soap-100g', name: 'Herbal Bath Soap', categoryId: 'skincare', categoryName: 'Skin Care', price: 95, unit: '100 g', tag: 'HANDMADE', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=700&q=85', desc: 'Cold-process botanical soap with vetiver and tulsi.' },
  { id: 'neem-handmade-soap-100g', name: 'Neem Handmade Soap', categoryId: 'skincare', categoryName: 'Skin Care', price: 85, unit: '100 g', tag: 'BOTANICAL', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1600857544200-b2f666a9a2ec?auto=format&fit=crop&w=700&q=85', desc: 'Gentle neem and coconut oil cleansing bar.' },
  { id: 'traditional-rice-papad-200g', name: 'Traditional Rice Papad', categoryId: 'papads-vathal', categoryName: 'Papads & Vathal', price: 110, unit: '200 g', tag: 'SUN DRIED', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?auto=format&fit=crop&w=700&q=85', desc: 'Crisp sun-dried rice appalam made without soda.' },
  { id: 'sundakkai-vathal-100g', name: 'Sundakkai Vathal', categoryId: 'papads-vathal', categoryName: 'Papads & Vathal', price: 130, unit: '100 g', tag: 'HOME STYLE', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=700&q=85', desc: 'Sun-cured turkey berry vathal for traditional curries.' },
  { id: 'handcrafted-clay-cup', name: 'Handcrafted Clay Cup', categoryId: 'clay-vessels', categoryName: 'Clay Vessels', price: 240, unit: '1 pc', tag: 'ARTISAN', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1565193566173-7a0ee3dbe261?auto=format&fit=crop&w=700&q=85', desc: 'Wheel-thrown terracotta kulhad for tea and filter coffee.' },
  { id: 'terracotta-water-pot', name: 'Terracotta Water Pot', categoryId: 'clay-vessels', categoryName: 'Clay Vessels', price: 580, unit: '5 L', tag: 'ARTISAN', inStock: true, isFeatured: true, isBestseller: false, img: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=700&q=85', desc: 'Naturally cooling porous clay pot crafted by local potters.' },
  { id: 'black-sesame-seeds-250g', name: 'Black Sesame Seeds', categoryId: 'seeds', categoryName: 'Seeds', price: 160, unit: '250 g', tag: 'RAW', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1501436513145-30f24e19fcc4?auto=format&fit=crop&w=700&q=85', desc: 'Unroasted whole black til seeds rich in calcium.' },
  { id: 'rock-salt-1kg', name: 'Himalayan Rock Salt', categoryId: 'salt', categoryName: 'Salt', price: 85, unit: '1 kg', tag: 'UNREFINED', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1518110925495-5fe2fda0442d?auto=format&fit=crop&w=700&q=85', desc: 'Mineral-rich pink crystal salt free from anti-caking agents.' },
  { id: 'nannari-sherbet-500ml', name: 'Nannari Root Sherbet', categoryId: 'beverages', categoryName: 'Beverages', price: 195, unit: '500 ml', tag: 'COOLING', inStock: true, isFeatured: false, isBestseller: true, img: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=700&q=85', desc: 'Traditional sarsaparilla root concentrate sweetened with jaggery.' },
  { id: 'moringa-leaf-powder-100g', name: 'Moringa Leaf Powder', categoryId: 'superfoods', categoryName: 'Superfoods', price: 185, unit: '100 g', tag: 'SHADE DRIED', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=700&q=85', desc: 'Shade-dried drumstick leaf powder packed with micronutrients.' },
  { id: 'rose-water-mist-100ml', name: 'Pure Rose Water Mist', categoryId: 'skincare', categoryName: 'Skin Care', price: 140, unit: '100 ml', tag: 'STEAM DISTILLED', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1596462502278-27bfdc403348?auto=format&fit=crop&w=700&q=85', desc: 'Steam-distilled damask rose hydrosol with no synthetic fragrance.' },
  { id: 'palm-sugar-powder-500g', name: 'Palm Sugar Powder', categoryId: 'sugar-sweeteners', categoryName: 'Sugar & Sweeteners', price: 165, unit: '500 g', tag: 'LOW GI', inStock: true, isFeatured: false, isBestseller: false, img: 'https://images.unsplash.com/photo-1558642452-9d2a7deb7f62?auto=format&fit=crop&w=700&q=85', desc: 'Granulated natural palm sugar for everyday beverages and baking.' }
];

const DEFAULT_INVENTORY = {
  'wildflower-honey-500g': 42,
  'karupatti-palm-jaggery-500g': 28,
  'traditional-millet-mix-500g': 34,
  'bamboo-rice-500g': 8,
  'heritage-spice-blend-100g': 19,
  'turmeric-powder-100g': 54,
  'cold-pressed-sesame-oil-500ml': 23,
  'coconut-oil-cold-pressed-500ml': 31,
  'peanut-oil-wood-pressed-500ml': 15,
  'native-green-gram-500g': 40,
  'urad-dal-black-500g': 26,
  'herbal-bath-soap-100g': 64,
  'neem-handmade-soap-100g': 48,
  'traditional-rice-papad-200g': 30,
  'sundakkai-vathal-100g': 9,
  'handcrafted-clay-cup': 14,
  'terracotta-water-pot': 6,
  'black-sesame-seeds-250g': 22,
  'rock-salt-1kg': 75,
  'nannari-sherbet-500ml': 18,
  'moringa-leaf-powder-100g': 27,
  'rose-water-mist-100ml': 12,
  'palm-sugar-powder-500g': 33
};

const DEFAULT_ORDERS = [
  {
    id: 'GO-20241105',
    date: '2024-11-05',
    customerName: 'Ananya Krishnan',
    customerEmail: 'ananya.k@example.in',
    customerPhone: '+91 98401 11223',
    status: 'Delivered',
    paymentStatus: 'Paid',
    paymentMethod: 'UPI',
    items: [
      { productId: 'wildflower-honey-500g', qty: 2, price: 385 },
      { productId: 'cold-pressed-sesame-oil-500ml', qty: 1, price: 320 },
      { productId: 'rock-salt-1kg', qty: 1, price: 85 }
    ],
    total: 1175,
    deliveryAddress: '14, Anna Nagar 3rd Street, Chennai, Tamil Nadu 600040',
    porter: { status: 'delivered', trackingId: 'PTR-CHN-8821', fareInr: 65 }
  },
  {
    id: 'GO-20241118',
    date: '2024-11-18',
    customerName: 'Karthik Sundaram',
    customerEmail: 'karthik.s@example.in',
    customerPhone: '+91 98402 44556',
    status: 'Processing',
    paymentStatus: 'Paid',
    paymentMethod: 'Net Banking',
    items: [
      { productId: 'bamboo-rice-500g', qty: 1, price: 340 },
      { productId: 'turmeric-powder-100g', qty: 2, price: 120 },
      { productId: 'nannari-sherbet-500ml', qty: 1, price: 195 }
    ],
    total: 775,
    deliveryAddress: '14, Anna Nagar 3rd Street, Chennai, Tamil Nadu 600040',
    porter: { status: 'awaiting_quote' }
  },
  {
    id: 'GO-20241121',
    date: '2024-11-21',
    customerName: 'Meera Rajagopal',
    customerEmail: 'meera.r@example.in',
    customerPhone: '+91 98409 77881',
    status: 'Out for Delivery',
    paymentStatus: 'Paid',
    paymentMethod: 'Credit Card',
    items: [
      { productId: 'herbal-bath-soap-100g', qty: 3, price: 95 },
      { productId: 'rose-water-mist-100ml', qty: 1, price: 140 },
      { productId: 'moringa-leaf-powder-100g', qty: 1, price: 185 }
    ],
    total: 610,
    deliveryAddress: '7B, Velachery Main Road, Chennai, Tamil Nadu 600042',
    porter: { status: 'in_transit', quoteId: 'QT-4410', trackingId: 'PTR-CHN-9044', fareInr: 72, eta: '25 mins' }
  },
  {
    id: 'GO-20241027',
    date: '2024-10-27',
    customerName: 'Vikram Narayanan',
    customerEmail: 'vikram.n@example.in',
    customerPhone: '+91 98412 33449',
    status: 'Cancelled',
    paymentStatus: 'Refunded',
    paymentMethod: 'UPI',
    items: [
      { productId: 'terracotta-water-pot', qty: 1, price: 580 },
      { productId: 'handcrafted-clay-cup', qty: 2, price: 240 }
    ],
    total: 1060,
    deliveryAddress: '14, Anna Nagar 3rd Street, Chennai, Tamil Nadu 600040',
    porter: { status: 'cancelled' }
  },
  {
    id: 'GO-20241123',
    date: '2024-11-23',
    customerName: 'Divya Balasubramanian',
    customerEmail: 'divya.b@example.in',
    customerPhone: '+91 98407 99002',
    status: 'Pending',
    paymentStatus: 'Awaiting Payment',
    paymentMethod: 'COD',
    items: [
      { productId: 'karupatti-palm-jaggery-500g', qty: 2, price: 220 },
      { productId: 'traditional-millet-mix-500g', qty: 1, price: 180 },
      { productId: 'sundakkai-vathal-100g', qty: 1, price: 130 }
    ],
    total: 750,
    deliveryAddress: '14, Anna Nagar 3rd Street, Chennai, Tamil Nadu 600040',
    porter: { status: 'awaiting_quote' }
  }
];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return structuredClone(fallback);
    const parsed = JSON.parse(raw);
    return parsed ?? structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function loadProducts() {
  const stored = readJson(PRODUCTS_KEY, null);
  if (Array.isArray(stored) && stored.length) return stored;
  writeJson(PRODUCTS_KEY, DEFAULT_PRODUCTS);
  return structuredClone(DEFAULT_PRODUCTS);
}

export function saveProducts(products) {
  writeJson(PRODUCTS_KEY, products);
}

export function loadInventory() {
  const stored = readJson(INVENTORY_KEY, null);
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) return stored;
  writeJson(INVENTORY_KEY, DEFAULT_INVENTORY);
  return structuredClone(DEFAULT_INVENTORY);
}

export function saveInventory(inventory) {
  writeJson(INVENTORY_KEY, inventory);
}

export function loadOrders() {
  const stored = readJson(ORDERS_KEY, null);
  if (Array.isArray(stored) && stored.length) return stored;
  writeJson(ORDERS_KEY, DEFAULT_ORDERS);
  return structuredClone(DEFAULT_ORDERS);
}

export function saveOrders(orders) {
  writeJson(ORDERS_KEY, orders);
}

export function resetAdminDemoData() {
  writeJson(PRODUCTS_KEY, DEFAULT_PRODUCTS);
  writeJson(INVENTORY_KEY, DEFAULT_INVENTORY);
  writeJson(ORDERS_KEY, DEFAULT_ORDERS);
}

export function extractPincode(addressText) {
  const match = String(addressText || '').match(/\b(\d{6})\b/);
  return match ? match[1] : '600040';
}

export async function requestOrderPorterQuote(order) {
  const dropAddress = typeof order.deliveryAddress === 'string'
    ? order.deliveryAddress
    : (order.deliveryAddress && order.deliveryAddress.line1) || 'Chennai';

  return apiRequest('/api/porter/get-quote', {
    method: 'POST',
    body: {
      pickup: {
        line1: 'GoOrganic Hub, Anna Nagar West Extn',
        city: 'Chennai',
        pincode: '600101'
      },
      drop: {
        line1: dropAddress.slice(0, 160),
        city: 'Chennai',
        pincode: extractPincode(dropAddress)
      }
    }
  });
}

export async function dispatchOrderViaPorter(order, quoteId) {
  return apiRequest('/api/porter/create-order', {
    method: 'POST',
    body: {
      orderId: order.id,
      quoteId: quoteId || `QT-${order.id}`
    }
  });
}

export function aggregateCustomers(orders) {
  const map = new Map();
  for (const order of orders) {
    const email = order.customerEmail || `guest-${order.id}@goorganic.in`;
    const existing = map.get(email) || {
      name: order.customerName || 'Storefront Customer',
      email,
      phone: order.customerPhone || '—',
      orderCount: 0,
      totalSpent: 0,
      lastOrderDate: order.date || '',
      address: typeof order.deliveryAddress === 'string' ? order.deliveryAddress : ''
    };
    existing.orderCount += 1;
    if (order.status !== 'Cancelled') {
      existing.totalSpent += Number(order.total || 0);
    }
    if ((order.date || '') > existing.lastOrderDate) {
      existing.lastOrderDate = order.date || '';
    }
    map.set(email, existing);
  }
  return Array.from(map.values()).sort((a, b) => b.totalSpent - a.totalSpent);
}

export function downloadJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
