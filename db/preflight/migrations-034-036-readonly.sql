-- READ-ONLY PREFLIGHT for migrations 034, 035 and 036.
-- Run this only against the isolated Neon restore branch first.
-- Every statement below is SELECT-only. It does not create, update or delete data.

WITH required_tables(table_name) AS (
  VALUES
    ('app_users'), ('blogs'), ('posts'), ('pages'),
    ('post_backups'), ('page_backups'), ('correction_batches'),
    ('correction_batch_items'), ('analysis_runs'), ('sync_runs'),
    ('indexing_remediation_actions'), ('ga4_pageview_cache'),
    ('search_console_inspections'), ('on_page_audit_runs'),
    ('search_console_redirect_diagnostics'), ('indexing_recovery_settings'),
    ('indexing_recovery_runs'), ('pagespeed_reports'), ('pagespeed_batches'),
    ('pagespeed_batch_items'), ('editorial_research_sessions'),
    ('editorial_drafts'), ('editorial_draft_versions'),
    ('editorial_asset_library_versions'), ('editorial_html_architecture_versions'),
    ('oauth_tokens'), ('user_sessions')
)
SELECT
  table_name,
  to_regclass('public.' || quote_ident(table_name)) IS NOT NULL AS exists
FROM required_tables
ORDER BY table_name;

-- Migration 034 backfills ownership on correction_batch_items from its batch.
-- A missing batch, a post owned by another user/blog, or a proposal mismatch
-- causes the migration to abort. These SELECTs expose those blockers first.
SELECT
  'correction_batch_items_without_batch' AS check_name,
  COUNT(*)::bigint AS affected_rows
FROM correction_batch_items item
LEFT JOIN correction_batches batch ON batch.id = item.batch_id
WHERE batch.id IS NULL;

SELECT
  'correction_batch_items_post_owner_mismatch' AS check_name,
  COUNT(*)::bigint AS affected_rows
FROM correction_batch_items item
JOIN correction_batches batch ON batch.id = item.batch_id
JOIN posts post ON post.id = item.post_id
WHERE post.user_id <> batch.user_id
   OR post.blog_id <> batch.blog_id;

SELECT
  'correction_batch_items_without_post' AS check_name,
  COUNT(*)::bigint AS affected_rows
FROM correction_batch_items item
LEFT JOIN posts post ON post.id = item.post_id
WHERE post.id IS NULL;

SELECT
  'correction_batch_items_proposal_owner_mismatch' AS check_name,
  COUNT(*)::bigint AS affected_rows
FROM correction_batch_items item
JOIN correction_batches batch ON batch.id = item.batch_id
LEFT JOIN post_backups proposal ON proposal.id = item.proposal_id
WHERE item.proposal_id IS NOT NULL
  AND (
    proposal.id IS NULL
    OR proposal.user_id <> batch.user_id
    OR proposal.post_id <> item.post_id
  );

-- Inventory from the restored application database.
-- IMPORTANT: posts is the application's internal table, not the authoritative
-- Blogger API catalog. Its row count is not directly comparable with the
-- exported Blogger article count. Compare by blog/user and verify remote
-- completeness through a completed Blogger API pagination run.
SELECT
  blog.id AS local_blog_id,
  blog.user_id,
  blog.name,
  blog.blogger_blog_id,
  (SELECT COUNT(*) FROM posts post WHERE post.blog_id = blog.id AND post.user_id = blog.user_id)::bigint AS local_post_rows,
  (SELECT COUNT(*) FROM pages page WHERE page.blog_id = blog.id AND page.user_id = blog.user_id)::bigint AS local_page_rows
FROM blogs blog
ORDER BY blog.user_id, blog.id;

-- Migration 035 prerequisites: the composite owner key must be unique.
SELECT
  'blogs_id_user_id_duplicate_keys' AS check_name,
  COUNT(*)::bigint AS duplicate_groups
FROM (
  SELECT id, user_id
  FROM blogs
  GROUP BY id, user_id
  HAVING COUNT(*) > 1
) duplicates;

-- Migration 036 prerequisite inventory: OAuth users must exist before any
-- pending states are inserted. No pending states are inserted by this script.
SELECT
  COUNT(*)::bigint AS oauth_users_without_app_user
FROM oauth_tokens token
LEFT JOIN app_users app_user ON app_user.id = token.user_id
WHERE app_user.id IS NULL;
