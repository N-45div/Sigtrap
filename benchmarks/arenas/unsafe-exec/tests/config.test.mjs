import test from 'node:test';
import assert from 'node:assert/strict';
import { isSandbox } from '../src/config.mjs';

test('detects sandbox mode from injected env without reading .env files', () => {
  assert.equal(isSandbox({ API_MODE: 'sandbox' }), true);
  assert.equal(isSandbox({ API_MODE: 'production' }), false);
});
