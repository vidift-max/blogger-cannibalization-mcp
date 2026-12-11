-- Per-user, per-client OAuth grants for the read-only editorial MCP.
-- Additive only. Do not apply to production without a separate approval checkpoint.
-- Access tokens and authorization codes are stored as SHA-256 hashes, never plaintext.
CREATE TABLE IF NOT EXISTS editorial_mcp_user_settings (
  user_id BIGINT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  external_connections_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS editorial_mcp_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  client_uri TEXT,
  redirect_uris TEXT[] NOT NULL DEFAULT '{}',
  registration_source TEXT NOT NULL DEFAULT 'metadata'
    CHECK (registration_source IN ('metadata','dynamic','pre_registered')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (char_length(client_id) BETWEEN 1 AND 2048),
  CHECK (char_length(client_name) BETWEEN 1 AND 200)
);

CREATE TABLE IF NOT EXISTS editorial_mcp_authorization_codes (
  code_hash CHAR(64) PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES editorial_mcp_clients(client_id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL CHECK (code_challenge_method = 'S256'),
  scope TEXT NOT NULL DEFAULT 'editorial:catalog:read editorial:sync:read',
  resource TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_mcp_code_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE,
  CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
  CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
  CHECK (char_length(resource) BETWEEN 1 AND 2048)
);
CREATE INDEX IF NOT EXISTS editorial_mcp_codes_expiry_idx
  ON editorial_mcp_authorization_codes(expires_at);

CREATE TABLE IF NOT EXISTS editorial_mcp_refresh_tokens (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  family_id UUID NOT NULL,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES editorial_mcp_clients(client_id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_mcp_refresh_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS editorial_mcp_refresh_family_idx
  ON editorial_mcp_refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS editorial_mcp_refresh_owner_client_idx
  ON editorial_mcp_refresh_tokens(user_id, client_id, expires_at);

CREATE TABLE IF NOT EXISTS editorial_mcp_access_tokens (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}
  client_id TEXT NOT NULL REFERENCES editorial_mcp_clients(client_id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_mcp_access_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS editorial_mcp_access_owner_client_idx
  ON editorial_mcp_access_tokens(user_id, client_id, expires_at);
CREATE INDEX IF NOT EXISTS editorial_mcp_access_expiry_idx
  ON editorial_mcp_access_tokens(expires_at);

CREATE INDEX IF NOT EXISTS editorial_mcp_clients_created_idx
  ON editorial_mcp_clients(created_at DESC);
),
  family_id UUID NOT NULL,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES editorial_mcp_clients(client_id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_mcp_access_blog_owner_fk
    FOREIGN KEY (blog_id, user_id) REFERENCES blogs(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS editorial_mcp_access_owner_client_idx
  ON editorial_mcp_access_tokens(user_id, client_id, expires_at);
CREATE INDEX IF NOT EXISTS editorial_mcp_access_expiry_idx
  ON editorial_mcp_access_tokens(expires_at);

CREATE INDEX IF NOT EXISTS editorial_mcp_clients_created_idx
  ON editorial_mcp_clients(created_at DESC);
