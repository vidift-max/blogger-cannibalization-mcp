import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePositiveBigIntId } from '../src/route-ids.js';

test('accepts positive PostgreSQL bigint IDs and canonicalizes them', () => {
  assert.equal(parsePositiveBigIntId('1'), '1');
  assert.equal(parsePositiveBigIntId('9223372036854775807'), '9223372036854775807');
  assert.equal(parsePositiveBigIntId(42), '42');
});

test('rejects empty, malformed, non-positive, unsafe and out-of-range IDs', () => {
  for (const value of ['', '0', '-1', '+1', '01', '1.0', '1e3', 'abc',
    '9223372036854775808', Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, null, {}, []]) {
    assert.equal(parsePositiveBigIntId(value), null, String(value));
  }
});

test('does not trim or coerce strings containing whitespace', () => {
  assert.equal(parsePositiveBigIntId(' 42'), null);
  assert.equal(parsePositiveBigIntId('42 '), null);
});
