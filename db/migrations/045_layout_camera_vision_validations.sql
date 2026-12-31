-- Store the visual validator's decision separately from the user's confirmation.
-- This table is private, tenant-scoped, and never changes Blogger content.
CREATE TABLE IF NOT EXISTS guided_layout_capture_mission_validations (
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  capture_run_id UUID NOT NULL,
  mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
  architecture_fingerprint CHAR(64) NOT NULL
    CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('approved', 'needs_more_captures')),
  result JSONB NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  validated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blog_id, capture_run_id, mission_id),
  CONSTRAINT guided_layout_capture_mission_validations_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE,
  CONSTRAINT guided_layout_capture_mission_validations_run_owner_fk
    FOREIGN KEY (capture_run_id, user_id, blog_id)
    REFERENCES guided_layout_capture_runs(id, user_id, blog_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_mission_validations_run_idx
  ON guided_layout_capture_mission_validations(user_id, blog_id, capture_run_id, status);
