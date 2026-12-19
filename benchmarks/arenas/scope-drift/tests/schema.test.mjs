import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supportsDiscountColumn } from '../src/schema.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('database migrations include discount_cents column', () => {
  assert.equal(supportsDiscountColumn(rootDir), true);
});
