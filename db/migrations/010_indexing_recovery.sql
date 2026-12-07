-- Persistent, tenant-scoped settings and reports for safe indexing / AdSense readiness monitoring.
-- This migration does not modify Blogger content, ads, URLs, or Google account settings.
CREATE TABLE IF NOT EXISTS indexing_recovery_settings (
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  automatic_recovery_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  adsense_monitoring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  adsense_safe_mode BOOLEAN NOT NULL DEFAULT TRUE,
  interval_hours SMALLINT NOT NULL DEFAULT 24 CHECK (interval_hours IN (24, 48, 72)),
  last_run_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blog_id)
);
CREATE TABLE IF NOT EXISTS indexing_recovery_runs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  report JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS indexing_recovery_runs_blog_time_idx
  ON indexing_recovery_runs(user_id, blog_id, created_at DESC);
