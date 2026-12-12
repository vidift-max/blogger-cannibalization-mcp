import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/settings.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../public/settings.js', import.meta.url), 'utf8');

test('settings exposes an authenticated verified database backup flow', () => {
  assert.match(html, /id="databaseBackups"/);
  assert.match(html, /href="\/internal\/data-export\/download"/);
  assert.match(html, /validado/i);
});

test('migration readiness includes migration 031 auto-apply queue', () => {
  assert.match(js, /data\.editorialAutoApplyQueueReady\)/);
  assert.match(js, /031_editorial_auto_apply_queue\.sql/);
});
