-- Private, tenant-scoped screenshots and mission evidence for guided Blogger Layout review.
-- This migration is not applied automatically. Production activation requires a separate approval.
CREATE TABLE IF NOT EXISTS guided_layout_captures (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
  mission_title TEXT NOT NULL CHECK (char_length(mission_title) BETWEEN 1 AND 180),
  capture_order SMALLINT NOT NULL CHECK (capture_order BETWEEN 1 AND 6),
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type = 'image/webp'),
  byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  width INTEGER NOT NULL CHECK (width BETWEEN 800 AND 1920),
  height INTEGER NOT NULL CHECK (height BETWEEN 450 AND 1920),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','deleting')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT guided_layout_captures_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT guided_layout_captures_no_duplicate_hash
    UNIQUE (user_id,blog_id,sha256),
  CONSTRAINT guided_layout_captures_mission_order_unique
    UNIQUE (user_id,blog_id,mission_id,capture_order)
);

CREATE INDEX IF NOT EXISTS guided_layout_captures_blog_history_idx
  ON guided_layout_captures(user_id,blog_id,created_at DESC)
  WHERE status='ready';

CREATE INDEX IF NOT EXISTS guided_layout_captures_mission_idx
  ON guided_layout_captures(user_id,blog_id,mission_id,capture_order)
  WHERE status='ready';

CREATE TABLE IF NOT EXISTS guided_layout_mission_progress (
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
  architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence)='object'),
  next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index BETWEEN 0 AND 30),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,blog_id,mission_id),
  CONSTRAINT guided_layout_progress_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS guided_layout_progress_blog_idx
  ON guided_layout_mission_progress(user_id,blog_id,updated_at DESC);
