-- Short-lived browser-bound OAuth authorization requests awaiting explicit consent.
-- Additive only. Do not apply to production without a separate approval checkpoint.
-- The transaction secret and browser session identifier are stored only as SHA-256 hashes.
CREATE TABLE IF NOT EXISTS editorial_mcp_authorization_requests (
  transaction_hash CHAR(64) PRIMARY KEY
    CHECK (transaction_hash ~ '^[a-f0-9]{64}$'),
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  session_hash CHAR(64) NOT NULL
    CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  client_id TEXT NOT NULL REFERENCES editorial_mcp_clients(client_id) ON DELETE CASCADE,
  blog_id BIGINT,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL CHECK (code_challenge_method = 'S256'),
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  state TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_mcp_request_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE,
  CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
  CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
  CHECK (char_length(scope) BETWEEN 1 AND 500),
  CHECK (char_length(resource) BETWEEN 1 AND 2048),
  CHECK (state IS NULL OR char_length(state) <= 1024)
);

CREATE INDEX IF NOT EXISTS editorial_mcp_requests_user_expiry_idx
  ON editorial_mcp_authorization_requests(user_id, expires_at);
CREATE INDEX IF NOT EXISTS editorial_mcp_requests_expiry_idx
  ON editorial_mcp_authorization_requests(expires_at);
CREATE INDEX IF NOT EXISTS editorial_mcp_requests_client_idx
  ON editorial_mcp_authorization_requests(client_id, created_at DESC);
