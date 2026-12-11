import {
  createEditorialMcpOpaqueToken,
  hashEditorialMcpToken,
  verifyEditorialMcpPkce,
  EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
  EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS
} from './editorial-mcp-oauth-primitives.js';

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[1-9]\d*$/;

function validIdentity(value) {
  return ID.test(String(value || ''));
}

function validHash(value) {
  return HASH.test(String(value || ''));
}

function tokenPair() {
  const accessToken = createEditorialMcpOpaqueToken();
  const refreshToken = createEditorialMcpOpaqueToken();
  return {
    accessToken,
    refreshToken,
    accessHash: hashEditorialMcpToken(accessToken),
    refreshHash: hashEditorialMcpToken(refreshToken)
  };
}

function tokenResponse(pair, scope, accessTtl = EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS) {
  return {
    token_type: 'Bearer',
    access_token: pair.accessToken,
    expires_in: accessTtl,
    refresh_token: pair.refreshToken,
    scope
  };
}

export function createEditorialMcpTokenStore({ query }) {
  if (typeof query !== 'function') throw new Error('database_query_required');

  return {
    async exchangeAuthorizationCode({ code, clientId, redirectUri, codeVerifier, resource }) {
      if (typeof code !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(clientId || ''))) {
        throw new Error('invalid_grant');
      }
      if (typeof redirectUri !== 'string' || typeof resource !== 'string') throw new Error('invalid_grant');
      let codeHash;
      try { codeHash = hashEditorialMcpToken(code); } catch { throw new Error('invalid_grant'); }
      const found = await query(
        `SELECT code_hash,user_id,client_id,blog_id,redirect_uri,code_challenge,
                code_challenge_method,scope,resource
         FROM editorial_mcp_authorization_codes
         WHERE code_hash=$1 AND client_id=$2 AND redirect_uri=$3
           AND resource=$4 AND consumed_at IS NULL AND expires_at>now()
         LIMIT 1`,
        [codeHash, clientId, redirectUri, resource]
      );
      if (!found.rowCount) throw new Error('invalid_grant');
      const grant = found.rows[0];
      if (!verifyEditorialMcpPkce(codeVerifier, grant.code_challenge, grant.code_challenge_method)) {
        throw new Error('invalid_grant');
      }

      const pair = tokenPair();
      const issued = await query(
        `WITH consumed AS (
           UPDATE editorial_mcp_authorization_codes
           SET consumed_at=now()
           WHERE code_hash=$1 AND client_id=$2 AND redirect_uri=$3
             AND resource=$4 AND consumed_at IS NULL AND expires_at>now()
             AND code_challenge=$5 AND code_challenge_method='S256'
           RETURNING user_id,client_id,blog_id,scope,resource
         ), family AS (
           SELECT gen_random_uuid() AS family_id
         ), access AS (
           INSERT INTO editorial_mcp_access_tokens
             (token_hash,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $6,user_id,client_id,blog_id,scope,resource,
                  now() + ($8 * interval '1 second') FROM consumed
           RETURNING token_hash
         ), refresh AS (
           INSERT INTO editorial_mcp_refresh_tokens
             (token_hash,family_id,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $7,family.family_id,consumed.user_id,consumed.client_id,
                  consumed.blog_id,consumed.scope,consumed.resource,
                  now() + ($9 * interval '1 second')
           FROM consumed CROSS JOIN family
           RETURNING token_hash
         )
         SELECT access.token_hash,refresh.token_hash FROM access CROSS JOIN refresh`,
        [codeHash, clientId, redirectUri, resource, grant.code_challenge,
          pair.accessHash, pair.refreshHash,
          EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
          EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS]
      );
      if (!issued.rowCount) throw new Error('invalid_grant');
      return tokenResponse(pair, grant.scope);
    },

    async refreshAccessToken({ refreshToken, clientId, resource }) {
      let refreshHash;
      try { refreshHash = hashEditorialMcpToken(refreshToken); } catch { throw new Error('invalid_grant'); }
      if (typeof clientId !== 'string' || !clientId || typeof resource !== 'string') {
        throw new Error('invalid_grant');
      }
      const found = await query(
        `SELECT token_hash,family_id,user_id,client_id,blog_id,scope,resource,
                expires_at,consumed_at,revoked_at
         FROM editorial_mcp_refresh_tokens
         WHERE token_hash=$1 AND client_id=$2 LIMIT 1`,
        [refreshHash, clientId]
      );
      if (!found.rowCount) throw new Error('invalid_grant');
      const grant = found.rows[0];
      if (grant.revoked_at || new Date(grant.expires_at).getTime() <= Date.now() ||
          grant.resource !== resource) throw new Error('invalid_grant');
      if (grant.consumed_at) {
        await query(
          `UPDATE editorial_mcp_refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE family_id=$1`,
          [grant.family_id]
        );
        await query(
          `UPDATE editorial_mcp_access_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE user_id=$1 AND client_id=$2 AND blog_id=$3 AND resource=$4
             AND token_hash IN (
               SELECT token_hash FROM editorial_mcp_access_tokens
               WHERE user_id=$1 AND client_id=$2 AND blog_id=$3 AND resource=$4
             )`,
          [grant.user_id, grant.client_id, grant.blog_id, grant.resource]
        );
        throw new Error('refresh_token_reuse_detected');
      }

      const pair = tokenPair();
      const rotated = await query(
        `WITH consumed AS (
           UPDATE editorial_mcp_refresh_tokens
           SET consumed_at=now()
           WHERE token_hash=$1 AND client_id=$2 AND resource=$3
             AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now()
           RETURNING family_id,user_id,client_id,blog_id,scope,resource
         ), access AS (
           INSERT INTO editorial_mcp_access_tokens
             (token_hash,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $4,user_id,client_id,blog_id,scope,resource,
                  now() + ($6 * interval '1 second') FROM consumed
           RETURNING token_hash
         ), refresh AS (
           INSERT INTO editorial_mcp_refresh_tokens
             (token_hash,family_id,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $5,family_id,user_id,client_id,blog_id,scope,resource,
                  now() + ($7 * interval '1 second') FROM consumed
           RETURNING token_hash
         )
         SELECT access.token_hash,refresh.token_hash FROM access CROSS JOIN refresh`,
        [refreshHash, clientId, resource, pair.accessHash, pair.refreshHash,
          EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
          EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS]
      );
      if (!rotated.rowCount) throw new Error('invalid_grant');
      return tokenResponse(pair, grant.scope);
    },

    async validateAccessToken({ token, resource, requiredScopes = [] }) {
      let tokenHash;
      try { tokenHash = hashEditorialMcpToken(token); } catch { return null; }
      const found = await query(
        `SELECT user_id,client_id,blog_id,scope,resource,expires_at
         FROM editorial_mcp_access_tokens
         WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()
           AND resource=$2
         LIMIT 1`,
        [tokenHash, resource]
      );
      if (!found.rowCount) return null;
      const grant = found.rows[0];
      const scopes = new Set(String(grant.scope || '').split(/\\s+/).filter(Boolean));
      if (requiredScopes.some(scope => !scopes.has(scope))) return null;
      return {
        userId: String(grant.user_id),
        clientId: grant.client_id,
        blogId: String(grant.blog_id),
        scopes: [...scopes],
        resource: grant.resource
      };
    },

    async revokeToken({ token, clientId }) {
      let tokenHash;
      try { tokenHash = hashEditorialMcpToken(token); } catch { return false; }
      const access = await query(
        `UPDATE editorial_mcp_access_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE token_hash=$1 AND client_id=$2 RETURNING token_hash`,
        [tokenHash, clientId]
      );
      const refresh = await query(
        `UPDATE editorial_mcp_refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE token_hash=$1 AND client_id=$2 RETURNING family_id`,
        [tokenHash, clientId]
      );
      if (refresh.rowCount) {
        await query(
          `UPDATE editorial_mcp_refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE family_id=$1`,
          [refresh.rows[0].family_id]
        );
        await query(
          `UPDATE editorial_mcp_access_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE user_id=(SELECT user_id FROM editorial_mcp_refresh_tokens WHERE family_id=$1 LIMIT 1)
             AND client_id=$2`,
          [refresh.rows[0].family_id, clientId]
        );
      }
      return Boolean(access.rowCount || refresh.rowCount);
    }
  };
}
