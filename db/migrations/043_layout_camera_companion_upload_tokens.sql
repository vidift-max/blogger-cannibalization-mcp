-- A deep-link carries only a short-lived, single-use handoff code.
-- The native app exchanges it over HTTPS for a scoped bearer token; the bearer
-- token is never placed in the deep-link URL or persisted in browser storage.
CREATE TABLE IF NOT EXISTS guided_layout_capture_companion_tokens (
  handoff_code_hash CHAR(64) PRIMARY KEY
    CHECK (handoff_code_hash ~ '^[a-f0-9]{64}$'),
  token_hash CHAR(64) UNIQUE
    CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$'),
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  capture_run_id UUID NOT NULL,
  architecture_fingerprint CHAR(64) NOT NULL
    CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
  mission_payload JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(mission_payload) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  handoff_expires_at TIMESTAMPTZ NOT NULL,
  exchanged_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT guided_layout_capture_companion_tokens_blog_user_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS guided_layout_capture_companion_tokens_expiry_idx
  ON guided_layout_capture_companion_tokens(expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS guided_layout_capture_companion_tokens_run_idx
  ON guided_layout_capture_companion_tokens(user_id,blog_id,capture_run_id)
  WHERE revoked_at IS NULL;
