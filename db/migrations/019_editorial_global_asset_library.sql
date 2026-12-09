-- One account-wide editorial asset library shared by all connected Blogger blogs.
-- Versions are immutable; exactly one version may be active per user.
CREATE TABLE IF NOT EXISTS editorial_asset_library_versions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  css TEXT NOT NULL DEFAULT '',
  js TEXT NOT NULL DEFAULT '',
  design_tokens JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, version_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS editorial_asset_library_one_active_per_user
  ON editorial_asset_library_versions(user_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS editorial_asset_library_history_idx
  ON editorial_asset_library_versions(user_id, version_no DESC);

ALTER TABLE editorial_drafts
  ADD COLUMN IF NOT EXISTS asset_library_version_id BIGINT
  REFERENCES editorial_asset_library_versions(id) ON DELETE SET NULL;
