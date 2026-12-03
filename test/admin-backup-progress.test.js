import test from 'node:test';
import assert from 'node:assert/strict';
import { applyExportProgressPatch } from '../src/admin-backup-progress.js';

test('progress patch preserves live Blogger and per-blog references', () => {
  const blog = { id: 'blog-1', status: 'processing', articles: 0, pages: 0 };
  const blogger = { blogsTotal: 1, blogsCompleted: 0, articles: 0, pages: 0 };
  const current = { blogger, blogs: [blog] };

  applyExportProgressPatch(current, {
    blogger: { articles: 3, blogsCompleted: 1 },
    blogs: [{ id: 'blog-1', status: 'complete', articles: 3, pages: 2 }]
  });

  assert.equal(current.blogs[0], blog);
  assert.equal(current.blogger, blogger);
  assert.equal(blog.status, 'complete');
  assert.equal(blog.articles, 3);
  assert.equal(blog.pages, 2);
  assert.equal(blogger.articles, 3);
  assert.equal(blogger.blogsCompleted, 1);
});

test('progress patch adds newly observed blog rows without losing existing rows', () => {
  const current = { blogs: [{ id: 'one', status: 'complete' }] };
  applyExportProgressPatch(current, {
    blogs: [{ id: 'one', status: 'complete' }, { id: 'two', status: 'processing' }]
  });
  assert.deepEqual(current.blogs.map(blog => blog.id), ['one', 'two']);
});
