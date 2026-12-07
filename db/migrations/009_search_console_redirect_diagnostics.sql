-- Persist live HTTP redirect verification separately from Google's historical URL Inspection snapshot.
-- This table is diagnostic-only and never changes Blogger content or redirects.
CREATE TABLE IF NOT EXISTS search_console_redirect_diagnostics (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  classification TEXT NOT NULL,
  status_code INTEGER,
  final_url TEXT,
  chain JSONB NOT NULL DEFAULT '[]'::jsonb,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(blog_id, url)
);
CREATE INDEX IF NOT EXISTS search_console_redirect_diagnostics_blog_time_idx
  ON search_console_redirect_diagnostics(user_id, blog_id, checked_at DESC);
