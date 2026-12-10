import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');

test('legacy single-post proposal creation requires the active Blogger', () => {
  const start = routes.indexOf("'/posts/:postId/proposals'");
  const end = routes.indexOf('\n);', start);
  assert.notEqual(start, -1);
  const route = routes.slice(start, end);
  assert.match(route, /JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
  assert.match(route, /WHERE p\.id=\$1 AND p\.user_id=\$2/);
});

test('legacy proposal count recalculation processes only active Blogger records', () => {
  const start = routes.indexOf("'/proposals/recalculate-counts'");
  const end = routes.indexOf('\n);', start);
  assert.notEqual(start, -1);
  const route = routes.slice(start, end);
  assert.match(route, /JOIN posts p ON p\.id=pb\.post_id AND p\.user_id=pb\.user_id/);
  assert.match(route, /JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
  assert.match(route, /FOR UPDATE OF pb/);
});

test('legacy proposal history lists only records belonging to the active Blogger', () => {
  const start = routes.indexOf("'/proposals'");
  const end = routes.indexOf('\n);', start);
  assert.notEqual(start, -1);
  const route = routes.slice(start, end);
  assert.match(route, /JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
  assert.match(route, /WHERE pb\.user_id=\$1/);
});

test('legacy page-label mutation is restricted to the active Blogger', () => {
  const start = routes.indexOf("'/pages/:pageId/labels'");
  const end = routes.indexOf('\n});', start);
  assert.notEqual(start, -1);
  const route = routes.slice(start, end);
  assert.match(route, /FROM blogs b/);
  assert.match(route, /b\.is_active=TRUE/);
  assert.match(route, /p\.id=\$2 AND p\.user_id=\$3/);
});
