-- Remote pause/resume/stop state for the read-only Layout Camera companion.
-- This migration is intentionally not applied automatically.
CREATE TABLE IF NOT EXISTS guided_layout_capture_companion_controls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  capture_run_id UUID NOT NULL,
  state TEXT NOT NULL DEFAULT 'running'
    CHECK (state IN ('running', 'paused', 'stopped')),
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT guided_layout_capture_companion_controls_blog_user_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  UNIQUE (user_id, blog_id, capture_run_id)
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_companion_controls_run_idx
  ON guided_layout_capture_companion_controls (capture_run_id, updated_at DESC);

COMMENT ON TABLE guided_layout_capture_companion_controls IS
  'Latest owner-issued remote control state for one companion capture run; stopped is terminal.';
