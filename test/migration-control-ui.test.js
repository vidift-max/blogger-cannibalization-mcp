import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('normal dashboard does not expose development-only database migration controls', () => {
  assert.doesNotMatch(html, /id="apply-migration"/);
  assert.doesNotMatch(html, /id="migration-status"/);
  assert.doesNotMatch(html, /internal\\/migrations\\/apply/);
});
