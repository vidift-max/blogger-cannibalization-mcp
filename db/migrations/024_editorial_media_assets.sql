-- Durable editorial image assets. This migration is intentionally not applied
-- automatically; production DB changes require a separate approval checkpoint.
-- A draft may be null during initial upload, then attached after draft creation.
CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_editorial_media_uidx
  ON blogs(id, user_id);

CREATE UNIQUE INDEX IF NOT EXISTS editorial_drafts_id_user_blog_media_uidx
  ON editorial_drafts(id, user_id, blog_id);

CREATE TABLE IF NOT EXISTS editorial_media_assets (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  draft_id BIGINT,
  slot TEXT NOT NULL CHECK (slot IN ('hero','inline')),
  object_key TEXT NOT NULL UNIQUE,
  public_url TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  width INTEGER NOT NULL CHECK (width > 0 AND width <= 20000),
  height INTEGER NOT NULL CHECK (height > 0 AND height <= 20000),
  alt_text TEXT NOT NULL CHECK (char_length(alt_text) <= 500),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('pending','ready','deleting','failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_media_assets_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE,
  CONSTRAINT editorial_media_assets_draft_owner_fk
    FOREIGN KEY (draft_id, user_id, blog_id)
    REFERENCES editorial_drafts(id, user_id, blog_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS editorial_media_assets_owner_blog_idx
  ON editorial_media_assets(user_id, blog_id, created_at DESC);

CREATE INDEX IF NOT EXISTS editorial_media_assets_draft_slot_idx
  ON editorial_media_assets(draft_id, slot, created_at DESC)
  WHERE status = 'ready';

CREATE INDEX IF NOT EXISTS editorial_media_assets_owner_quota_idx
  ON editorial_media_assets(user_id, status, byte_size);
