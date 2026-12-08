-- Protected, reversible proposals for Blogger Pages (separate from post_backups).
-- Historical page content is never silently re-hashed or marked verified.
CREATE TABLE IF NOT EXISTS page_backups (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  page_id BIGINT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  previous_html TEXT NOT NULL,
  proposed_html TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','applying','applied','restoring','restored','rejected','verification_failed')),
  previous_html_sha256 TEXT NOT NULL CHECK (previous_html_sha256 ~ '^[a-f0-9]{64}$'),
  proposed_html_sha256 TEXT NOT NULL CHECK (proposed_html_sha256 ~ '^[a-f0-9]{64}$'),
  integrity_version SMALLINT NOT NULL DEFAULT 1 CHECK (integrity_version=1),
  integrity_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at TIMESTAMPTZ,
  restored_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS page_backups_user_page_idx ON page_backups(user_id,page_id,id DESC);
CREATE INDEX IF NOT EXISTS page_backups_in_flight_idx ON page_backups(user_id,status)
  WHERE status IN ('applying','restoring');
