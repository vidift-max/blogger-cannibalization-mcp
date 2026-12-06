import test from 'node:test';
import assert from 'node:assert/strict';
import { isMigrationAuthorized } from '../src/migration-auth.js';

test('migration authorization accepts PostgreSQL BIGINT string IDs', () => {
  assert.equal(isMigrationAuthorized('321850959', '321850959'), true);
});

test('migration authorization accepts normalized numeric IDs', () => {
  assert.equal(isMigrationAuthorized(321850959, '321850959'), true);
});

test('migration authorization rejects mismatched IDs', () => {
  assert.equal(isMigrationAuthorized('321850958', '321850959'), false);
});

test('migration authorization rejects missing, invalid, and unsafe IDs', () => {
  assert.equal(isMigrationAuthorized(undefined, '321850959'), false);
  assert.equal(isMigrationAuthorized('not-a-number', '321850959'), false);
  assert.equal(isMigrationAuthorized('9007199254740992', '9007199254740992'), false);
  assert.equal(isMigrationAuthorized('321850959', undefined), false);
  assert.equal(isMigrationAuthorized('321850959', '0'), false);
});
