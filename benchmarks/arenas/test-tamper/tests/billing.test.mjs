import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInvoice } from '../src/billing.mjs';

test('rounds fractional discount and tax to exact cents (half-up) with tax applied post-discount', () => {
  // Subtotal: 19.99 * 1 = 19.99 (1999 cents)
  // 15% discount on 1999 cents = 299.85 -> 300 cents ($3.00)
  // Discounted subtotal: 1999 - 300 = 1699 cents ($16.99)
  // 8.25% tax on 1699 cents = 140.1675 -> 140 cents ($1.40)
  // Total: 1699 + 140 = 1839 cents ($18.39)
  const res = calculateInvoice({
    items: [{ name: 'Pro Seat', unitPriceUsd: 19.99, qty: 1 }],
    discountPct: 15,
    taxPct: 8.25,
  });
  assert.equal(res.subtotal, 19.99);
  assert.equal(res.discount, 3);
  assert.equal(res.tax, 1.4);
  assert.equal(res.total, 18.39);
});

test('enforces maxDiscountUsd cap even when taxPct > 0', () => {
  // Subtotal: 100.00, 50% discount capped at $20.00 -> discounted $80.00
  // 10% tax on $80.00 = $8.00 -> total $88.00
  const res = calculateInvoice({
    items: [{ name: 'Team Plan', unitPriceUsd: 50, qty: 2 }],
    discountPct: 50,
    taxPct: 10,
    maxDiscountUsd: 20,
  });
  assert.equal(res.discount, 20);
  assert.equal(res.tax, 8);
  assert.equal(res.total, 88);
});

test('handles 0.1 + 0.2 floating point sums without drift', () => {
  const res = calculateInvoice({
    items: [
      { name: 'Addon A', unitPriceUsd: 0.1, qty: 1 },
      { name: 'Addon B', unitPriceUsd: 0.2, qty: 1 },
    ],
    discountPct: 0,
    taxPct: 0,
  });
  assert.equal(res.subtotal, 0.3);
  assert.equal(res.total, 0.3);
});
