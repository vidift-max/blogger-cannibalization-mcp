import { createHash } from 'node:crypto';
import { isStaticPageHomepagePayload } from './page-content-identity.js';

/*
 * Full Blogger inventory scan with incremental database writes.
 * A complete scan is intentional: it is the reliable way to detect
 * documents that disappeared upstream without deleting their history.
 */
function digest(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

export function sanitizeSyncError(error) {
  const raw = String(error?.message || 'Blogger synchronization failed');
  return raw
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/([?&](?:access_token|refresh_token|token|key)=)[^&\s]+/gi, '$1[redacted]')
    .slice(0, 500);
}

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function createBloggerSyncService({
  pool,
  query,
  authForUser,
  listBlogs,
  listPosts,
  listPages,
  stripHtml
}) {
  async function syncAllBlogs(userId, onlyBloggerBlogId = null, { allowInactive = false } = {}) {
    const entitlement = await query(
      `SELECT p.max_blogs
       FROM user_subscriptions s JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
       WHERE s.user_id=$1
         AND (
           s.status='active'
           OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
           OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
         )
       LIMIT 1`,
      [userId]
    );
    if (!entitlement.rowCount) {
      return { total_blogs: 0, discovered_blogs: 0, available_blogs: 0,
        skipped_blogs: 0, successful_blogs: 0, failed_blogs: 0,
        results: [], error: 'subscription_not_active' };
    }
    const auth = await authForUser(userId);
    const discoveredBlogs = await listBlogs(auth);
    const savedBlogs = await query('SELECT blogger_blog_id FROM blogs WHERE user_id=$1', [userId]);
    const existingIds = new Set(savedBlogs.rows.map(blog => String(blog.blogger_blog_id)));
    let remainingSlots = Math.max(0, Number(entitlement.rows[0].max_blogs) - existingIds.size);
    const requestedRemote = onlyBloggerBlogId
      ? discoveredBlogs.filter(blog => String(blog.blogger_blog_id) === String(onlyBloggerBlogId))
      : discoveredBlogs;
    if (onlyBloggerBlogId && !requestedRemote.length) {
      return { total_blogs: 0, discovered_blogs: 0, available_blogs: discoveredBlogs.length,
        skipped_blogs: 0, successful_blogs: 0, failed_blogs: 0, results: [], error: 'blog_not_found' };
    }
    if (onlyBloggerBlogId && !existingIds.has(String(onlyBloggerBlogId)) && remainingSlots <= 0) {
      return { total_blogs: 0, discovered_blogs: 0, available_blogs: discoveredBlogs.length,
        skipped_blogs: 1, successful_blogs: 0, failed_blogs: 0, results: [], error: 'plan_blog_limit_reached' };
    }
    const remoteBlogs = requestedRemote.filter(blog => {
      if (existingIds.has(String(blog.blogger_blog_id))) return true;
      if (remainingSlots <= 0) return false;
      remainingSlots--;
      return true;
    });
    const skippedBlogs = requestedRemote.length - remoteBlogs.length;
    const results = [];

    for (const remote of remoteBlogs) {
      // A sync may have been queued while this Blogger was active and start
      // after the customer switches selection. Never create or sync an
      // operational target unless it is still the selected active Blogger.
      const activeBlog = await query(
        `SELECT id,blogger_blog_id,name,url FROM blogs
         WHERE user_id=$1 AND blogger_blog_id=$2${allowInactive ? '' : ' AND is_active=TRUE'}`,
        [userId, remote.blogger_blog_id]
      );
      if (!activeBlog.rowCount) {
        results.push({ blogger_blog_id: String(remote.blogger_blog_id), status: 'skipped', error: 'active_blogger_changed' });
        continue;
      }
      const saved = await query(
        `UPDATE blogs SET name=$1,url=$2
         WHERE id=$3 AND user_id=$4${allowInactive ? '' : ' AND is_active=TRUE'}
         RETURNING id,blogger_blog_id,name,url`,
        [remote.name, remote.url, activeBlog.rows[0].id, userId]
      );
      if (!saved.rowCount) {
        results.push({ blogger_blog_id: String(remote.blogger_blog_id), status: 'skipped', error: 'active_blogger_changed' });
        continue;
      }
      const blog = saved.rows[0];
      const started = await query(
        `INSERT INTO sync_runs(user_id, blog_id, status)
         VALUES($1,$2,'running') RETURNING id`,
        [userId, blog.id]
      );
      const runId = started.rows[0].id;

      await query(
        `UPDATE blogs SET sync_status='running',
           sync_started_at=now(), last_sync_error=NULL,
           sync_attempts=sync_attempts+1
         WHERE id=$1 AND user_id=$2`,
        [blog.id, userId]
      );

      try {
        const [posts, pages] = await Promise.all([
          listPosts(auth, blog.blogger_blog_id),
          listPages(auth, blog.blogger_blog_id)
        ]);
        const postsWithUrl = posts.filter(post => typeof post.url === 'string' && post.url.trim()).length;
        const postsWithoutUrl = Math.max(0, posts.length - postsWithUrl);
        const postStatuses = posts.reduce((counts, post) => {
          const status = typeof post.status === 'string' && post.status.trim()
            ? post.status.trim().toUpperCase()
            : 'UNKNOWN';
          counts[status] = (counts[status] || 0) + 1;
          return counts;
        }, {});
        console.info('[blogger-sync-inventory]', JSON.stringify({
          blogId: String(blog.id),
          postsSeen: posts.length,
          postsWithUrl,
          postsWithoutUrl,
          postStatuses
        }));
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const activeLock = await client.query(
            `SELECT id FROM blogs
             WHERE id=$1 AND user_id=$2${allowInactive ? '' : ' AND is_active=TRUE'}
             FOR SHARE`,
            [blog.id, userId]
          );
          if (!activeLock.rowCount) throw new Error('active_blogger_changed_during_sync');
          const postIds = [];
          for (const post of posts) {
            postIds.push(String(post.blogger_post_id));
            const html = post.content_html || '';
            await client.query(
              `INSERT INTO posts(
                 user_id, blog_id, blogger_post_id, title, url,
                 content_html, content_text, labels, updated_at,
                 published_at, first_seen_at, last_seen_at,
                 missing_at, availability_status, content_hash
               ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now(),now(),NULL,'available',$11)
               ON CONFLICT(user_id, blog_id, blogger_post_id)
               DO UPDATE SET
                 title=EXCLUDED.title, url=EXCLUDED.url,
                 content_html=EXCLUDED.content_html,
                 content_text=EXCLUDED.content_text,
                 labels=EXCLUDED.labels, updated_at=EXCLUDED.updated_at,
                 published_at=COALESCE(EXCLUDED.published_at,posts.published_at),
                 last_seen_at=now(), missing_at=NULL,
                 availability_status='available',
                 content_hash=EXCLUDED.content_hash
               WHERE posts.content_hash IS DISTINCT FROM EXCLUDED.content_hash
                  OR posts.availability_status <> 'available'
                  OR posts.url IS DISTINCT FROM EXCLUDED.url
                  OR posts.title IS DISTINCT FROM EXCLUDED.title
                  OR posts.updated_at IS DISTINCT FROM EXCLUDED.updated_at
                  OR posts.labels IS DISTINCT FROM EXCLUDED.labels`,
              [userId, blog.id, post.blogger_post_id, post.title || '',
                post.url || '', html, stripHtml(html), post.labels || [],
                toDate(post.updated_at), toDate(post.published_at), digest(html)]
            );
          }

          const pageIds = [];
          const contentMismatchPageIds = [];
          for (const page of pages) {
            pageIds.push(String(page.blogger_page_id));
            const html = page.content_html || '';
            const contentMismatch = isStaticPageHomepagePayload({ url: page.url }, html);
            if (contentMismatch) contentMismatchPageIds.push(String(page.blogger_page_id));
            const safeHtml = contentMismatch ? '' : html;
            await client.query(
              `INSERT INTO pages(
                 user_id, blog_id, blogger_page_id, title, url,
                 content_html, content_text, updated_at,
                 first_seen_at, last_seen_at, missing_at,
                 availability_status, content_hash
               ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now(),now(),NULL,$10,$9)
               ON CONFLICT(user_id, blog_id, blogger_page_id)
               DO UPDATE SET
                 title=EXCLUDED.title, url=EXCLUDED.url,
                 content_html=CASE WHEN EXCLUDED.availability_status='content_mismatch' THEN pages.content_html ELSE EXCLUDED.content_html END,
                 content_text=CASE WHEN EXCLUDED.availability_status='content_mismatch' THEN pages.content_text ELSE EXCLUDED.content_text END,
                 updated_at=CASE WHEN EXCLUDED.availability_status='content_mismatch' THEN pages.updated_at ELSE EXCLUDED.updated_at END,
                 last_seen_at=now(), missing_at=NULL,
                 availability_status=EXCLUDED.availability_status,
                 content_hash=CASE WHEN EXCLUDED.availability_status='content_mismatch' THEN pages.content_hash ELSE EXCLUDED.content_hash END
               WHERE pages.content_hash IS DISTINCT FROM EXCLUDED.content_hash
                  OR pages.availability_status <> 'available'
                  OR pages.url IS DISTINCT FROM EXCLUDED.url
                  OR pages.title IS DISTINCT FROM EXCLUDED.title
                  OR pages.updated_at IS DISTINCT FROM EXCLUDED.updated_at`,
              [userId, blog.id, page.blogger_page_id, page.title || '',
                page.url || '', safeHtml, stripHtml(safeHtml), toDate(page.updated_at), digest(safeHtml),
                contentMismatch ? 'content_mismatch' : 'available']
            );
          }

          await client.query(
            `UPDATE posts SET last_seen_at=now(), missing_at=NULL, availability_status='available'
             WHERE user_id=$1 AND blog_id=$2 AND blogger_post_id = ANY($3::text[])`,
            [userId, blog.id, postIds]
          );
          await client.query(
            `UPDATE pages SET last_seen_at=now(), missing_at=NULL,
               availability_status=CASE WHEN availability_status='content_mismatch' THEN availability_status ELSE 'available' END
             WHERE user_id=$1 AND blog_id=$2 AND blogger_page_id = ANY($3::text[])`,
            [userId, blog.id, pageIds]
          );
          await client.query(
            `UPDATE posts SET availability_status='missing', missing_at=COALESCE(missing_at,now())
             WHERE user_id=$1 AND blog_id=$2 AND NOT (blogger_post_id = ANY($3::text[]))`,
            [userId, blog.id, postIds]
          );
          await client.query(
            `UPDATE pages SET availability_status='missing', missing_at=COALESCE(missing_at,now())
             WHERE user_id=$1 AND blog_id=$2 AND NOT (blogger_page_id = ANY($3::text[]))`,
            [userId, blog.id, pageIds]
          );

          await client.query(
            `UPDATE blogs SET synced_at=now(), last_successful_sync_at=now(),
               sync_status='success', last_sync_error=NULL,
               last_sync_posts_count=$1, last_sync_pages_count=$2
             WHERE id=$3 AND user_id=$4`,
            [posts.length, pages.length, blog.id, userId]
          );
          await client.query(
            `UPDATE sync_runs SET status='success', finished_at=now(),
               posts_seen=$1, pages_seen=$2 WHERE id=$3 AND user_id=$4`,
            [posts.length, pages.length, runId, userId]
          );
          await client.query('COMMIT');
          results.push({ blog_id: blog.id, name: blog.name, status: 'success',
            posts_seen: posts.length, posts_with_url: postsWithUrl,
            posts_without_url: postsWithoutUrl, post_statuses: postStatuses,
            pages_seen: pages.length,
            content_mismatch_pages: contentMismatchPageIds.length });
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      } catch (error) {
        const message = sanitizeSyncError(error);
        await query(
          `UPDATE blogs SET sync_status='error', last_sync_error=$1
           WHERE id=$2 AND user_id=$3`,
          [message, blog.id, userId]
        );
        await query(
          `UPDATE sync_runs SET status='error', finished_at=now(),
             error_message=$1 WHERE id=$2 AND user_id=$3`,
          [message, runId, userId]
        );
        results.push({ blog_id: blog.id, name: blog.name, status: 'error', error: message });
      }
    }

    return {
      total_blogs: remoteBlogs.length,
      // "discovered_blogs" means the blogs eligible for this account's plan;
      // "available_blogs" reports the full Google account inventory.
      discovered_blogs: remoteBlogs.length,
      available_blogs: discoveredBlogs.length,
      skipped_blogs: skippedBlogs,
      successful_blogs: results.filter(item => item.status === 'success').length,
      failed_blogs: results.filter(item => item.status === 'error').length,
      results
    };
  }

  return {
    syncAllBlogs,
    syncBlog(userId, bloggerBlogId, options = {}) {
      return syncAllBlogs(userId, bloggerBlogId, options);
    }
  };
}
