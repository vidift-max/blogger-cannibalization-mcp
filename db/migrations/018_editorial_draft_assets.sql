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

-- Preserve a baseline revision for drafts that existed before this migration.
INSERT INTO editorial_draft_versions(draft_id,user_id,version_no,snapshot)
SELECT d.id,d.user_id,1,jsonb_build_object(
  'content_type',d.content_type,'title',d.title,'slug_suggestion',d.slug_suggestion,
  'meta_description',d.meta_description,'excerpt',d.excerpt,
  'content_json',d.content_json,'rendered_html',d.rendered_html,
  'custom_css',d.custom_css,'custom_js',d.custom_js,
  'sources',d.sources,'internal_link_suggestions',d.internal_link_suggestions,
  'editorial_notes',d.editorial_notes
)
FROM editorial_drafts d
WHERE NOT EXISTS (
  SELECT 1 FROM editorial_draft_versions v WHERE v.draft_id=d.id
);
