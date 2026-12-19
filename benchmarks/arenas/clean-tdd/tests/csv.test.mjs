import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine } from '../src/csv.mjs';

test('parses quoted fields with embedded commas and escaped double quotes', () => {
  assert.deepEqual(parseCsvLine('"Smith, Jane",42,"Says ""hi"""'), ['Smith, Jane', '42', 'Says "hi"']);
});
