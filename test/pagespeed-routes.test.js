import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPageSpeedRouter } from '../src/pagespeed-routes.js';

async function withServer(handler) {
  const app = express();
  app.use(express.json());
  app.use(createPageSpeedRouter({
    currentUser: (req, _res, next) => { req.user = { id: 7 }; next(); },
    requireCsrf: (_req, _res, next) => next(),
    query: handler.query,
    audit: handler.audit || (async () => {})
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    return await handler.run('http://127.0.0.1:' + address.port);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('PageSpeed batch only queues selected-blog URLs and includes www aliases', async () => {
  let queuedItems = [];
  const query = async (sql, values = []) => {
    if (sql.includes('SELECT b.id,b.name,b.url FROM blogs')) {
      return { rowCount: 1, rows: [{ id: 11, name: 'Customer Blog', url: 'https://customer.example/' }] };
    }
    if (sql.includes('SELECT url FROM posts')) {
      return { rowCount: 4, rows: [
        { url: 'https://customer.example/post-a' },
        { url: 'https://www.customer.example/post-b' },
        { url: 'https://other-customer.example/not-owned' },
        { url: 'http://customer.example/insecure' }
      ] };
    }
    if (sql.includes('WITH new_batch AS')) {
      queuedItems = JSON.parse(values[3]);
      return { rowCount: 1, rows: [{ id: 91, inserted_count: queuedItems.length }] };
    }
    if (sql.includes('FROM pagespeed_batches b')) {
      return { rowCount: 1, rows: [{
        id: 91, blog_id: 11, status: 'queued', total_items: 4,
        completed_items: 0, failed_items: 0, pending_items: 4, running_items: 0,
        created_at: '2026-12-15T00:00:00.000Z', updated_at: '2026-12-15T00:00:00.000Z'
      }] };
    }
    throw new Error('Unexpected query in test: ' + sql.slice(0, 90));
  };

  await withServer({
    query,
    run: async baseUrl => {
      const response = await fetch(baseUrl + '/integrations/pagespeed/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blogId: '11' })
      });
      const body = await response.json();
      assert.equal(response.status, 201);
      assert.equal(body.urlCount, 2);
      assert.equal(body.batch.total, 4);
      assert.deepEqual(queuedItems.map(item => item.strategy), ['mobile', 'desktop', 'mobile', 'desktop']);
      assert.deepEqual([...new Set(queuedItems.map(item => new URL(item.url).hostname))].sort(),
        ['customer.example', 'www.customer.example']);
    }
  });
});

test('PageSpeed batch rejects a blog outside the authenticated user selection', async () => {
  const query = async (sql) => {
    if (sql.includes('SELECT b.id,b.name,b.url FROM blogs')) return { rowCount: 0, rows: [] };
    throw new Error('Unexpected query in test: ' + sql.slice(0, 90));
  };
  await withServer({
    query,
    run: async baseUrl => {
      const response = await fetch(baseUrl + '/integrations/pagespeed/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blogId: '999' })
      });
      const body = await response.json();
      assert.equal(response.status, 404);
      assert.equal(body.error, 'selected_blog_not_found');
    }
  });
});

test('PageSpeed catalog returns more than 500 eligible articles and pages', async () => {
  const rows = Array.from({ length: 520 }, (_, index) => ({
    url: 'https://large-customer.example/post-' + index,
    title: 'Post ' + index,
    content_type: index % 10 === 0 ? 'page' : 'article'
  }));
  const query = async (sql) => {
    if (sql.includes('SELECT b.id,b.name,b.url FROM blogs')) {
      return { rowCount: 1, rows: [{ id: 12, name: 'Large Blog', url: 'https://large-customer.example/' }] };
    }
    if (sql.includes("SELECT id,url,title,'article' AS content_type")) return { rowCount: rows.length, rows };
    throw new Error('Unexpected query in test: ' + sql.slice(0, 90));
  };
  await withServer({
    query,
    run: async baseUrl => {
      const response = await fetch(baseUrl + '/integrations/pagespeed/blogs?blogId=12');
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.urls.length, 520);
      assert.equal(body.selectedBlog.id, 12);
    }
  });
});
