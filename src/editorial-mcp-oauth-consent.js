import {
  createEditorialMcpOpaqueToken,
  hashEditorialMcpToken,
  normalizeEditorialMcpScopes,
  validateEditorialMcpPkceChallenge,
  isExactRegisteredRedirectUri,
  isExpectedEditorialMcpResource,
  EDITORIAL_MCP_AUTHORIZATION_CODE_TTL_SECONDS
} from './editorial-mcp-oauth-primitives.js';

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[1-9]\d*$/;

function requiredString(value, max, code) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(code);
  return value;
}

export function createEditorialMcpConsentStore({ query }) {
  if (typeof query !== 'function') throw new Error('database_query_required');
  return {
    async createRequest(input) {
      const userId = String(input?.userId || '');
      const sessionHash = String(input?.sessionHash || '');
      const clientId = requiredString(input?.clientId, 2048, 'invalid_client_id');
      const redirectUri = requiredString(input?.redirectUri, 2048, 'invalid_redirect_uri');
      const resource = requiredString(input?.resource, 2048, 'invalid_resource');
      const state = input?.state == null ? null : requiredString(input.state, 1024, 'invalid_state');
      if (!ID.test(userId) || !HASH.test(sessionHash)) throw new Error('invalid_session_binding');
      validateEditorialMcpPkceChallenge(input?.codeChallenge, input?.codeChallengeMethod);
      const scope = normalizeEditorialMcpScopes(input?.scope);
      if (!isExpectedEditorialMcpResource(resource, input.expectedResource)) throw new Error('invalid_resource');
      const client = await query(
        `SELECT redirect_uris FROM editorial_mcp_clients WHERE client_id=$1 LIMIT 1`,
        [clientId]
      );
      if (!client.rowCount || !isExactRegisteredRedirectUri(redirectUri, client.rows[0].redirect_uris)) {
        throw new Error('invalid_redirect_uri');
      }
      const transaction = createEditorialMcpOpaqueToken();
      const transactionHash = hashEditorialMcpToken(transaction);
      const inserted = await query(
        `INSERT INTO editorial_mcp_authorization_requests
          (transaction_hash,user_id,session_hash,client_id,redirect_uri,
           code_challenge,code_challenge_method,scope,resource,state,expires_at)
         SELECT $1,$2,$3,$4,$5,$6,'S256',$7,$8,$9,now() + interval '10 minutes'
         WHERE EXISTS (SELECT 1 FROM editorial_mcp_user_settings
           WHERE user_id=$2 AND external_connections_enabled=TRUE)
         RETURNING transaction_hash`,
        [transactionHash, userId, sessionHash, clientId, redirectUri,
          input.codeChallenge, scope.join(' '), resource, state]
      );
      if (!inserted.rowCount) throw new Error('external_connections_disabled');
      return { transaction, expiresInSeconds: 600 };
    },

    async getPendingRequest({ transaction, userId, sessionHash }) {
      if (!ID.test(String(userId || '')) || !HASH.test(String(sessionHash || ''))) return null;
      let transactionHash;
      try { transactionHash = hashEditorialMcpToken(transaction); } catch { return null; }
      const found = await query(
        `SELECT r.user_id,r.client_id,c.client_name,r.redirect_uri,
                r.code_challenge,r.code_challenge_method,r.scope,r.resource,r.state,r.expires_at
         FROM editorial_mcp_authorization_requests r
         JOIN editorial_mcp_clients c ON c.client_id=r.client_id
         JOIN editorial_mcp_user_settings s ON s.user_id=r.user_id
         WHERE r.transaction_hash=$1 AND r.user_id=$2 AND r.session_hash=$3
           AND r.consumed_at IS NULL AND r.expires_at>now()
           AND s.external_connections_enabled=TRUE LIMIT 1`,
        [transactionHash, String(userId), sessionHash]
      );
      return found.rows[0] || null;
    },

    async approveRequest({ transaction, userId, sessionHash, blogId }) {
      if (!ID.test(String(userId || '')) || !ID.test(String(blogId || '')) ||
          !HASH.test(String(sessionHash || ''))) return null;
      let transactionHash;
      try { transactionHash = hashEditorialMcpToken(transaction); } catch { return null; }
      const authorizationCode = createEditorialMcpOpaqueToken();
      const codeHash = hashEditorialMcpToken(authorizationCode);
      const approved = await query(
        `WITH eligible AS (
           UPDATE editorial_mcp_authorization_requests r
           SET blog_id=$4, consumed_at=now()
           WHERE r.transaction_hash=$1 AND r.user_id=$2 AND r.session_hash=$3
             AND r.consumed_at IS NULL AND r.expires_at>now()
             AND EXISTS (SELECT 1 FROM editorial_mcp_user_settings s
               WHERE s.user_id=r.user_id AND s.external_connections_enabled=TRUE)
             AND EXISTS (SELECT 1 FROM blogs b WHERE b.id=$4 AND b.user_id=r.user_id)
             AND EXISTS (SELECT 1 FROM editorial_selected_blogs selected
               WHERE selected.user_id=r.user_id AND selected.blog_id=$4)
           RETURNING r.user_id,r.client_id,r.blog_id,r.redirect_uri,r.code_challenge,
                     r.code_challenge_method,r.scope,r.resource,r.state
         ), issued AS (
           INSERT INTO editorial_mcp_authorization_codes
             (code_hash,user_id,client_id,blog_id,redirect_uri,code_challenge,
              code_challenge_method,scope,resource,expires_at)
           SELECT $5,user_id,client_id,blog_id,redirect_uri,code_challenge,
                  code_challenge_method,scope,resource,
                  now() + ($6 * interval '1 second') FROM eligible
           RETURNING code_hash
         )
         SELECT eligible.redirect_uri,eligible.state,issued.code_hash
         FROM eligible JOIN issued ON issued.code_hash=$5`,
        [transactionHash, String(userId), sessionHash, String(blogId), codeHash,
          EDITORIAL_MCP_AUTHORIZATION_CODE_TTL_SECONDS]
      );
      if (!approved.rowCount) return null;
      return { code: authorizationCode, redirectUri: approved.rows[0].redirect_uri, state: approved.rows[0].state };
    }
  };
}
