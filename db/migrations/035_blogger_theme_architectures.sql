CREATE TABLE IF NOT EXISTS blogger_theme_architectures (
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL DEFAULT 'tema.xml',
  encrypted_xml TEXT NOT NULL,
  source_sha256 CHAR(64) NOT NULL,
  parser_version TEXT NOT NULL DEFAULT '1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blog_id),
  CONSTRAINT blogger_theme_architectures_source_name_length
    CHECK (char_length(source_name) BETWEEN 1 AND 255),
  CONSTRAINT blogger_theme_architectures_sha256_format
    CHECK (source_sha256 ~ '^[a-f0-9]{64}$')
);

CREATE INDEX IF NOT EXISTS blogger_theme_architectures_blog_updated_idx
  ON blogger_theme_architectures (blog_id, updated_at DESC);

COMMENT ON TABLE blogger_theme_architectures IS
  'Encrypted Blogger theme XML snapshots, isolated by user and selected blog.';
