import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLegacyImportTarget } from '../src/legacy-importer.js';

test('requires explicit isolated-target opt-in and exact database confirmation', () => {
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: false, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: 'localhost'
  }), /restore_explicit_isolated_target_confirmation_required/);
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'another_database', host: 'localhost'
  }), /restore_explicit_isolated_target_confirmation_required/);
});

test('blocks Neon and Render managed hosts even with explicit confirmation', () => {
  for (const host of ['ep-example.neon.tech', 'dpg-example.render.com']) {
    assert.throws(() => assertLegacyImportTarget({
      allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
      actualDatabaseName: 'restore_test', host
    }), /restore_managed_production_host_blocked/);
  }
});

test('accepts an explicitly confirmed isolated local PostgreSQL database', () => {
  assert.doesNotThrow(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: '127.0.0.1'
  }));
});

test('fails closed when the database host cannot be verified', () => {
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: ''
  }), /restore_target_host_unverified/);
});
