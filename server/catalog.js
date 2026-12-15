/**
 * Pure server pricing & delivery-fee rules.
 * Production product prices live in Supabase PostgreSQL (`public.products.price_inr`)
 * and are enforced atomically by `public.create_order_atomic`.
 */
export const SERVER_PRICES_INR = {};

/** Storefront rule, enforced here: free delivery from ₹500, otherwise ₹50. */
export function deliveryFeeInr(subtotal) {
  if (subtotal <= 0) return 0;
  return subtotal >= 500 ? 0 : 50;
}

/**
 * @param {{ productId: string, quantity: number }[]} items
 * @param {Record<string, number>} [priceBook]
 */
export function priceOrder(items, priceBook = SERVER_PRICES_INR) {
  const unknownIds = [];
  const lineItems = [];
  let subtotal = 0;

  for (const item of items) {
    const unitPrice = priceBook[item.productId];
    if (unitPrice == null) {
      unknownIds.push(item.productId);
      continue;
    }
    const lineTotal = unitPrice * item.quantity;
    subtotal += lineTotal;
    lineItems.push({
      productId: item.productId,
      quantity: item.quantity,
      unitPrice,
      lineTotal
    });
  }

  if (unknownIds.length) {
    return { ok: false, error: 'Unknown product', unknownIds };
  }

  const deliveryFee = deliveryFeeInr(subtotal);
  const total = subtotal + deliveryFee;
  return {
    ok: true,
    currency: 'INR',
    subtotal,
    deliveryFee,
    total,
    amountPaise: Math.round(total * 100),
    lineItems
  };
}
