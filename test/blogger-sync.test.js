import test from 'node:test';
import assert from 'node:assert/strict';
import { createBloggerSyncService } from '../src/blogger-sync.js';

test('syncAllBlogs reconciles every connected blog without deleting missing documents', async () => {
  const seenSql = [];
  const query = async (sql, params = []) => {
    seenSql.push({ sql, params });
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 9 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 0, rows: [] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) return { rowCount: 1, rows: [{ id: 41, blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }] };
    if (sql.includes('UPDATE blogs SET name=$1,url=$2')) return { rowCount: 1, rows: [{ id: 41, blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }] };
    if (sql.includes('INSERT INTO sync_runs')) {
      return { rows: [{ id: 91 }] };
    }
    return { rows: [] };
  };
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) {
          seenSql.push({ sql, params });
          if (sql.includes('FOR SHARE')) return { rowCount: 1, rows: [{ id: 41 }] };
          return { rowCount: 0, rows: [] };
        },
        release() {}
      };
    }
  };
  const service = createBloggerSyncService({
    pool,
    query,
    authForUser: async userId => ({ userId }),
    listBlogs: async () => [
      { blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }
    ],
    listPosts: async () => [{
      blogger_post_id: 'post-123', title: 'Article', status: 'LIVE',
      url: 'https://one.example/article', content_html: '<p>Text</p>',
      updated_at: '2026-11-30T12:00:00Z', published_at: '2026-11-29T12:00:00Z',
      labels: ['finance']
    }, {
      blogger_post_id: 'post-456', title: 'Draft without public URL', status: 'DRAFT',
      url: '', content_html: '<p>Draft</p>', updated_at: '2026-12-01T12:00:00Z'
    }],
    listPages: async () => [{
      blogger_page_id: 'page-123', title: 'About',
      url: 'https://one.example/p/about', content_html: '<p>About</p>',
      updated_at: '2026-11-28T12:00:00Z'
    }],
    stripHtml: value => value.replace(/<[^>]+>/g, ' ')
  });

  const result = await service.syncAllBlogs(7);
  assert.equal(result.total_blogs, 1);
  assert.equal(result.successful_blogs, 1);
  assert.equal(result.failed_blogs, 0);
  assert.equal(result.results[0].posts_seen, 2);
  assert.equal(result.results[0].posts_with_url, 1);
  assert.equal(result.results[0].posts_without_url, 1);
  assert.deepEqual(result.results[0].post_statuses, { LIVE: 1, DRAFT: 1 });
  assert.equal(result.results[0].pages_seen, 1);
  assert.ok(seenSql.some(item => item.sql.includes('INSERT INTO posts')));
  assert.ok(seenSql.some(item => item.sql.includes('INSERT INTO pages')));
  assert.ok(seenSql.some(item => item.sql.includes("availability_status='missing'")));
  assert.ok(seenSql.some(item => item.sql.includes('last_successful_sync_at')));
  assert.ok(seenSql.some(item => item.sql.includes('FOR SHARE') && item.sql.includes('is_active=TRUE')));
  assert.ok(seenSql.every(item => !item.sql.includes('DELETE FROM posts')));
});

test('syncAllBlogs records a per-blog error and continues to the next blog', async () => {
  const updates = [];
  const query = async (sql, params = []) => {
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 9 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 0, rows: [] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) {
      return params[1] === 'remote-1'
        ? { rowCount: 1, rows: [{ id: 1, blogger_blog_id: 'remote-1', name: 'Blog 1', url: '' }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.includes('UPDATE blogs SET name=$1,url=$2')) return { rowCount: 1, rows: [{ id: 1, blogger_blog_id: 'remote-1', name: 'Blog 1', url: '' }] };
    if (sql.includes('INSERT INTO sync_runs')) return { rows: [{ id: 1 }] };
    updates.push({ sql, params });
    return { rows: [] };
  };
  const pool = { async connect() { return { async query(sql) { return sql.includes('FOR SHARE') ? { rowCount: 1, rows: [{ id: 1 }] } : { rowCount: 0, rows: [] }; }, release() {} }; } };
  const service = createBloggerSyncService({
    pool, query,
    authForUser: async () => ({}),
    listBlogs: async () => [
      { blogger_blog_id: 'remote-1', name: 'Blog 1', url: '' },
      { blogger_blog_id: 'remote-2', name: 'Blog 2', url: '' }
    ],
    listPosts: async (_auth, id) => { if (id === 'remote-1') throw new Error('temporary Blogger error'); return []; },
    listPages: async () => [],
    stripHtml: value => value
  });

  const result = await service.syncAllBlogs(9);
  assert.equal(result.failed_blogs, 1);
  assert.equal(result.successful_blogs, 0);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[1].status, 'skipped');
  assert.ok(updates.some(item => item.sql.includes("sync_status='error'")));
});

test('sanitizeSyncError redacts bearer tokens and credential query parameters', async () => {
  const { sanitizeSyncError } = await import('../src/blogger-sync.js');
  const message = sanitizeSyncError(new Error(
    'request failed Authorization: Bearer abc.def-123 https://example.test/?access_token=secret-value&key=api-secret'
  ));
  assert.ok(message.includes('Bearer [redacted]'));
  assert.ok(message.includes('access_token=[redacted]'));
  assert.ok(message.includes('key=[redacted]'));
  assert.ok(!message.includes('abc.def-123'));
  assert.ok(!message.includes('secret-value'));
  assert.ok(!message.includes('api-secret'));
});

test('sync preserves cached static-page HTML and marks mismatched HOME payload unavailable', async () => {
  const statements = [];
  const query = async (sql) => {
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 9 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 0, rows: [] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) return { rowCount: 1, rows: [{ id: 41, blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }] };
    if (sql.includes('UPDATE blogs SET name=$1,url=$2')) return { rowCount: 1, rows: [{ id: 41, blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }] };
    if (sql.includes('INSERT INTO sync_runs')) return { rows: [{ id: 91 }] };
    return { rows: [] };
  };
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) { statements.push({ sql, params }); return sql.includes('FOR SHARE') ? { rowCount: 1, rows: [{ id: 41 }] } : { rowCount: 0, rows: [] }; },
        release() {}
      };
    }
  };
  const homeHtml = '<div class="stf-home"><div class="stf-topbar"></div><h1>Smarter Financial Decisions Start With Better Data.</h1></div>';
  const service = createBloggerSyncService({
    pool, query, authForUser: async () => ({}),
    listBlogs: async () => [{ blogger_blog_id: 'remote-1', name: 'Blog One', url: 'https://one.example' }],
    listPosts: async () => [],
    listPages: async () => [{
      blogger_page_id: 'page-1', title: 'International Bank Comparison Tool',
      url: 'https://one.example/p/international-bank-comparison-tool.html',
      content_html: homeHtml, updated_at: '2026-12-08T00:00:00Z'
    }],
    stripHtml: value => value.replace(/<[^>]+>/g, ' ')
  });
  const result = await service.syncAllBlogs(7);
  assert.equal(result.successful_blogs, 1);
  const insert = statements.find(x => x.sql.includes('INSERT INTO pages'));
  assert.ok(insert);
  assert.equal(insert.params[5], '');
  assert.equal(insert.params[6], '');
  assert.equal(insert.params[9], 'content_mismatch');
  assert.match(insert.sql, /availability_status=EXCLUDED\.availability_status/);
  assert.match(insert.sql, /THEN pages\.content_html ELSE EXCLUDED\.content_html/);
  const reconcile = statements.find(x => x.sql.includes('UPDATE pages SET last_seen_at'));
  assert.ok(reconcile);
  assert.match(reconcile.sql, /availability_status='content_mismatch'/);
});

test('Blogger sync never imports blogs beyond the authenticated tenant plan limit', async () => {
  const inserts = [];
  const query = async (sql, params = []) => {
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 1 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 1, rows: [{ blogger_blog_id: 'already-connected' }] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) {
      return params[1] === 'already-connected'
        ? { rowCount: 1, rows: [{ id: 51, blogger_blog_id: params[1], name: 'Connected', url: 'https://one.example' }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.includes('UPDATE blogs SET name=$1,url=$2')) {
      inserts.push(params[2]);
      return { rowCount: 1, rows: [{ id: 51, blogger_blog_id: 'already-connected', name: 'Connected', url: 'https://one.example' }] };
    }
    if (sql.includes('INSERT INTO sync_runs')) return { rows: [{ id: 91 }] };
    return { rows: [] };
  };
  const pool = { async connect() { return { async query(sql) { return sql.includes('FOR SHARE') ? { rowCount: 1, rows: [{ id: 51 }] } : { rowCount: 0, rows: [] }; }, release() {} }; } };
  const service = createBloggerSyncService({
    pool, query, authForUser: async () => ({}),
    listBlogs: async () => [
      { blogger_blog_id: 'already-connected', name: 'Connected', url: 'https://one.example' },
      { blogger_blog_id: 'must-skip', name: 'Extra', url: 'https://two.example' }
    ],
    listPosts: async () => [], listPages: async () => [], stripHtml: value => value
  });
  const result = await service.syncAllBlogs(17);
  assert.equal(result.total_blogs, 1);
  assert.equal(result.discovered_blogs, 1);
  assert.equal(result.available_blogs, 2);
  assert.equal(result.skipped_blogs, 1);
  assert.deepEqual(inserts, [51]);
});


test('sync skips a Blogger that became inactive before the sync worker starts', async () => {
  const statements = [];
  let bloggerContentCalls = 0;
  const query = async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 5 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 1, rows: [{ blogger_blog_id: 'remote-old' }] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) return { rowCount: 0, rows: [] };
    return { rowCount: 0, rows: [] };
  };
  const service = createBloggerSyncService({
    pool: { async connect() { throw new Error('must_not_open_content_transaction'); } },
    query,
    authForUser: async () => ({}),
    listBlogs: async () => [{ blogger_blog_id: 'remote-old', name: 'Old blog', url: 'https://old.example' }],
    listPosts: async () => { bloggerContentCalls++; return []; },
    listPages: async () => { bloggerContentCalls++; return []; },
    stripHtml: value => value
  });
  const result = await service.syncAllBlogs(31);
  assert.equal(result.successful_blogs, 0);
  assert.equal(result.failed_blogs, 0);
  assert.equal(result.results[0].status, 'skipped');
  assert.equal(result.results[0].error, 'active_blogger_changed');
  assert.equal(bloggerContentCalls, 0);
  assert.ok(!statements.some(sql => sql.includes('INSERT INTO sync_runs')));
});


test('scheduled sync can refresh an inactive but tenant-owned Blogger without changing the active selection', async () => {
  const seenSql = [];
  const query = async (sql) => {
    seenSql.push(sql);
    if (sql.includes('SELECT p.max_blogs')) return { rowCount: 1, rows: [{ max_blogs: 9 }] };
    if (sql.includes('SELECT blogger_blog_id FROM blogs')) return { rowCount: 1, rows: [{ blogger_blog_id: 'remote-inactive' }] };
    if (sql.includes('SELECT id,blogger_blog_id,name,url FROM blogs')) return { rowCount: 1, rows: [{ id: 77, blogger_blog_id: 'remote-inactive', name: 'Inactive catalog', url: 'https://inactive.example' }] };
    if (sql.includes('UPDATE blogs SET name=$1,url=$2')) return { rowCount: 1, rows: [{ id: 77, blogger_blog_id: 'remote-inactive', name: 'Inactive catalog', url: 'https://inactive.example' }] };
    if (sql.includes('INSERT INTO sync_runs')) return { rowCount: 1, rows: [{ id: 99 }] };
    return { rowCount: 0, rows: [] };
  };
  const pool = {
    async connect() {
      return { async query(sql) { seenSql.push(sql); if (sql.includes('FOR SHARE')) return { rowCount: 1, rows: [{ id: 77 }] }; return { rowCount: 0, rows: [] }; }, release() {} };
    }
  };
  const service = createBloggerSyncService({
    pool, query, authForUser: async () => ({}),
    listBlogs: async () => [{ blogger_blog_id: 'remote-inactive', name: 'Inactive catalog', url: 'https://inactive.example' }],
    listPosts: async () => [], listPages: async () => [], stripHtml: value => value
  });
  const result = await service.syncBlog(55, 'remote-inactive', { allowInactive: true });
  assert.equal(result.successful_blogs, 1);
  assert.ok(seenSql.some(sql => sql.includes('WHERE user_id=$1 AND blogger_blog_id=$2') && !sql.includes('is_active=TRUE')));
  assert.ok(seenSql.some(sql => sql.includes('FOR SHARE') && !sql.includes('is_active=TRUE')));
});
