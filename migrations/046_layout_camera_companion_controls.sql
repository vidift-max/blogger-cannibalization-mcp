-- Remote pause/resume/stop state for the read-only Layout Camera companion.
-- This migration is intentionally not applied automatically.
CREATE TABLE IF NOT EXISTS guided_layout_capture_companion_controls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL,
  blog_id bigint NOT NULL,
  capture_run_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'running'
    CHECK (state IN ('running', 'paused', 'stopped')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, blog_id, capture_run_id)
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_companion_controls_run_idx
  ON guided_layout_capture_companion_controls (capture_run_id, updated_at DESC);

COMMENT ON TABLE guided_layout_capture_companion_controls IS
  'Latest owner-issued remote control state for one companion capture run; stopped is terminal.';
