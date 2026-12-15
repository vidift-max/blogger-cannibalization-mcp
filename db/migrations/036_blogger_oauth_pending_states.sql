CREATE TABLE IF NOT EXISTS oauth_pending_states (
  state_hash CHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  session_hash CHAR(64) NOT NULL,
  purpose TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT oauth_pending_states_hash_format CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT oauth_pending_states_session_hash_format CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT oauth_pending_states_purpose CHECK (purpose IN ('blogger_write'))
);

CREATE INDEX IF NOT EXISTS oauth_pending_states_expiry_idx
  ON oauth_pending_states (expires_at)
  WHERE consumed_at IS NULL;

COMMENT ON TABLE oauth_pending_states IS
  'One-time, expiring, session-bound OAuth state records for incremental Google permissions.';
