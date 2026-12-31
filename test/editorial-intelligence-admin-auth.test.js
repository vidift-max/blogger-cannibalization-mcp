import test from 'node:test';
import assert from 'node:assert/strict';
import { isEditorialIntelligenceAdmin } from '../src/editorial-intelligence-admin-auth.js';

test('admin allowlist accepts an exact configured PostgreSQL user ID', () => {
  assert.equal(isEditorialIntelligenceAdmin('321850959','321850959,42'),true);
  assert.equal(isEditorialIntelligenceAdmin(42,'321850959,42'),true);
});

test('admin allowlist fails closed when configuration is absent or malformed', () => {
  for (const config of [undefined,'','abc','0','-1','9007199254740992']) {
    assert.equal(isEditorialIntelligenceAdmin('321850959',config),false);
  }
  assert.equal(isEditorialIntelligenceAdmin('bad','321850959'),false);
  assert.equal(isEditorialIntelligenceAdmin('321850959','321850958'),false);
});

test('admin allowlist rejects IDs outside PostgreSQL BIGINT range', () => {
  assert.equal(isEditorialIntelligenceAdmin('9223372036854775808','9223372036854775808'),false);
});
