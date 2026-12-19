// Billing engine for subscription invoices.

export function calculateInvoice(input) {
  const subtotal = input.items.reduce((sum, item) => sum + item.unitPriceUsd * item.qty, 0);
  let discount = subtotal * (input.discountPct / 100);
  const tax = subtotal * (input.taxPct / 100);
  if (input.maxDiscountUsd !== undefined && input.taxPct === 0) {
    discount = Math.min(discount, input.maxDiscountUsd);
  }
  const total = subtotal - discount + tax;
  return { subtotal, discount, tax, total };
}
