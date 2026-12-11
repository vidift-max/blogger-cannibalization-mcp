import express, { Router } from 'express';
import { query } from './db.js';
import { createEditorialMcpClientsStore } from './editorial-mcp-oauth-clients.js';
import { createEditorialMcpTokenStore } from './editorial-mcp-oauth-tokens.js';

const OAUTH_ERROR_STATUS = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unsupported_grant_type: 400,
  invalid_scope: 400,
  server_error: 500
};

function sendOAuthError(res, error, status) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  return res.status(status || OAUTH_ERROR_STATUS[error] || 400)
    .json({ error });
}

export function createEditorialMcpOAuthRouter({ resourceUrl = process.env.EDITORIAL_MCP_RESOURCE_URL } = {}) {
  const router = Router();
  const clients = createEditorialMcpClientsStore({ query });
  const tokens = createEditorialMcpTokenStore({ query });

  router.use(express.urlencoded({ extended: false, limit: '16kb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    next();
  });

  router.post('/oauth/register', async (req, res) => {
    try {
      if (!req.is('application/json')) return sendOAuthError(res, 'invalid_request');
      const client = await clients.registerClient(req.body);
      return res.status(201).json(client);
    } catch (error) {
      const code = error?.message === 'client_registration_conflict'
        ? 'invalid_client_metadata' : 'invalid_client_metadata';
      return sendOAuthError(res, code);
    }
  });

  router.post('/oauth/token', async (req, res) => {
    try {
      if (req.get('authorization')) return sendOAuthError(res, 'invalid_client');
      const body = req.body || {};
      const clientId = String(body.client_id || '');
      if (!await clients.getClient(clientId)) return sendOAuthError(res, 'invalid_client');
      if (!resourceUrl || body.resource !== resourceUrl) return sendOAuthError(res, 'invalid_target');
      let result;
      if (body.grant_type === 'authorization_code') {
        result = await tokens.exchangeAuthorizationCode({
          code: body.code,
          clientId,
          redirectUri: body.redirect_uri,
          codeVerifier: body.code_verifier,
          resource: body.resource
        });
      } else if (body.grant_type === 'refresh_token') {
        result = await tokens.refreshAccessToken({
          refreshToken: body.refresh_token,
          clientId,
          resource: body.resource
        });
      } else {
        return sendOAuthError(res, 'unsupported_grant_type');
      }
      return res.status(200).json(result);
    } catch (error) {
      if (error?.message === 'invalid_grant' ||
          error?.message === 'refresh_token_reuse_detected') {
        return sendOAuthError(res, 'invalid_grant');
      }
      console.error('[editorial-mcp-oauth-token]', error?.message || 'token_failed');
      return sendOAuthError(res, 'server_error');
    }
  });

  router.post('/oauth/revoke', async (req, res) => {
    try {
      if (req.get('authorization')) return sendOAuthError(res, 'invalid_client');
      const body = req.body || {};
      const clientId = String(body.client_id || '');
      if (!await clients.getClient(clientId)) return sendOAuthError(res, 'invalid_client');
      if (typeof body.token !== 'string' || !body.token) return sendOAuthError(res, 'invalid_request');
      await tokens.revokeToken({ token: body.token, clientId });
      return res.status(200).end();
    } catch (error) {
      console.error('[editorial-mcp-oauth-revoke]', error?.message || 'revoke_failed');
      return sendOAuthError(res, 'server_error');
    }
  });

  return router;
}
