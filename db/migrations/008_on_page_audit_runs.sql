-- Store the latest on-page SEO audit history per blog; content remains read-only.
CREATE TABLE IF NOT EXISTS on_page_audit_runs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  report JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS on_page_audit_runs_blog_time_idx
  ON on_page_audit_runs(user_id,blog_id,id DESC);
