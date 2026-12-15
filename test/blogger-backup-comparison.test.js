import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBloggerBackupRecords } from '../src/blogger-backup-comparison.js';

test('compares records by blog, type and Blogger ID, detecting missing, added and changed content', () => {
  const result = compareBloggerBackupRecords({
    oldBlogs: [{
      bloggerBlogId: '101', name: 'Example',
      articles: [
        { id: '1', title: 'Same', content: '<p>same</p>' },
        { id: '2', title: 'Old', content: '<p>old</p>' }
      ],
      pages: [{ id: '9', title: 'Page', content: '<p>before</p>' }]
    }],
    currentBlogs: [{
      bloggerBlogId: '101', name: 'Example', complete: true,
      articles: [
        { id: '1', title: 'Same', content: '<p>same</p>' },
        { id: '2', title: 'Old', content: '<p>edited</p>' },
        { id: '3', title: 'New', content: '<p>new</p>' }
      ],
      pages: [{ id: '9', title: 'Page', content: '<p>after</p>' }]
    }],
    registeredBlogs: [{ bloggerBlogId: '101', name: 'Example' }],
    currentManifestComplete: true
  });
  const blog = result.blogs[0];
  assert.deepEqual(blog.articles.unchanged, ['1']);
  assert.deepEqual(blog.articles.divergent, ['2']);
  assert.deepEqual(blog.articles.added, ['3']);
  assert.deepEqual(blog.articles.missing, []);
  assert.deepEqual(blog.pages.divergent, ['9']);
  assert.equal(result.totals.articles.oldCount, 2);
  assert.equal(result.totals.articles.newCount, 3);
  assert.equal(result.currentManifestComplete, true);
});

test('does not interpret a missing old or current blog as an empty content collection', () => {
  const result = compareBloggerBackupRecords({
    oldBlogs: [],
    currentBlogs: [{ bloggerBlogId: '202', complete: true, articles: [], pages: [] }],
    registeredBlogs: [
      { bloggerBlogId: '101', name: 'Old-only blog' },
      { bloggerBlogId: '202', name: 'Current blog' }
    ],
    currentManifestComplete: true
  });
  const oldOnly = result.blogs.find(blog => blog.bloggerBlogId === '101');
  const currentOnly = result.blogs.find(blog => blog.bloggerBlogId === '202');
  assert.equal(oldOnly.articles.oldCount, null);
  assert.equal(oldOnly.articles.oldCoverage, 'unknown');
  assert.equal(oldOnly.articles.currentCoverage, 'missing');
  assert.equal(currentOnly.articles.oldCount, null);
  assert.equal(currentOnly.articles.oldCoverage, 'unknown');
  assert.equal(currentOnly.articles.currentCoverage, 'present');
  assert.equal(result.totals.articles.unknownOldBlogs, 2);
  assert.equal(result.totals.articles.missingCurrentBlogs, 1);
});

test('detects duplicate IDs and rejects malformed blog or document IDs', () => {
  const result = compareBloggerBackupRecords({
    oldBlogs: [{
      bloggerBlogId: '303',
      articles: [{ id: '7', content: 'a' }, { id: '7', content: 'b' }],
      pages: []
    }],
    currentBlogs: [{
      bloggerBlogId: '303',
      articles: [{ id: '7', content: 'a' }],
      pages: []
    }]
  });
  assert.deepEqual(result.blogs[0].articles.duplicateIds.old, ['7']);
  assert.throws(() => compareBloggerBackupRecords({
    oldBlogs: [{ bloggerBlogId: 'bad', articles: [], pages: [] }],
    currentBlogs: []
  }), /blogger_backup_compare_blog_id_invalid/);
  assert.throws(() => compareBloggerBackupRecords({
    oldBlogs: [{ bloggerBlogId: '303', articles: [{ id: 'x' }], pages: [] }],
    currentBlogs: [{ bloggerBlogId: '303', articles: [], pages: [] }]
  }), /blogger_backup_compare_document_id_invalid/);
});

test('canonicalizes object key order when hashing content snapshots', () => {
  const result = compareBloggerBackupRecords({
    oldBlogs: [{ bloggerBlogId: '404', articles: [{ id: '1', content: { b: 2, a: 1 } }], pages: [] }],
    currentBlogs: [{ bloggerBlogId: '404', articles: [{ id: '1', content: { a: 1, b: 2 } }], pages: [] }]
  });
  assert.deepEqual(result.blogs[0].articles.unchanged, ['1']);
});
test('does not report missing documents when the current export or blog manifest is incomplete', () => {
  const result = compareBloggerBackupRecords({
    oldBlogs: [{
      bloggerBlogId: '505',
      articles: [{ id: '1', title: 'Present' }, { id: '2', title: 'Not fetched' }],
      pages: []
    }],
    currentBlogs: [{
      bloggerBlogId: '505', complete: false,
      articles: [{ id: '1', title: 'Present' }],
      pages: []
    }],
    currentManifestComplete: false
  });
  const articles = result.blogs[0].articles;
  assert.deepEqual(articles.unchanged, ['1']);
  assert.deepEqual(articles.missing, []);
  assert.equal(articles.currentCoverage, 'incomplete');
  assert.equal(result.totals.articles.incompleteCurrentBlogs, 1);
});

test('reports missing records only when both the blog and the global current manifest are complete', () => {
  const oldBlogs = [{ bloggerBlogId: '606', articles: [{ id: '1' }, { id: '2' }], pages: [] }];
  const currentBlogs = [{ bloggerBlogId: '606', complete: true, articles: [{ id: '1' }], pages: [] }];
  const incompleteManifest = compareBloggerBackupRecords({
    oldBlogs, currentBlogs, currentManifestComplete: false
  });
  assert.deepEqual(incompleteManifest.blogs[0].articles.missing, []);
  assert.equal(incompleteManifest.blogs[0].articles.currentCoverage, 'incomplete');
  const completeManifest = compareBloggerBackupRecords({
    oldBlogs, currentBlogs, currentManifestComplete: true
  });
  assert.deepEqual(completeManifest.blogs[0].articles.missing, ['2']);
  assert.equal(completeManifest.blogs[0].articles.currentCoverage, 'present');
});
