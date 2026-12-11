-- Versioned, account-wide HTML structure reference. Never store the pasted source HTML or editorial text.
CREATE TABLE IF NOT EXISTS editorial_html_architecture_versions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  content_type TEXT NOT NULL CHECK (content_type IN ('article','page','both')),
  structure JSONB NOT NULL,
  inventory JSONB NOT NULL DEFAULT '{}'::jsonb,
  structure_sha256 CHAR(64) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, version_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_html_architecture_one_active_per_user
  ON editorial_html_architecture_versions(user_id) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS editorial_html_architecture_history_idx
  ON editorial_html_architecture_versions(user_id, version_no DESC);
