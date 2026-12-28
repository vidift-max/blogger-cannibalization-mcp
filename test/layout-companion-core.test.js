import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedLayoutUrl, safeSnapshotName } from '../extensions/layout-companion/core.js';

test('Layout probe accepts only the official HTTPS Blogger Layout path', () => {
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout/123'), true);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout'), true);
  assert.equal(isAllowedLayoutUrl('http://www.blogger.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://blogger.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/posts/123'), false);
  assert.equal(isAllowedLayoutUrl('https://example.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('not a URL'), false);
});

test('diagnostic file names are safe and bounded', () => {
  assert.equal(safeSnapshotName('Meu Blog — Finanças'), 'Meu-Blog-Financas');
  assert.equal(safeSnapshotName('../../conta?token=abc'), 'conta-token-abc');
  assert.equal(safeSnapshotName(''), 'blogger-layout');
  assert.ok(safeSnapshotName('a'.repeat(100)).length <= 48);
});
