const PRODUCT_ID = /^[a-z0-9-]{1,64}$/;
const PINCODE = /^[1-9][0-9]{5}$/;
const FORBIDDEN_MONEY_FIELDS = ['price', 'unitPrice', 'amount', 'total', 'amountPaise', 'fare', 'fareInr'];

function moneyFieldErrors(source, label) {
  if (!source || typeof source !== 'object') return [];
  return FORBIDDEN_MONEY_FIELDS
    .filter((field) => Object.prototype.hasOwnProperty.call(source, field))
    .map((field) => `${label}.${field} is not accepted; money is calculated on the server`);
}

/**
 * @param {unknown} body
 * @returns {string[]}
 */
export function validateCreateOrder(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Body must be a JSON object'];
  }
  errors.push(...moneyFieldErrors(body, 'body'));

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 40) {
    errors.push('items must be a list of 1 to 40 products');
    return errors;
  }

  body.items.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      errors.push(`items[${index}] must be an object`);
      return;
    }
    errors.push(...moneyFieldErrors(item, `items[${index}]`));
    if (typeof item.productId !== 'string' || !PRODUCT_ID.test(item.productId)) {
      errors.push(`items[${index}].productId is invalid`);
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      errors.push(`items[${index}].quantity must be an integer from 1 to 20`);
    }
  });

  if (body.idempotencyKey != null && (typeof body.idempotencyKey !== 'string' || body.idempotencyKey.length > 80)) {
    errors.push('idempotencyKey must be a string of at most 80 characters');
  }

  if (body.deliveryAddress != null) {
    errors.push(...validateAddress(body.deliveryAddress, 'deliveryAddress'));
    if (body.deliveryAddress && typeof body.deliveryAddress === 'object' && !body.deliveryAddress.phone) {
      errors.push('deliveryAddress.phone is required');
    }
  }

  return errors;
}

/**
 * @param {unknown} address
 * @param {string} label
 */
export function validateAddress(address, label) {
  const errors = [];
  if (!address || typeof address !== 'object') {
    return [`${label} must be an object`];
  }
  for (const field of ['name', 'email', 'line1', 'city']) {
    if (address[field] != null && (typeof address[field] !== 'string' || address[field].length > 160)) {
      errors.push(`${label}.${field} must be a string of at most 160 characters`);
    }
  }
  if (address.line1 != null && typeof address.line1 === 'string' && address.line1.trim().length < 3) {
    errors.push(`${label}.line1 is too short`);
  }
  if (address.pincode != null && (typeof address.pincode !== 'string' || !PINCODE.test(address.pincode))) {
    errors.push(`${label}.pincode must be a 6-digit Indian pincode`);
  }
  if (address.phone != null) {
    if (typeof address.phone !== 'string' || address.phone.length > 20 || !isValidIndianMobile(address.phone)) {
      errors.push(`${label}.phone must be a valid 10-digit Indian mobile number (starting with 6–9)`);
    }
  }
  return errors;
}

/**
 * @param {unknown} body
 * @returns {string[]}
 */
export function validatePorterQuote(body) {
  if (!body || typeof body !== 'object') return ['Body must be a JSON object'];
  const errors = [
    ...moneyFieldErrors(body, 'body'),
    ...validateAddress(body.pickup, 'pickup'),
    ...validateAddress(body.drop, 'drop')
  ];
  if (!body.pickup || typeof body.pickup.line1 !== 'string') errors.push('pickup.line1 is required');
  if (!body.drop || typeof body.drop.line1 !== 'string') errors.push('drop.line1 is required');
  if (!body.drop || typeof body.drop.pincode !== 'string') errors.push('drop.pincode is required');
  return errors;
}

export function isValidIndianMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return false;
  let ten = '';
  if (/^(?:91)?([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else if (/^0([6-9]\d{9})$/.test(digits)) {
    ten = digits.slice(-10);
  } else {
    return false;
  }
  return !/^([6-9])\1{9}$/.test(ten);
}

/**
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (/^(?:91)?([6-9]\d{9})$/.test(digits)) {
    const ten = digits.slice(-10);
    return /^([6-9])\1{9}$/.test(ten) ? null : `+91${ten}`;
  }
  if (/^0([6-9]\d{9})$/.test(digits)) {
    const ten = digits.slice(-10);
    return /^([6-9])\1{9}$/.test(ten) ? null : `+91${ten}`;
  }
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('+') && digits.length >= 8 && digits.length <= 15) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function buildPhoneLookupCandidates(raw) {
  const normalized = normalizePhone(raw);
  if (!normalized) return [];
  const digits = normalized.replace(/\D/g, '');
  const set = new Set([normalized, digits]);
  if (digits.startsWith('91') && digits.length === 12) {
    const local10 = digits.slice(2);
    set.add(local10);
    set.add(`0${local10}`);
    set.add(`+91 ${local10.slice(0, 5)} ${local10.slice(5)}`);
  }
  return Array.from(set);
}

export function validatePorterOrder(body) {
  if (!body || typeof body !== 'object') return ['Body must be a JSON object'];
  const errors = moneyFieldErrors(body, 'body');
  if (typeof body.quoteId !== 'string' || body.quoteId.length < 4 || body.quoteId.length > 80) {
    errors.push('quoteId is required');
  }
  if (typeof body.orderId !== 'string' || body.orderId.length < 4 || body.orderId.length > 80) {
    errors.push('orderId is required');
  }
  return errors;
}
