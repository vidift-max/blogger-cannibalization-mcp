-- Persist one active Blogger per customer without deleting existing catalogs.
-- Existing customers with exactly one connected blog are selected automatically.
-- Customers with multiple blogs must choose explicitly; no arbitrary selection is made.
ALTER TABLE blogs
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;

WITH single_blog_users AS (
  SELECT user_id, MIN(id) AS blog_id
  FROM blogs
  GROUP BY user_id
  HAVING COUNT(*) = 1
)
UPDATE blogs b
SET is_active = TRUE
FROM single_blog_users s
WHERE b.user_id = s.user_id
  AND b.id = s.blog_id
  AND NOT EXISTS (
    SELECT 1 FROM blogs already_active
    WHERE already_active.user_id = b.user_id
      AND already_active.is_active = TRUE
  );

CREATE UNIQUE INDEX IF NOT EXISTS blogs_one_active_per_user_idx
  ON blogs(user_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS blogs_active_sync_idx
  ON blogs(user_id, synced_at)
  WHERE is_active = TRUE;
