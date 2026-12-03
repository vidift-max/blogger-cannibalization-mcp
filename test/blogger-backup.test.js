import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reconcileBlogInventory,
  iteratePostBatches,
  iteratePageBatches
} from '../src/blogger.js';

test('reconcile identifies a registered blog omitted by the Blogger account list', () => {
  const result = reconcileBlogInventory(
    [
      { blogger_blog_id: 'blog-1', name: 'One', url: 'https://one.example' },
      { blogger_blog_id: 'blog-2', name: 'Two', url: 'https://two.example' }
    ],
    [{ blogger_blog_id: 'blog-1', name: 'One', url: 'https://one.example' }]
  );

  assert.deepEqual(result.missingBlogIds, ['blog-2']);
  assert.equal(result.blogs[1].status, 'missing_from_blogger_api');
  assert.deepEqual(result.unregisteredApiBlogIds, []);
});

test('reconcile preserves every registered blog and reports API-only blogs', () => {
  const result = reconcileBlogInventory(
    [{ blogger_blog_id: 'blog-1', name: 'One', url: 'https://one.example' }],
    [
      { blogger_blog_id: 'blog-1', name: 'One live', url: 'https://one.example' },
      { blogger_blog_id: 'blog-extra', name: 'Extra', url: 'https://extra.example' }
    ]
  );

  assert.equal(result.blogs.length, 1);
  assert.equal(result.blogs[0].status, 'pending');
  assert.deepEqual(result.missingBlogIds, []);
  assert.deepEqual(result.unregisteredApiBlogIds, ['blog-extra']);
});

test('post iterator follows every page and records termination evidence', async () => {
  const calls = [];
  const evidence = [];
  const fakeApi = {
    posts: {
      list: async args => {
        calls.push(args);
        if (!args.pageToken) {
          return { data: { items: [{ id: 'p1', title: 'A', content: '<p>A</p>' }], nextPageToken: 'opaque-next-token' } };
        }
        return { data: { items: [{ id: 'p2', title: 'B', content: '<p>B</p>' }] } };
      }
    }
  };
  const batches = [];
  for await (const batch of iteratePostBatches(null, 'blog-1', 10, page => evidence.push(page), fakeApi)) {
    batches.push(batch);
  }

  assert.equal(calls.length, 2);
  assert.equal(calls[1].pageToken, 'opaque-next-token');
  assert.deepEqual(batches.map(batch => batch.length), [1, 1]);
  assert.deepEqual(evidence, [
    { page: 1, returnedItems: 1, nextPageTokenPresent: true },
    { page: 2, returnedItems: 1, nextPageTokenPresent: false }
  ]);
});

test('page iterator records an explicitly empty but successfully completed blog', async () => {
  const evidence = [];
  const fakeApi = { pages: { list: async () => ({ data: { items: [] } }) } };
  const batches = [];
  for await (const batch of iteratePageBatches(null, 'blog-1', 10, page => evidence.push(page), fakeApi)) {
    batches.push(batch);
  }

  assert.deepEqual(batches, []);
  assert.deepEqual(evidence, [
    { page: 1, returnedItems: 0, nextPageTokenPresent: false }
  ]);
});
