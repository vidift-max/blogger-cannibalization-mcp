import { parseEditorialMcpBearerToken } from './editorial-mcp-oauth-primitives.js';

const ACCEPTED_RESOURCE_SCOPES = new Set([
  'editorial:catalog:read',
  'editorial:sync:read',
  'editorial:monetization:read',
  'editorial:monetization:submit',
  'editorial:performance:read',
  'editorial:layout:control',
  'platform:external-ai-research:read',
  'platform:external-ai-research:submit',
  'platform:external-ai-research:admin'
]);

export function createEditorialMcpBearerAuth({ validateAccessToken, resourceUrl } = {}) {
  if (typeof validateAccessToken !== 'function') {
    throw new Error('access_token_validator_required');
  }
  if (typeof resourceUrl !== 'string' || !resourceUrl) {
    throw new Error('editorial_mcp_resource_required');
  }

  const resource = new URL(resourceUrl);
  const metadataUrl = new URL(
    '/.well-known/oauth-protected-resource' + resource.pathname,
    resource.origin
  ).toString();
  const challenge = error => {
    const parameters = [];
    if (error) parameters.push(`error="${error}"`);
    parameters.push(`resource_metadata="${metadataUrl}"`);
    return `Bearer ${parameters.join(', ')}`;
  };

  return async function editorialMcpBearerAuth(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');

    const token = parseEditorialMcpBearerToken(req.get?.('authorization') || req.headers?.authorization);
    if (!token) {
      res.setHeader('WWW-Authenticate', challenge());
      return res.status(401).json({ error: 'invalid_token' });
    }

    try {
      const grant = await validateAccessToken({
        token,
        resource: resourceUrl,
        requiredScopes: []
      });
      if (!grant || !grant.userId || !grant.blogId ||
          !grant.clientId || grant.resource !== resourceUrl ||
          !Array.isArray(grant.scopes) ||
          !grant.scopes.some(scope => ACCEPTED_RESOURCE_SCOPES.has(scope))) {
        res.setHeader('WWW-Authenticate', challenge('invalid_token'));
        return res.status(401).json({ error: 'invalid_token' });
      }

      // The OAuth grant is the sole source of tenant and Blogger identity.
      // Never read user_id, blog_id, or client_id from request data.
      Object.defineProperty(req, 'editorialMcpAuth', {
        configurable: false,
        enumerable: false,
        writable: false,
        value: Object.freeze({
          userId: String(grant.userId),
          blogId: String(grant.blogId),
          clientId: String(grant.clientId),
          scopes: Object.freeze([...grant.scopes]),
          resource: grant.resource
        })
      });
      return next();
    } catch (error) {
      if (error?.code === 'EDITORIAL_MCP_DATABASE_UNAVAILABLE') {
        return res.status(503).json({ error: 'temporarily_unavailable' });
      }
      return next(error);
    }
  };
}
