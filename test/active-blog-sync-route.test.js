import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');

test('legacy sync-all endpoint requires and synchronizes only the active Blogger', () => {
  const start = routes.indexOf("router.post(\n  '/blogs/sync-all'");
  assert.notEqual(start, -1, 'legacy sync-all endpoint must remain available');
  const end = routes.indexOf("\n);", start);
  assert.notEqual(end, -1, 'sync-all route must have a closing delimiter');
  const route = routes.slice(start, end);

  assert.match(route, /SELECT id FROM blogs WHERE user_id=\$1 AND is_active=TRUE LIMIT 1/);
  assert.match(route, /active_blog_not_selected/);
  assert.match(route, /refreshBloggerCatalog\(req\.user\.id,\s*activeBlogId\)/);
  assert.match(route, /runEnabledFeedChecks\(req\.user\.id,\s*activeBlogId\)/);
  assert.doesNotMatch(route, /refreshBloggerCatalog\(req\.user\.id\s*\)/);
  assert.doesNotMatch(route, /runEnabledFeedChecks\(req\.user\.id\s*\)/);
});

test('sync status history contains only runs from the active Blogger', () => {
  const start = routes.indexOf("router.get('/sync/status'");
  const end = routes.indexOf("\n});", start);
  assert.notEqual(start, -1);
  const route = routes.slice(start, end);
  assert.match(route, /INNER JOIN blogs b ON b\.id=r\.blog_id AND b\.user_id=r\.user_id AND b\.is_active=TRUE/);
  assert.doesNotMatch(route, /LEFT JOIN blogs b ON b\.id=r\.blog_id/);
});
