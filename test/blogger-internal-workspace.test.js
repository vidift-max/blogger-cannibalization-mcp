import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('internal Blogger workspace API enforces tenant, selected blog and Blogger scope', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf('Internal Blogger workspace:');
  const end = routes.indexOf('// Read-only inventory of Blogger-native settings', start);
  assert.ok(start >= 0 && end > start);
  const block = routes.slice(start, end);
  assert.ok(block.includes("WHERE b.user_id=$1 LIMIT 1"));
  assert.ok(block.includes("[req.user.id]"));
  assert.ok(block.includes("SELECT scopes FROM oauth_tokens WHERE user_id=$1"));
  assert.ok(block.includes("scopes.includes(BLOGGER_SCOPE)"));
  assert.ok(block.includes("await authForUser(req.user.id)"));
  assert.ok(block.includes("listPosts(auth"));
  assert.ok(block.includes("listPages(auth"));
  assert.ok(block.includes("api.comments.listByBlog"));
  for (const status of ['LIVE','PENDING','SPAM','EMPTIED']) assert.ok(block.includes("'" + status + "'"));
  assert.ok(block.includes('fetchBodies: true'));
  assert.ok(block.includes("Cache-Control', 'no-store, private'"));
  assert.ok(!/updatePost|updatePage|posts\.update|pages\.update|comments\.delete|comments\.approve/.test(block));
});

test('full Blogger document endpoint validates remote IDs and is read-only', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf('Fetch the full text of one Blogger article/page');
  const end = routes.indexOf('// Read-only inventory of Blogger-native settings', start);
  const block = routes.slice(start, end);
  assert.ok(block.includes("['posts', 'pages'].includes(section)"));
  assert.ok(block.includes("/^[1-9][0-9]{0,39}$/"));
  assert.ok(block.includes("await getPost(auth, blogId, documentId)"));
  assert.ok(block.includes("await getPage(auth, blogId, documentId)"));
  assert.ok(block.includes("stripHtml(String(resource.content || '')).slice(0, 50000)"));
  assert.ok(!/updatePost|updatePage|\.update\(/.test(block));
});

test('workspace displays remote article/page text safely as text, never as executable HTML', async () => {
  const workspace = await read('../public/blogger-workspace.js');
  assert.ok(workspace.includes("el('pre', 'bc-native-full-text', full.item?.contentText"));
  assert.ok(workspace.includes("details.addEventListener('toggle'"));
  assert.ok(workspace.includes("credentials: 'same-origin'"));
  assert.ok(workspace.includes("cache: 'no-store'"));
  assert.ok(!workspace.includes('innerHTML'));
});
