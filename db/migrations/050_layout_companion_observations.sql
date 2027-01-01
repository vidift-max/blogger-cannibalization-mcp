-- Persist sanitized, read-only DOM observations from an authenticated companion run.
-- This migration is intentionally not applied automatically.
CREATE TABLE IF NOT EXISTS guided_layout_capture_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  capture_run_id UUID NOT NULL,
  architecture_fingerprint CHAR(64) NOT NULL
    CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  observation JSONB NOT NULL
    CHECK (jsonb_typeof(observation) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT guided_layout_capture_observations_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT guided_layout_capture_observations_run_owner_fk
    FOREIGN KEY (capture_run_id,user_id,blog_id)
    REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_observations_run_idx
  ON guided_layout_capture_observations
  (user_id,blog_id,capture_run_id,created_at DESC);

COMMENT ON TABLE guided_layout_capture_observations IS
  'Tenant-scoped sanitized read-only DOM observations from an explicitly authorized Layout companion run.';
