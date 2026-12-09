-- Preserve generated HTML and optional per-draft CSS/JavaScript as separate assets.
-- CSS and JavaScript are stored as inert source; they are never executed by the preview
-- and are never sent to Claude as part of the editorial brief.
ALTER TABLE editorial_drafts
  ADD COLUMN IF NOT EXISTS custom_css TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS custom_js TEXT NOT NULL DEFAULT '';

-- Immutable snapshots make each saved revision recoverable.
CREATE TABLE IF NOT EXISTS editorial_draft_versions (
  id BIGSERIAL PRIMARY KEY,
  draft_id BIGINT NOT NULL REFERENCES editorial_drafts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (draft_id, version_no)
);

CREATE INDEX IF NOT EXISTS editorial_draft_versions_user_idx
  ON editorial_draft_versions(user_id, draft_id, version_no DESC);
