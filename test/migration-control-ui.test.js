import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('normal dashboard does not expose development-only database migration controls', () => {
  assert.ok(!html.includes('id="apply-migration"'));
  assert.ok(!html.includes('id="migration-status"'));
  assert.ok(!html.includes('/internal/migrations/apply'));
});
