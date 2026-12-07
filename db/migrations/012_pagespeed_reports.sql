-- Stores normalized, read-only PageSpeed reports. No Blogger content or theme is changed.
CREATE TABLE IF NOT EXISTS pagespeed_reports (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('mobile', 'desktop')),
  report JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pagespeed_reports_blog_url_time_idx
  ON pagespeed_reports(user_id, blog_id, url, created_at DESC);
