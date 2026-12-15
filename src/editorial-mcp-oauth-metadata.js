import { EDITORIAL_MCP_SCOPES, EDITORIAL_MCP_REFRESH_SCOPE } from './editorial-mcp-oauth-primitives.js';

export function buildEditorialMcpMetadata(resourceUrl) {
  let resource;
  try { resource = new URL(resourceUrl); } catch { throw new Error('invalid_editorial_mcp_resource_url'); }
  if (resource.protocol !== 'https:' || resource.username || resource.password || resource.hash) {
    throw new Error('invalid_editorial_mcp_resource_url');
  }
  const origin = resource.origin;
  const authorizationServer = {
    issuer: origin,
    authorization_endpoint: origin + '/oauth/authorize',
    token_endpoint: origin + '/oauth/token',
    registration_endpoint: origin + '/oauth/register',
    revocation_endpoint: origin + '/oauth/revoke',
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [...EDITORIAL_MCP_SCOPES, EDITORIAL_MCP_REFRESH_SCOPE],
    authorization_response_iss_parameter_supported: false
  };
  const protectedResource = {
    resource: resource.toString(),
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: [...EDITORIAL_MCP_SCOPES]
  };
  return Object.freeze({
    authorizationServer: Object.freeze(authorizationServer),
    protectedResource: Object.freeze(protectedResource),
    protectedResourcePath: '/.well-known/oauth-protected-resource' + resource.pathname
  });
}
