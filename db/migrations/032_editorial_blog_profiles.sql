-- Per-tenant, per-selected-Blogger editorial profile shared by specialized analyzers.
-- Inference is stored separately from user-confirmed fields so rescans never overwrite corrections.
CREATE TABLE IF NOT EXISTS editorial_blog_profiles (
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  detected_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  confirmed_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_fingerprint CHAR(64),
  scan_status TEXT NOT NULL DEFAULT 'not_scanned'
    CHECK (scan_status IN ('not_scanned','scanning','ready','partial','failed')),
  confidence NUMERIC(5,4) NOT NULL DEFAULT 0
    CHECK (confidence >= 0 AND confidence <= 1),
  scanned_documents INTEGER NOT NULL DEFAULT 0
    CHECK (scanned_documents >= 0),
  last_scanned_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blog_id),
  CONSTRAINT editorial_blog_profiles_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS editorial_blog_profiles_status_idx
  ON editorial_blog_profiles(user_id,scan_status,updated_at DESC);
