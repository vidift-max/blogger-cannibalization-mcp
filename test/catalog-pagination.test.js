import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogPaginationClause } from '../src/catalog-pagination.js';

test('catalog pagination follows user and blog filters', () => {
  assert.equal(catalogPaginationClause(2), 'LIMIT $3 OFFSET $4');
});

test('catalog pagination follows optional search filter', () => {
  assert.equal(catalogPaginationClause(3), 'LIMIT $4 OFFSET $5');
});

test('catalog pagination rejects invalid filter parameter counts', () => {
  assert.throws(() => catalogPaginationClause(1), TypeError);
  assert.throws(() => catalogPaginationClause(2.5), TypeError);
});
