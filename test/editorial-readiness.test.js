import test from 'node:test';
import assert from 'node:assert/strict';
import { assessEditorialCatalogReadiness } from '../src/editorial-readiness.js';

const now = Date.parse('2026-12-09T12:00:00.000Z');
const freshBlogs = Array.from({ length: 9 }, (_, index) => ({
  name: 'Blog ' + (index + 1),
  sync_status: 'success',
  last_successful_sync_at: new Date(now - 60_000).toISOString(),
  last_sync_posts_count: 10,
  last_sync_pages_count: 2
}));

test('libera briefing somente com os nove blogs sincronizados recentemente', () => {
  const result = assessEditorialCatalogReadiness(freshBlogs, { now });
  assert.equal(result.ready, true);
  assert.equal(result.blogs_needing_sync, 0);
  assert.equal(result.connected_blogs, 9);
});

test('bloqueia briefing quando qualquer blog está sem sincronização recente', () => {
  const blogs = freshBlogs.map((blog, index) => index === 4
    ? { ...blog, last_successful_sync_at: new Date(now - 8 * 86400000).toISOString() }
    : blog);
  const result = assessEditorialCatalogReadiness(blogs, { now });
  assert.equal(result.ready, false);
  assert.equal(result.reason, 'catalog_sync_stale');
  assert.equal(result.blogs_needing_sync, 1);
});

test('não impõe globalmente nove blogs a cada cliente', () => {
  const result = assessEditorialCatalogReadiness(freshBlogs.slice(0, 8), { now });
  assert.equal(result.ready, true);
  assert.equal(result.connected_blogs, 8);
});

test('permite aplicar um limite explícito do plano quando informado', () => {
  const result = assessEditorialCatalogReadiness(freshBlogs.slice(0, 8), { now, expectedBlogs: 9 });
  assert.equal(result.ready, false);
  assert.equal(result.reason, 'expected_blog_count_mismatch');
});

test('trata data inválida ou futura como catálogo não sincronizado', () => {
  const blogs = freshBlogs.map((blog, index) => index === 0
    ? { ...blog, last_successful_sync_at: 'data-invalida' }
    : index === 1
      ? { ...blog, last_successful_sync_at: new Date(now + 60_000).toISOString() }
      : blog);
  const result = assessEditorialCatalogReadiness(blogs, { now });
  assert.equal(result.ready, false);
  assert.equal(result.blogs_needing_sync, 2);
});
