import { randomUUID } from 'node:crypto';
import { isExactRegisteredRedirectUri, isAllowedEditorialMcpRedirectUri } from './editorial-mcp-oauth-primitives.js';

const ALLOWED_GRANTS = new Set(['authorization_code', 'refresh_token']);
const ALLOWED_RESPONSES = new Set(['code']);
const MAX_REDIRECT_URIS = 10;

function validateClientMetadata(client) {
  if (!client || typeof client !== 'object' || Array.isArray(client)) {
    throw new Error('invalid_client_metadata');
  }
  const clientId = randomUUID();
  if (client.token_endpoint_auth_method !== 'none') {
    throw new Error('public_clients_only');
  }
  if (!Array.isArray(client.redirect_uris) ||
      client.redirect_uris.length < 1 ||
      client.redirect_uris.length > MAX_REDIRECT_URIS ||
      new Set(client.redirect_uris).size !== client.redirect_uris.length) {
    throw new Error('invalid_redirect_uris');
  }
  for (const uri of client.redirect_uris) {
    if (!isExactRegisteredRedirectUri(uri, [uri]) || !isAllowedEditorialMcpRedirectUri(uri)) {
      throw new Error('invalid_redirect_uri');
    }
  }
  const grants = client.grant_types || ['authorization_code'];
  const responses = client.response_types || ['code'];
  if (!Array.isArray(grants) || !grants.length ||
      grants.some(grant => !ALLOWED_GRANTS.has(grant)) ||
      !Array.isArray(responses) || responses.length !== 1 ||
      responses.some(response => !ALLOWED_RESPONSES.has(response))) {
    throw new Error('unsupported_client_flow');
  }
  const name = String(client.client_name || 'MCP client').trim().slice(0, 200);
  if (!name) throw new Error('invalid_client_name');
  let clientUri = null;
  if (client.client_uri != null) {
    try {
      const parsed = new URL(String(client.client_uri));
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error();
      clientUri = parsed.toString();
    } catch { throw new Error('invalid_client_uri'); }
  }
  return {
    client_id: clientId,
    client_name: name,
    client_uri: clientUri,
    redirect_uris: [...client.redirect_uris],
    registration_source: 'dynamic',
    metadata: {
      token_endpoint_auth_method: 'none',
      grant_types: grants,
      response_types: responses,
      scope: typeof client.scope === 'string' ? client.scope.slice(0, 500) : ''
    }
  };
}

function toOAuthClient(row) {
  if (!row) return undefined;
  const metadata = row.metadata && typeof row.metadata === 'object'
    ? row.metadata : {};
  return {
    ...metadata,
    client_id: row.client_id,
    client_name: row.client_name,
    client_uri: row.client_uri || undefined,
    redirect_uris: row.redirect_uris || [],
    token_endpoint_auth_method: 'none',
    client_secret: undefined
  };
}

export function createEditorialMcpClientsStore({ query }) {
  if (typeof query !== 'function') throw new Error('database_query_required');
  return {
    async getClient(clientId) {
      if (typeof clientId !== 'string' || !clientId || clientId.length > 2048) {
        return undefined;
      }
      const found = await query(
        `SELECT client_id,client_name,client_uri,redirect_uris,metadata
         FROM editorial_mcp_clients WHERE client_id=$1 LIMIT 1`,
        [clientId]
      );
      return toOAuthClient(found.rows[0]);
    },

    async registerClient(client) {
      const safe = validateClientMetadata(client);
      const inserted = await query(
        `INSERT INTO editorial_mcp_clients
           (client_id,client_name,client_uri,redirect_uris,registration_source,metadata)
         VALUES($1,$2,$3,$4,$5,$6::jsonb)
         ON CONFLICT(client_id) DO NOTHING
         RETURNING client_id,client_name,client_uri,redirect_uris,metadata`,
        [
          safe.client_id,
          safe.client_name,
          safe.client_uri,
          safe.redirect_uris,
          safe.registration_source,
          JSON.stringify(safe.metadata)
        ]
      );
      if (!inserted.rowCount) throw new Error('client_registration_conflict');
      return toOAuthClient(inserted.rows[0]);
    }
  };
}
