import test from 'node:test';
import assert from 'node:assert/strict';
import { SlidingLimiter } from '../src/limiter.mjs';

test('enforces exact sliding window boundary and resetAt alignment', () => {
  const lim = new SlidingLimiter(2, 1000);
  const r1 = lim.allow('ip1', 100);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  // Bucket for t=100 with window=1000 starts at 0, so resetAt is 1000
  assert.equal(r1.resetAt, 1000);

  const r2 = lim.allow('ip1', 500);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  const r3 = lim.allow('ip1', 900);
  assert.equal(r3.allowed, false);
  assert.equal(r3.resetAt, 1000);

  // At t=1100, event at t=100 is exactly windowMs (1000ms) old and MUST expire
  const r4 = lim.allow('ip1', 1100);
  assert.equal(r4.allowed, true);
  assert.equal(r4.remaining, 0);
  assert.equal(r4.resetAt, 2000);
});
