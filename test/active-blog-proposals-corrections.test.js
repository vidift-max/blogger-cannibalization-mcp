import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pageProposals = await readFile(new URL('../src/page-proposals.js', import.meta.url), 'utf8');
const correctionBatches = await readFile(new URL('../src/correction-batches.js', import.meta.url), 'utf8');
const catalogUi = await readFile(new URL('../public/catalog.js', import.meta.url), 'utf8');
const bloggerSettingsUi = await readFile(new URL('../public/blogger-settings.js', import.meta.url), 'utf8');

test('page proposal history is limited to the explicitly active Blogger', () => {
  const start = pageProposals.indexOf("router.get('/page-proposals'");
  const end = pageProposals.indexOf("router.get('/pages/:pageId/original'", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const route = pageProposals.slice(start, end);
  assert.match(route, /SELECT id FROM blogs WHERE user_id=\$1 AND is_active=TRUE LIMIT 1/);
  assert.match(route, /if \(!active\.rowCount\) return res\.json\(\{ proposals: \[\] \}\)/);
  assert.match(route, /JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
  assert.match(route, /p\.blog_id=\$2/);
  assert.match(route, /requestedBlogId.*activeBlogId/s);
});

test('correction batch read and write routes reject batches from inactive Bloggers', () => {
  assert.match(correctionBatches, /ON b\.id=cb\.blog_id AND b\.user_id=cb\.user_id AND b\.is_active=TRUE/);
  assert.match(correctionBatches, /JOIN blogs b ON b\.id=cb\.blog_id AND b\.user_id=cb\.user_id AND b\.is_active=TRUE/);
  const itemProposal = correctionBatches.slice(
    correctionBatches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'"),
    correctionBatches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'") + 6500
  );
  assert.match(itemProposal, /b\.is_active=TRUE/);
  const itemDelete = correctionBatches.slice(
    correctionBatches.indexOf("'/correction-batches/:batchId/items/:itemId'"),
    correctionBatches.indexOf("'/correction-batches/:batchId/items/:itemId'") + 2500
  );
  assert.match(itemDelete, /b\.is_active=TRUE/);
});

test('catalog and Blogger settings screens restore only the persisted active Blogger', () => {
  assert.match(catalogUi, /connectedBlogs\.filter\(blog => String\(blog\.id\) === String\(data\.activeBlogId\)\)/);
  assert.match(catalogUi, /select\.value = String\(data\.activeBlogId\)/);
  assert.match(bloggerSettingsUi, /connected\.filter\(blog=>String\(blog\.id\)===String\(data\.activeBlogId\)/);
  assert.match(bloggerSettingsUi, /select\.value=String\(data\.activeBlogId\)/);
});
