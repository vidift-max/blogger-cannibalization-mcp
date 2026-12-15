import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectBloggerBlogInventory } from '../src/blogger-inventory.js';

test('counts every Blogger status and page across all pagination tokens without fetching bodies', async () => {
  const calls = [];
  const api = {
    posts: { list: async params => {
      calls.push({ kind: 'post', ...params });
      const pages = {
        live: [{ items: [{ id: '1', status: 'LIVE' }], nextPageToken: 'live-2' }, { items: [{ id: '2', status: 'LIVE' }] }],
        draft: [{ items: [{ id: '3', status: 'DRAFT' }] }],
        scheduled: [{ items: [{ id: '4', status: 'SCHEDULED' }] }]
      };
      const list = pages[params.status];
      return { data: list[params.pageToken ? 1 : 0] };
    }},
    pages: { list: async params => {
      calls.push({ kind: 'page', ...params });
      return { data: params.pageToken
        ? { items: [{ id: 'p2' }] }
        : { items: [{ id: 'p1' }], nextPageToken: 'pages-2' } };
    }}
  };
  const result = await inspectBloggerBlogInventory({ api, blogId: 'blog-1' });
  assert.equal(result.complete, true);
  assert.equal(result.articles, 4);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.articleStatuses, { LIVE: 2, DRAFT: 1, SCHEDULED: 1 });
  assert.ok(calls.every(call => call.fetchBodies === false));
  assert.ok(calls.every(call => call.maxResults === 500));
  assert.equal(calls.filter(call => call.kind === 'post' && call.status === 'live').length, 2);
});

test('deduplicates an article repeated across Blogger status listings', async () => {
  const api = {
    posts: { list: async ({ status }) => ({ data: { items: [{ id: 'same-id', status: status.toUpperCase() }] } }) },
    pages: { list: async () => ({ data: { items: [] } }) }
  };
  const result = await inspectBloggerBlogInventory({ api, blogId: 'blog-1' });
  assert.equal(result.articles, 1);
});

test('fails closed when Blogger pagination does not finish within the configured cap', async () => {
  const api = {
    posts: { list: async params => ({ data: { items: [{ id: params.status }], nextPageToken: String((Number(params.pageToken) || 0) + 1) } }) },
    pages: { list: async () => ({ data: { items: [] } }) }
  };
  await assert.rejects(
    inspectBloggerBlogInventory({ api, blogId: 'blog-1', maxPages: 2 }),
    /blogger_inventory_pagination_limit/
  );
});

test('rejects pagination token cycles instead of looping forever', async () => {
  const api = {
    posts: { list: async () => ({ data: { items: [], nextPageToken: 'repeat' } }) },
    pages: { list: async () => ({ data: { items: [] } }) }
  };
  await assert.rejects(
    inspectBloggerBlogInventory({ api, blogId: 'blog-1' }),
    /blogger_inventory_pagination_cycle/
  );
});

test('bounds each Blogger inventory request with a ten-second timeout', async () => {
  const calls = [];
  const api = {
    posts: { list: async params => { calls.push(params); return { data: { items: [] } }; } },
    pages: { list: async params => { calls.push(params); return { data: { items: [] } }; } }
  };
  await inspectBloggerBlogInventory({ api, blogId: 'blog-1' });
  assert.equal(calls.length, 4);
  assert.ok(calls.every(params => params.timeout === 10000));
});
