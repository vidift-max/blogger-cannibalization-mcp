-- Reconcile catalog schema when an earlier migration was recorded but only
-- partially applied (for example after a legacy import or interrupted restore).
-- Every operation is additive/idempotent; existing rows and content are preserved.

ALTER TABLE blogs
  ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'never',
  ADD COLUMN IF NOT EXISTS sync_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_error TEXT,
  ADD COLUMN IF NOT EXISTS sync_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_successful_sync_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_posts_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_sync_pages_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS missing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available',
  ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE TABLE IF NOT EXISTS pages (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  blogger_page_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  content_html TEXT NOT NULL DEFAULT '',
  content_text TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  missing_at TIMESTAMPTZ,
  availability_status TEXT NOT NULL DEFAULT 'available',
  content_hash TEXT,
  UNIQUE(user_id, blog_id, blogger_page_id)
);

ALTER TABLE pages
  ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS missing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available',
  ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE TABLE IF NOT EXISTS sync_runs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT REFERENCES blogs(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'running',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  posts_seen INTEGER NOT NULL DEFAULT 0,
  pages_seen INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

ALTER TABLE sync_runs
  ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES app_users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS blog_id BIGINT REFERENCES blogs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'running',
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS posts_seen INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pages_seen INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_message TEXT;

CREATE INDEX IF NOT EXISTS pages_user_blog_idx ON pages(user_id, blog_id);
CREATE INDEX IF NOT EXISTS posts_catalog_lookup_idx ON posts(user_id, blog_id, availability_status);
CREATE INDEX IF NOT EXISTS pages_catalog_lookup_idx ON pages(user_id, blog_id, availability_status);
CREATE INDEX IF NOT EXISTS sync_runs_user_started_idx ON sync_runs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS sync_runs_blog_started_idx ON sync_runs(blog_id, started_at DESC);
