import express, { Router } from 'express';
import { query } from './db.js';
import { createEditorialMcpClientsStore } from './editorial-mcp-oauth-clients.js';
import { createEditorialMcpTokenStore } from './editorial-mcp-oauth-tokens.js';
import { createEditorialMcpConsentStore } from './editorial-mcp-oauth-consent.js';

const OAUTH_ERROR_STATUS = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unsupported_grant_type: 400,
  invalid_scope: 400,
  server_error: 500
};

function escapeHtml(value) {\n  return String(value ?? '').replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' })[char]);\n}\n\nfunction sendOAuthError(res, error, status) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  return res.status(status || OAUTH_ERROR_STATUS[error] || 400)
    .json({ error });
}

export function createEditorialMcpOAuthRouter({ resourceUrl = process.env.EDITORIAL_MCP_RESOURCE_URL, authenticateUser, requireCsrf } = {}) {
  const router = Router();
  const clients = createEditorialMcpClientsStore({ query });
  const tokens = createEditorialMcpTokenStore({ query });
  const consent = createEditorialMcpConsentStore({ query });

  router.use(express.urlencoded({ extended: false, limit: '16kb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    next();
  });

  if (typeof authenticateUser === 'function' && typeof requireCsrf === 'function') {
    router.get('/oauth/authorize', authenticateUser, async (req, res) => {
      try {
        const params = req.query || {};
        if (params.response_type !== 'code' || !resourceUrl || params.resource !== resourceUrl) {
          return sendOAuthError(res, 'invalid_request');
        }
        const client = await clients.getClient(String(params.client_id || ''));
        if (!client) return sendOAuthError(res, 'invalid_client');
        const pending = await consent.createRequest({
          userId: String(req.user.id),
          sessionHash: req.sessionHash,
          clientId: String(params.client_id),
          redirectUri: String(params.redirect_uri || ''),
          codeChallenge: String(params.code_challenge || ''),
          codeChallengeMethod: String(params.code_challenge_method || ''),
          scope: String(params.scope || ''),
          resource: String(params.resource),
          expectedResource: resourceUrl,
          state: params.state
        });
        const blogs = await query(
          'SELECT id,name,url FROM blogs WHERE user_id=$1 ORDER BY name ASC',
          [req.user.id]
        );
        const options = blogs.rows.map(blog =>
          '<option value="' + escapeHtml(blog.id) + '">' +
          escapeHtml(blog.name || blog.url || ('Blogger ' + blog.id)) +
          (blog.url ? ' — ' + escapeHtml(blog.url) : '') + '</option>'
        ).join('');
        const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Autorizar plataforma de IA</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:24px;background:#f6f7f9;color:#202124;font:16px system-ui,sans-serif}
main{max-width:620px;margin:5vh auto;background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:24px}
h1{font-size:24px;margin:0 0 12px}p{line-height:1.55;color:#4b5563}
label{display:block;font-weight:600;margin:22px 0 8px}select{width:100%;padding:14px;border:1px solid #c9cdd3;border-radius:9px;font-size:16px;background:#fff}
button{margin-top:18px;padding:14px 18px;border:0;border-radius:9px;background:#f57c24;color:#fff;font-weight:700;font-size:16px;width:100%}
small{display:block;color:#667085;margin-top:14px;line-height:1.5}.scope{padding:12px;background:#f8fafc;border-radius:9px}
</style><main><h1>Autorizar conexão com ${escapeHtml(client.client_name)}</h1>
<p>Escolha <strong>um único Blogger</strong> para esta conexão. A plataforma de IA terá somente as permissões de leitura descritas abaixo.</p>
<form method="post" action="/oauth/authorize/approve">
<input type="hidden" name="transaction" value="${escapeHtml(pending.transaction)}">
<input type="hidden" name="_csrf" id="csrfToken">
<label for="blog_id">Blogger que poderá ser consultado</label>
<select id="blog_id" name="blog_id" required>${options || '<option value="">Nenhum Blogger disponível</option>'}</select>
<div class="scope"><strong>Permissões solicitadas</strong><p>Leitura do catálogo editorial e do estado de sincronização. Não permite publicar, editar, excluir ou alterar configurações do Blogger.</p></div>
<button type="submit" ${blogs.rows.length ? '' : 'disabled'}>Aprovar conexão</button>
<small>A autorização expira se não for concluída em 10 minutos. Você poderá revogar a conexão nas configurações da aplicação.</small>
</form></main><script>
const match=document.cookie.match(/(?:^|; )csrf=([^;]*)/);
document.getElementById('csrfToken').value=match?decodeURIComponent(match[1]):'';
</script></html>`;
        return res.status(200).type('html').send(html);
      } catch (error) {
        const code = error?.message === 'external_connections_disabled'
          ? 'access_denied' : 'invalid_request';
        return sendOAuthError(res, code);
      }
    });

    router.post('/oauth/authorize/approve', authenticateUser, requireCsrf, async (req, res) => {
      try {
        const approved = await consent.approveRequest({
          transaction: req.body?.transaction,
          userId: String(req.user.id),
          sessionHash: req.sessionHash,
          blogId: String(req.body?.blog_id || '')
        });
        if (!approved) return sendOAuthError(res, 'access_denied');
        const target = new URL(approved.redirectUri);
        target.searchParams.set('code', approved.code);
        if (approved.state !== null) target.searchParams.set('state', approved.state);
        return res.redirect(302, target.toString());
      } catch (error) {
        console.error('[editorial-mcp-oauth-consent]', error?.message || 'consent_failed');
        return sendOAuthError(res, 'server_error');
      }
    });
  }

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
