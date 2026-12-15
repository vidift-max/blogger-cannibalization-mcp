CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_theme_uidx ON blogs(id,user_id);

CREATE TABLE IF NOT EXISTS blogger_theme_architectures (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  source_name TEXT NOT NULL DEFAULT 'tema.xml',
  encrypted_xml TEXT NOT NULL,
  source_sha256 CHAR(64) NOT NULL,
  parser_version TEXT NOT NULL DEFAULT '1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT blogger_theme_architectures_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT blogger_theme_architectures_source_name_length
    CHECK (char_length(source_name) BETWEEN 1 AND 255),
  CONSTRAINT blogger_theme_architectures_sha256_format
    CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT blogger_theme_architectures_tenant_version_unique
    UNIQUE (user_id, blog_id, source_sha256)
);

CREATE INDEX IF NOT EXISTS blogger_theme_architectures_latest_idx
  ON blogger_theme_architectures (user_id, blog_id, created_at DESC, id DESC);

COMMENT ON TABLE blogger_theme_architectures IS
  'Encrypted, versioned Blogger theme XML snapshots, isolated by user and blog.';
