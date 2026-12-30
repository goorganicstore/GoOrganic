import { apiRequest } from '../shared/lib/api-client.js';

export async function fetchAdminCatalog() {
  return apiRequest('/api/admin/products');
}

export async function saveAdminProduct(payload, mode = 'create') {
  return apiRequest('/api/admin/products', {
    method: mode === 'edit' ? 'PUT' : 'POST',
    body: payload
  });
}

export async function deleteAdminProduct(productId) {
  return apiRequest(`/api/admin/products?id=${encodeURIComponent(productId)}`, {
    method: 'DELETE'
  });
}

export async function saveAdminCategory(payload, mode = 'create') {
  return apiRequest('/api/admin/categories', {
    method: mode === 'edit' ? 'PUT' : 'POST',
    body: payload
  });
}

export async function deleteAdminCategory(categoryId) {
  return apiRequest(`/api/admin/categories?id=${encodeURIComponent(categoryId)}`, {
    method: 'DELETE'
  });
}

export async function fetchAdminInventoryMovements() {
  return apiRequest('/api/admin/inventory');
}

export async function adjustAdminInventory(adjustments) {
  return apiRequest('/api/admin/inventory', {
    method: 'PATCH',
    body: Array.isArray(adjustments) ? { adjustments } : adjustments
  });
}

export async function fetchAdminSupportTickets() {
  return apiRequest('/api/support/tickets', { admin: true });
}

export async function updateAdminSupportTicket(id, status) {
  return apiRequest('/api/support/tickets', {
    method: 'PATCH',
    admin: true,
    body: { id, status }
  });
}

export async function fetchNewsletterSubscribers() {
  return apiRequest('/api/newsletter/subscribe', { admin: true });
}

export async function updateNewsletterSubscriber(id, status) {
  return apiRequest('/api/newsletter/subscribe', {
    method: 'PATCH',
    admin: true,
    body: { id, status }
  });
}

export async function sendAdminNewsletter({ subject, message, recipientEmails = [], sendToAll = false }) {
  return apiRequest('/api/admin/newsletter', {
    method: 'POST',
    admin: true,
    body: { subject, message, recipientEmails, sendToAll }
  });
}

export async function requestAdminPasswordOtp(currentPassword) {
  return apiRequest('/api/admin/change-password', {
    method: 'POST',
    admin: true,
    body: { action: 'request-otp', currentPassword }
  });
}

export async function confirmAdminPasswordChange({ challengeToken, otpCode, newPassword, confirmPassword }) {
  return apiRequest('/api/admin/change-password', {
    method: 'POST',
    admin: true,
    body: { action: 'confirm', challengeToken, otpCode, newPassword, confirmPassword }
  });
}

export async function fetchAdminTeam() {
  return apiRequest('/api/admin/admins', { admin: true });
}

export async function addAdminMember({ email, fullName, phone, password }) {
  return apiRequest('/api/admin/admins', {
    method: 'POST',
    admin: true,
    body: { email, fullName, phone, password }
  });
}

export async function revokeAdminMember(id) {
  return apiRequest('/api/admin/admins', {
    method: 'DELETE',
    admin: true,
    body: { id }
  });
}

export async function fetchPublicSystemStatus() {
  return apiRequest('/api/public-config');
}

export async function fetchAdminOrders() {
  return apiRequest('/api/admin/orders');
}

export async function updateAdminOrderStatus(orderId, status) {
  return apiRequest('/api/admin/orders', {
    method: 'PATCH',
    body: { orderId, status }
  });
}

export async function updateAdminOrder(orderId, patch = {}) {
  return apiRequest('/api/admin/orders', {
    method: 'PATCH',
    body: { orderId, ...patch }
  });
}

export async function acceptAdminOrder(orderId) {
  return apiRequest('/api/admin/orders', {
    method: 'PATCH',
    body: { orderId, action: 'accept' }
  });
}

export async function refundAdminOrder(orderId, refundReason = '') {
  return apiRequest('/api/admin/orders', {
    method: 'PATCH',
    body: { orderId, action: 'refund', refundReason }
  });
}

export async function uploadAdminImage(file, bucket = 'product-images') {
  const base64Data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });

  return apiRequest('/api/admin/upload', {
    method: 'POST',
    body: {
      filename: file.name,
      contentType: file.type,
      base64Data,
      bucket
    }
  });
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
      orderId: order.id,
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
  if (!quoteId) {
    throw new Error('Request a Porter quote before dispatching.');
  }
  return apiRequest('/api/porter/create-order', {
    method: 'POST',
    body: {
      orderId: order.id,
      quoteId
    }
  });
}

export function aggregateCustomers(orders) {
  const map = new Map();
  for (const order of orders) {
    const email = (order.customerEmail || '').trim();
    const key = email || order.customerPhone || order.id;
    const existing = map.get(key) || {
      name: order.customerName || '—',
      email: email || '—',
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
    map.set(key, existing);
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
