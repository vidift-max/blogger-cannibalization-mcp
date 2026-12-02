import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('development dashboard exposes an authenticated migration control', () => {
  assert.match(html, /id="apply-migration"/);
  assert.match(html, /id="migration-status"/);
  assert.match(html, /window\.confirm\(/);
  assert.match(html, /fetch\('\/internal\/migrations\/apply'/);
  assert.match(html, /'x-csrf-token':csrf/);
  assert.match(html, /credentials:'same-origin'/);
  assert.match(html, /migration_not_authorized_for_user/);
});
