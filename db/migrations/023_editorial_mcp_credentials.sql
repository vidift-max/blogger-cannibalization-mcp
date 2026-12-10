-- Per-customer credentials for the read-only editorial MCP.
-- Only SHA-256 hashes are stored; plaintext tokens are returned once at creation.
CREATE TABLE IF NOT EXISTS editorial_mcp_credentials (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  scopes TEXT[] NOT NULL DEFAULT ARRAY['editorial:read']::text[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS editorial_mcp_credentials_user_active_idx
  ON editorial_mcp_credentials(user_id,created_at DESC)
  WHERE revoked_at IS NULL;
