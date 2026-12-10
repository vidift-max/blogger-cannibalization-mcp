-- Persist one active Blogger per customer without deleting existing catalogs.
-- Every customer must explicitly choose a blog; no arbitrary selection is made.
ALTER TABLE blogs
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;

-- No blog is auto-selected, even for accounts with a single blog.
-- Every customer must explicitly choose the Blogger they want to work with.

CREATE UNIQUE INDEX IF NOT EXISTS blogs_one_active_per_user_idx
  ON blogs(user_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS blogs_active_sync_idx
  ON blogs(user_id, synced_at)
  WHERE is_active = TRUE;
