import { randomUUID } from 'node:crypto';
import {
  createEditorialMcpOpaqueToken,
  hashEditorialMcpToken,
  verifyEditorialMcpPkce,
  EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
  EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS
} from './editorial-mcp-oauth-primitives.js';

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeTokenPair() {
  const accessToken = createEditorialMcpOpaqueToken();
  const refreshToken = createEditorialMcpOpaqueToken();
  return {
    accessToken,
    refreshToken,
    accessHash: hashEditorialMcpToken(accessToken),
    refreshHash: hashEditorialMcpToken(refreshToken)
  };
}

function tokenResponse(pair, scope) {
  return {
    token_type: 'Bearer',
    access_token: pair.accessToken,
    expires_in: EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: pair.refreshToken,
    scope
  };
}

export function createEditorialMcpTokenStore({ query }) {
  if (typeof query !== 'function') throw new Error('database_query_required');

  async function revokeFamily(familyId) {
    await query(
      `UPDATE editorial_mcp_refresh_tokens
       SET revoked_at=COALESCE(revoked_at,now()) WHERE family_id=$1`,
      [familyId]
    );
    await query(
      `UPDATE editorial_mcp_access_tokens
       SET revoked_at=COALESCE(revoked_at,now()) WHERE family_id=$1`,
      [familyId]
    );
  }

  return {
    async exchangeAuthorizationCode({ code, clientId, redirectUri, codeVerifier, resource }) {
      if (typeof code !== 'string' || !CLIENT_ID.test(String(clientId || '')) ||
          typeof redirectUri !== 'string' || typeof resource !== 'string') {
        throw new Error('invalid_grant');
      }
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

      const pair = makeTokenPair();
      const familyId = randomUUID();
      const issued = await query(
        `WITH consumed AS (
           UPDATE editorial_mcp_authorization_codes AS current_code
           SET consumed_at=now()
           WHERE current_code.code_hash=$1 AND current_code.client_id=$2 AND current_code.redirect_uri=$3
             AND current_code.resource=$4 AND current_code.consumed_at IS NULL AND current_code.expires_at>now()
             AND current_code.code_challenge=$5 AND current_code.code_challenge_method='S256'
             AND EXISTS (SELECT 1 FROM editorial_selected_blogs selected
               WHERE selected.user_id=current_code.user_id AND selected.blog_id=current_code.blog_id)
             AND EXISTS (SELECT 1 FROM editorial_mcp_user_settings settings
               WHERE settings.user_id=current_code.user_id AND settings.external_connections_enabled=TRUE)
           RETURNING current_code.user_id,current_code.client_id,current_code.blog_id,current_code.scope,current_code.resource
         ), access AS (
           INSERT INTO editorial_mcp_access_tokens
             (token_hash,family_id,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $6,$10,user_id,client_id,blog_id,scope,resource,
                  now() + ($8 * interval '1 second') FROM consumed
           RETURNING token_hash
         ), refresh AS (
           INSERT INTO editorial_mcp_refresh_tokens
             (token_hash,family_id,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $7,$10,user_id,client_id,blog_id,scope,resource,
                  now() + ($9 * interval '1 second') FROM consumed
           RETURNING token_hash
         )
         SELECT access.token_hash,refresh.token_hash FROM access CROSS JOIN refresh`,
        [codeHash, clientId, redirectUri, resource, grant.code_challenge,
          pair.accessHash, pair.refreshHash,
          EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
          EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS, familyId]
      );
      if (!issued.rowCount) throw new Error('invalid_grant');
      return tokenResponse(pair, grant.scope);
    },

    async refreshAccessToken({ refreshToken, clientId, resource }) {
      let refreshHash;
      try { refreshHash = hashEditorialMcpToken(refreshToken); } catch { throw new Error('invalid_grant'); }
      if (!CLIENT_ID.test(String(clientId || '')) || typeof resource !== 'string') {
        throw new Error('invalid_grant');
      }
      const found = await query(
        `SELECT r.token_hash,r.family_id,r.user_id,r.client_id,r.blog_id,r.scope,r.resource,
                r.expires_at,r.consumed_at,r.revoked_at,
                (selected.blog_id=r.blog_id AND settings.external_connections_enabled=TRUE) AS selection_valid
         FROM editorial_mcp_refresh_tokens r
         LEFT JOIN editorial_selected_blogs selected ON selected.user_id=r.user_id
         LEFT JOIN editorial_mcp_user_settings settings ON settings.user_id=r.user_id
         WHERE r.token_hash=$1 AND r.client_id=$2 LIMIT 1`,
        [refreshHash, clientId]
      );
      if (!found.rowCount) throw new Error('invalid_grant');
      const grant = found.rows[0];
      if (grant.revoked_at || new Date(grant.expires_at).getTime() <= Date.now() ||
          grant.resource !== resource) throw new Error('invalid_grant');
      if (grant.selection_valid !== true) {
        await revokeFamily(grant.family_id);
        throw new Error('invalid_grant');
      }
      if (grant.consumed_at) {
        await revokeFamily(grant.family_id);
        throw new Error('refresh_token_reuse_detected');
      }

      const pair = makeTokenPair();
      const rotated = await query(
        `WITH consumed AS (
           UPDATE editorial_mcp_refresh_tokens AS current_refresh
           SET consumed_at=now()
           WHERE current_refresh.token_hash=$1 AND current_refresh.client_id=$2 AND current_refresh.resource=$3
             AND current_refresh.consumed_at IS NULL AND current_refresh.revoked_at IS NULL
             AND current_refresh.expires_at>now()
             AND EXISTS (SELECT 1 FROM editorial_selected_blogs selected
               WHERE selected.user_id=current_refresh.user_id AND selected.blog_id=current_refresh.blog_id)
             AND EXISTS (SELECT 1 FROM editorial_mcp_user_settings settings
               WHERE settings.user_id=current_refresh.user_id AND settings.external_connections_enabled=TRUE)
           RETURNING current_refresh.family_id,current_refresh.user_id,current_refresh.client_id,
                     current_refresh.blog_id,current_refresh.scope,current_refresh.resource
         ), access AS (
           INSERT INTO editorial_mcp_access_tokens
             (token_hash,family_id,user_id,client_id,blog_id,scope,resource,expires_at)
           SELECT $4,family_id,user_id,client_id,blog_id,scope,resource,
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
      if (!rotated.rowCount) {
        await revokeFamily(grant.family_id);
        throw new Error('refresh_token_reuse_detected');
      }
      return tokenResponse(pair, grant.scope);
    },

    async validateAccessToken({ token, resource, requiredScopes = [] }) {
      let tokenHash;
      try { tokenHash = hashEditorialMcpToken(token); } catch { return null; }
      const found = await query(
        `SELECT a.user_id,a.client_id,a.blog_id,a.scope,a.resource,a.expires_at
         FROM editorial_mcp_access_tokens a
         JOIN editorial_mcp_user_settings s
           ON s.user_id=a.user_id AND s.external_connections_enabled=TRUE
         JOIN blogs b ON b.id=a.blog_id AND b.user_id=a.user_id
         JOIN editorial_selected_blogs selected
           ON selected.user_id=a.user_id AND selected.blog_id=a.blog_id
         WHERE a.token_hash=$1 AND a.revoked_at IS NULL AND a.expires_at>now()
           AND a.resource=$2 LIMIT 1`,
        [tokenHash, resource]
      );
      if (!found.rowCount) return null;
      const grant = found.rows[0];
      const scopes = new Set(String(grant.scope || '').split(/\s+/).filter(Boolean));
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
      if (!CLIENT_ID.test(String(clientId || ''))) return false;
      const refresh = await query(
        `SELECT family_id FROM editorial_mcp_refresh_tokens
         WHERE token_hash=$1 AND client_id=$2 LIMIT 1`,
        [tokenHash, clientId]
      );
      if (refresh.rowCount) {
        await revokeFamily(refresh.rows[0].family_id);
        return true;
      }
      const access = await query(
        `SELECT family_id FROM editorial_mcp_access_tokens
         WHERE token_hash=$1 AND client_id=$2 LIMIT 1`,
        [tokenHash, clientId]
      );
      if (access.rowCount) {
        await revokeFamily(access.rows[0].family_id);
        return true;
      }
      return false;
    }
  };
}
