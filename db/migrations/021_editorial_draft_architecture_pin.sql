-- Pin the exact reusable HTML architecture used to render each private draft.
ALTER TABLE editorial_drafts
  ADD COLUMN IF NOT EXISTS html_architecture_version_id BIGINT
    REFERENCES editorial_html_architecture_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS editorial_drafts_html_architecture_version_idx
  ON editorial_drafts(user_id, html_architecture_version_id);
