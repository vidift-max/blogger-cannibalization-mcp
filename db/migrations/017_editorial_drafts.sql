-- Private editorial drafts created from validated Claude responses.
-- No Blogger API calls or public content changes are performed by this table.
CREATE TABLE IF NOT EXISTS editorial_drafts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE RESTRICT,
  content_type TEXT NOT NULL CHECK (content_type IN ('article','page')),
  title TEXT NOT NULL,
  slug_suggestion TEXT NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  content_json JSONB NOT NULL,
  rendered_html TEXT NOT NULL,
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  internal_link_suggestions JSONB NOT NULL DEFAULT '[]'::jsonb,
  editorial_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS editorial_drafts_user_updated_idx
  ON editorial_drafts(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS editorial_drafts_blog_idx
  ON editorial_drafts(user_id, blog_id, content_type);
