import test from 'node:test';
import assert from 'node:assert/strict';
import { listPosts, listPages } from '../src/blogger.js';

function pagedApi(resource, responses) {
  const calls = [];
  return {
    calls,
    api: {
      [resource]: {
        list: async args => {
          calls.push(args);
          const response = responses.shift();
          if (!response) throw new Error('Unexpected pagination request');
          return { data: response };
        }
      }
    }
  };
}

test('listPosts reads every page and preserves Blogger metadata', async () => {
  const mock = pagedApi('posts', [
    { items: [{ id: 'p1', title: 'One', content: '<p>one</p>', updated: '2026-01-01', labels: ['A'] }], nextPageToken: 'next' },
    { items: [{ id: 'p2', title: 'Two' }] }
  ]);
  const posts = await listPosts({}, 'blog-1', mock.api);
  assert.deepEqual(posts.map(post => post.blogger_post_id), ['p1', 'p2']);
  assert.equal(posts[0].content_html, '<p>one</p>');
  assert.deepEqual(posts[0].labels, ['A']);
  assert.deepEqual(mock.calls.map(call => call.pageToken || null), [null, 'next']);
  assert.ok(mock.calls.every(call => call.fetchBodies === true && call.maxResults === 500));
});

test('listPosts rejects a repeated page token', async () => {
  const mock = pagedApi('posts', [
    { items: [{ id: 'p1' }], nextPageToken: 'loop' },
    { items: [{ id: 'p2' }], nextPageToken: 'loop' }
  ]);
  await assert.rejects(listPosts({}, 'blog-1', mock.api), /repetiu um token de paginação dos artigos/);
});

test('listPosts rejects duplicate IDs across pages', async () => {
  const mock = pagedApi('posts', [
    { items: [{ id: 'p1' }], nextPageToken: 'next' },
    { items: [{ id: 'p1' }] }
  ]);
  await assert.rejects(listPosts({}, 'blog-1', mock.api), /artigo duplicado/);
});

test('listPosts rejects items without an ID', async () => {
  const mock = pagedApi('posts', [{ items: [{ title: 'No ID' }] }]);
  await assert.rejects(listPosts({}, 'blog-1', mock.api), /artigo sem identificador/);
});

test('listPages reads every page and preserves page metadata', async () => {
  const mock = pagedApi('pages', [
    { items: [{ id: 'pg1', title: 'About', content: '<p>about</p>', updated: '2026-01-02' }], nextPageToken: 'next' },
    { items: [{ id: 'pg2', title: 'Contact' }] }
  ]);
  const pages = await listPages({}, 'blog-1', mock.api);
  assert.deepEqual(pages.map(page => page.blogger_page_id), ['pg1', 'pg2']);
  assert.equal(pages[0].type, 'page');
  assert.equal(pages[0].content_html, '<p>about</p>');
  assert.deepEqual(mock.calls.map(call => call.pageToken || null), [null, 'next']);
  assert.ok(mock.calls.every(call => call.fetchBodies === true && call.maxResults === 500));
});

test('listPages rejects a repeated page token', async () => {
  const mock = pagedApi('pages', [
    { items: [{ id: 'pg1' }], nextPageToken: 'loop' },
    { items: [{ id: 'pg2' }], nextPageToken: 'loop' }
  ]);
  await assert.rejects(listPages({}, 'blog-1', mock.api), /repetiu um token de paginação das páginas/);
});

test('listPages rejects duplicate IDs across pages', async () => {
  const mock = pagedApi('pages', [
    { items: [{ id: 'pg1' }], nextPageToken: 'next' },
    { items: [{ id: 'pg1' }] }
  ]);
  await assert.rejects(listPages({}, 'blog-1', mock.api), /página duplicada/);
});

test('listPages rejects items without an ID', async () => {
  const mock = pagedApi('pages', [{ items: [{ title: 'No ID' }] }]);
  await assert.rejects(listPages({}, 'blog-1', mock.api), /página sem identificador/);
});
