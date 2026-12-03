import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  listBlogs,
  reconcileBlogInventory,
  iteratePostBatches,
  iteratePageBatches,
  diagnoseBlogAccess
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


test('blog access diagnostic identifies permission denied without exposing API error text', async () => {
  const api = {
    blogUserInfos: { get: async () => { throw Object.assign(new Error('private provider detail'), { code: 403 }); } },
    blogs: { get: async () => { throw new Error('must not run after 403'); } }
  };
  assert.deepEqual(await diagnoseBlogAccess(null, 'blog-private', api), {
    blogger_blog_id: 'blog-private',
    status: 'permission_denied',
    httpStatus: 403
  });
});

test('blog access diagnostic keeps 404 ambiguous when the individual blog lookup also fails', async () => {
  const api = {
    blogUserInfos: { get: async () => { throw Object.assign(new Error('not found'), { code: 404 }); } },
    blogs: { get: async () => { throw Object.assign(new Error('not found'), { code: 404 }); } }
  };
  assert.deepEqual(await diagnoseBlogAccess(null, 'blog-unknown', api), {
    blogger_blog_id: 'blog-unknown',
    status: 'not_found_or_no_access',
    httpStatus: 404
  });
});

test('blog access diagnostic distinguishes a blog reachable by ID but absent from the user list', async () => {
  const api = {
    blogUserInfos: { get: async () => { throw Object.assign(new Error('not found'), { code: 404 }); } },
    blogs: { get: async () => ({ data: { id: 'blog-public' } }) }
  };
  assert.deepEqual(await diagnoseBlogAccess(null, 'blog-public', api), {
    blogger_blog_id: 'blog-public',
    status: 'blog_exists_but_user_access_unconfirmed',
    httpStatus: 404
  });
});


test('post iterator aborts when the API repeats a post ID across pages', async () => {
  let call = 0;
  const api = { posts: { list: async () => ({
    data: { items: [{ id: 'same-post', title: 'Duplicate' }], ...(call++ === 0 ? { nextPageToken: 'next' } : {}) }
  }) } };
  const collect = async () => {
    for await (const _batch of iteratePostBatches(null, 'blog-1', 10, () => {}, api)) {}
  };
  await assert.rejects(collect(), /artigo duplicado/);
});

test('page iterator aborts when the API repeats a page ID across pages', async () => {
  let call = 0;
  const api = { pages: { list: async () => ({
    data: { items: [{ id: 'same-page', title: 'Duplicate' }], ...(call++ === 0 ? { nextPageToken: 'next' } : {}) }
  }) } };
  const collect = async () => {
    for await (const _batch of iteratePageBatches(null, 'blog-1', 10, () => {}, api)) {}
  };
  await assert.rejects(collect(), /página duplicada/);
});

test('post iterator aborts when Blogger repeats a pagination token', async () => {
  const api = { posts: { list: async () => ({
    data: { items: [], nextPageToken: 'same-token' }
  }) } };
  const collect = async () => {
    for await (const _batch of iteratePostBatches(null, 'blog-1', 10, () => {}, api)) {}
  };
  await assert.rejects(collect(), /token de paginação/);
});


test('Blogger account inventory requests the maximum page size', () => {
  const source = readFileSync(new URL('../src/blogger.js', import.meta.url), 'utf8');
  assert.match(source, /blogs\.listByUser\(\{[\s\S]*?maxResults:\s*500/);
});


test('Blogger account inventory follows every page and preserves all registered blog IDs', async () => {
  const calls = [];
  const api = {
    blogs: {
      listByUser: async args => {
        calls.push(args);
        if (!args.pageToken) {
          return { data: {
            items: [{ id: 'blog-1', name: 'One' }],
            nextPageToken: 'next-page'
          } };
        }
        return { data: { items: [{ id: 'blog-2', name: 'Two' }] } };
      }
    }
  };

  const blogs = await listBlogs(null, api);
  assert.deepEqual(blogs.map(blog => blog.blogger_blog_id), ['blog-1', 'blog-2']);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].maxResults, 500);
  assert.equal(calls[1].pageToken, 'next-page');
});

test('Blogger account inventory rejects duplicate blog IDs across pages', async () => {
  let call = 0;
  const api = {
    blogs: {
      listByUser: async () => ({
        data: {
          items: [{ id: 'same-blog', name: 'Duplicate' }],
          ...(call++ === 0 ? { nextPageToken: 'next' } : {})
        }
      })
    }
  };
  await assert.rejects(() => listBlogs(null, api), /blog duplicado/);
});

test('Blogger account inventory rejects missing IDs and repeated page tokens', async () => {
  const missingIdApi = { blogs: { listByUser: async () => ({ data: { items: [{ name: 'No ID' }] } }) } };
  await assert.rejects(() => listBlogs(null, missingIdApi), /sem identificador/);

  const repeatedTokenApi = {
    blogs: {
      listByUser: async () => ({ data: { items: [], nextPageToken: 'same-token' } })
    }
  };
  await assert.rejects(() => listBlogs(null, repeatedTokenApi), /repetiu um token/);
});
