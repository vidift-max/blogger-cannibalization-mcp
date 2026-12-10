import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/zip-import.js', import.meta.url), 'utf8');

test('ZIP correction import requires and locks the active Blogger inside its transaction', () => {
  const start = source.indexOf("'/blogs/:blogId/import-corrections'");
  const end = source.indexOf('\n  );', start);
  assert.notEqual(start, -1);
  const route = source.slice(start, end);
  assert.match(route, /WHERE id=\$1 AND user_id=\$2 AND is_active=TRUE/);
  assert.match(route, /SELECT id FROM blogs[\s\S]*?is_active=TRUE[\s\S]*?FOR SHARE/);
  assert.ok(route.indexOf('activeBlogLock') < route.indexOf('SELECT id, blogger_post_id, updated_at'));
});

test('legacy proposal detail excludes proposals from inactive Bloggers', () => {
  const start = source.indexOf("'/proposals/:id'");
  const end = source.indexOf('\n  );', start);
  assert.notEqual(start, -1);
  const route = source.slice(start, end);
  assert.match(route, /JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
});

test('legacy proposal rejection excludes proposals from inactive Bloggers', () => {
  const start = source.indexOf("'/proposals/:id/reject'");
  const end = source.indexOf('\n  );', start);
  assert.notEqual(start, -1);
  const route = source.slice(start, end);
  assert.match(route, /UPDATE post_backups pb[\s\S]*?FROM posts p[\s\S]*?JOIN blogs b[\s\S]*?b\.is_active=TRUE/);
});
