-- Durable reservations make capture quotas atomic across app instances.
-- This migration is intentionally separate and is never applied on service startup.
CREATE TABLE IF NOT EXISTS guided_layout_capture_reservations (
  upload_id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
  mission_title TEXT NOT NULL CHECK (char_length(mission_title) BETWEEN 1 AND 180),
  capture_order SMALLINT NOT NULL CHECK (capture_order BETWEEN 1 AND 6),
  object_key TEXT NOT NULL UNIQUE CHECK (object_key = 'users/' || user_id::text || '/blogs/' || blog_id::text || '/layout-captures/' || upload_id::text || '.webp'),
  byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT guided_layout_capture_reservations_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT guided_layout_capture_reservations_no_duplicate_hash
    UNIQUE (user_id,blog_id,sha256),
  CONSTRAINT guided_layout_capture_reservations_mission_order_unique
    UNIQUE (user_id,blog_id,mission_id,capture_order)
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_reservations_user_created_idx
  ON guided_layout_capture_reservations(user_id,created_at);

CREATE INDEX IF NOT EXISTS guided_layout_capture_reservations_blog_created_idx
  ON guided_layout_capture_reservations(user_id,blog_id,created_at);
