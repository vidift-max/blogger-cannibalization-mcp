-- Short-lived bearer grants let the native companion upload screenshots
-- to exactly one authenticated user's selected blog and active capture run.
CREATE TABLE IF NOT EXISTS guided_layout_capture_companion_tokens (
  token_hash CHAR(64) PRIMARY KEY
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  capture_run_id UUID NOT NULL,
  architecture_fingerprint CHAR(64) NOT NULL
    CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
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
),
  mission_payload JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(mission_payload) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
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
