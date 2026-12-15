import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('backup coverage endpoint is read-only, authenticated, scoped and bounded', async () => {
  const route = await read('../src/blogger-backup-coverage-routes.js');
  const index = await read('../src/index.js');
  assert.ok(route.includes("router.get('/integrations/blogger/backup-coverage', currentUser"));
  assert.ok(route.includes("SELECT scopes FROM oauth_tokens WHERE user_id=$1"));
  assert.ok(route.includes('hasBloggerReadScope(scopes)'));
  assert.ok(route.includes('listBlogs(auth)'));
  assert.ok(route.includes('blogs.length > 12'));
  assert.ok(route.includes('maxPages: 100'));
  assert.ok(route.includes('5 * 60 * 1000'));
  assert.ok(route.includes('lastAttempt.size >= 5000'));
  assert.ok(route.includes('lastAttempt.delete(key)'));
  assert.ok(route.includes('backup_coverage_capacity_reached'));
  assert.ok(route.includes('res.status(503)'));
  assert.ok(route.includes('previous !== undefined'));
  assert.ok(route.includes('res.status(complete ? 200 : 206)'));
  const inventory = await read('../src/blogger-inventory.js');
  assert.ok(inventory.includes('fetchBodies: false'));
  assert.ok(!route.includes('accessToken'));
  assert.ok(!route.includes('refreshToken'));
  assert.ok(route.includes('persisted: false'));
  assert.ok(route.includes("status: 'incomplete'"));
  assert.ok(!route.includes('INSERT INTO'));
  assert.ok(!route.includes('UPDATE '));
  assert.ok(!route.includes('DELETE '));
  assert.ok(index.includes('createBloggerBackupCoverageRouter'));
  assert.ok(index.includes('app.use(\'/api\', createBloggerBackupCoverageRouter'));
});
