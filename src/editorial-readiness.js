const MAX_CATALOG_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const EXPECTED_BLOG_COUNT = 9;

export function assessEditorialCatalogReadiness(blogs, {
  now = Date.now(),
  maxAgeMs = MAX_CATALOG_AGE_MS,
  expectedBlogs = EXPECTED_BLOG_COUNT
} = {}) {
  const items = Array.isArray(blogs) ? blogs : [];
  const sync = items.map(blog => {
    const timestamp = blog.last_successful_sync_at
      ? new Date(blog.last_successful_sync_at).getTime()
      : 0;
    const fresh = Number.isFinite(timestamp) && timestamp > 0 &&
      now - timestamp >= 0 && now - timestamp <= maxAgeMs;
    return {
      name: String(blog.name || 'Blog sem nome'),
      status: String(blog.sync_status || 'never'),
      last_successful_sync_at: blog.last_successful_sync_at || null,
      posts: Number(blog.last_sync_posts_count || 0),
      pages: Number(blog.last_sync_pages_count || 0),
      fresh
    };
  });
  const blogsNeedingSync = sync.filter(blog => !blog.fresh).length;
  const connectedBlogs = items.length;
  const ready = connectedBlogs === expectedBlogs && blogsNeedingSync === 0;
  let reason = null;
  if (connectedBlogs !== expectedBlogs) reason = 'expected_blog_count_mismatch';
  else if (blogsNeedingSync > 0) reason = 'catalog_sync_stale';
  return {
    ready,
    reason,
    expected_blogs: expectedBlogs,
    connected_blogs: connectedBlogs,
    blogs_needing_sync: blogsNeedingSync,
    sync
  };
}
