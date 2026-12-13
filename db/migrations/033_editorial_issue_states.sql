-- Verified lifecycle for editorial audit findings, isolated by user and active Blogger.
CREATE TABLE IF NOT EXISTS editorial_issue_states (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('article','page')),
  document_id TEXT NOT NULL,
  document_url TEXT NOT NULL DEFAULT '',
  issue_code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'editorial_audit',
  title TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'low',
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','resolved')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_fingerprint CHAR(64),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id,blog_id,document_type,document_id,issue_code,source),
  CONSTRAINT editorial_issue_states_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS editorial_issue_states_lookup_idx
  ON editorial_issue_states(user_id,blog_id,state,updated_at DESC);
CREATE INDEX IF NOT EXISTS editorial_issue_states_document_idx
  ON editorial_issue_states(user_id,blog_id,document_type,document_id,state);
