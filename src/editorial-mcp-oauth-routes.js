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

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function sendOAuthError(res, error, status) {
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
        const [blogs, selectedResult] = await Promise.all([
          query(`SELECT b.id,b.name,b.url FROM blogs b
            JOIN editorial_selected_blogs selected
              ON selected.user_id=b.user_id AND selected.blog_id=b.id
            WHERE b.user_id=$1 ORDER BY b.name ASC`, [req.user.id]),
          query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1', [req.user.id])
        ]);
        const selectedBlogId = selectedResult.rows[0]?.blog_id == null
          ? '' : String(selectedResult.rows[0].blog_id);
        const options = blogs.rows.map(blog =>
          '<option value="' + escapeHtml(blog.id) + '"' +
          (String(blog.id) === selectedBlogId ? ' selected' : '') + '>' +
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
<p>A conexão será limitada ao Blogger atualmente selecionado na Central Editorial. Para trocar de Blogger, altere a seleção na Central Editorial e autorize novamente.</p>
<form method="post" action="/oauth/authorize/approve">
<input type="hidden" name="transaction" value="${escapeHtml(pending.transaction)}">
<input type="hidden" name="_csrf" id="csrfToken">
<label for="blog_id">Blogger que poderá ser consultado</label>
<select id="blog_id" name="blog_id" required>${options || '<option value="">Selecione primeiro um Blogger na Central Editorial</option>'}</select>
<div class="scope"><strong>Permissões solicitadas</strong><p>Leitura do catálogo, sincronização e métricas de desempenho do blog autorizado (Search Console e GA4 quando conectados). Não permite publicar, editar, excluir ou alterar configurações do Blogger.</p>${String(pending.scope || '').split(/\s+/).includes('editorial:layout:control') ? '<p>Também permite PAUSAR, RETOMAR e PARAR a sessão do aplicativo Câmera do Layout. Esse controle não clica, digita nem altera o Blogger.</p>' : ''}${String(pending.scope || '').includes('editorial:monetization:submit') ? '<p>Também permite enviar observações privadas sobre monetização. O compartilhamento coletivo exige consentimento separado, anonimização e revisão independente.</p>' : ''}${String(pending.scope || '').includes('editorial:monetization:read') ? '<p>Também permite consultar, em modo somente leitura, o estado do site no AdSense e os relatórios privados de anúncios do blog selecionado.</p>' : ''}</div>
<button type="submit" ${blogs.rows.length && selectedBlogId ? '' : 'disabled'}>Aprovar conexão</button>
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

    router.get('/oauth/settings', authenticateUser, async (req, res) => {
      try {
        const result = await query(
          `SELECT external_connections_enabled FROM editorial_mcp_user_settings WHERE user_id=$1 LIMIT 1`,
          [req.user.id]
        );
        return res.json({ enabled: result.rows[0]?.external_connections_enabled === true });
      } catch (error) {
        console.error('[editorial-mcp-settings-read]', error?.message || 'settings_failed');
        return sendOAuthError(res, 'server_error');
      }
    });

    router.post('/oauth/settings', authenticateUser, requireCsrf, async (req, res) => {
      try {
        if (typeof req.body?.enabled !== 'boolean') return sendOAuthError(res, 'invalid_request');
        const result = await query(
          `INSERT INTO editorial_mcp_user_settings(user_id,external_connections_enabled)
           VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE
           SET external_connections_enabled=EXCLUDED.external_connections_enabled,updated_at=now()
           RETURNING external_connections_enabled`,
          [req.user.id, req.body.enabled]
        );
        if (!req.body.enabled) {
          await query(
            `UPDATE editorial_mcp_refresh_tokens
             SET revoked_at=COALESCE(revoked_at,now())
             WHERE user_id=$1 AND revoked_at IS NULL`,
            [req.user.id]
          );
          await query(
            `UPDATE editorial_mcp_access_tokens
             SET revoked_at=COALESCE(revoked_at,now())
             WHERE user_id=$1 AND revoked_at IS NULL`,
            [req.user.id]
          );
        }
        return res.json({ enabled: result.rows[0].external_connections_enabled });
      } catch (error) {
        console.error('[editorial-mcp-settings-write]', error?.message || 'settings_failed');
        return sendOAuthError(res, 'server_error');
      }
    });


    router.get('/adsense/assistance-consent', authenticateUser, async (req, res) => {
      try {
        const selected = await query(
          `SELECT b.id,b.name,b.url,c.consent_version,c.granted_at
           FROM editorial_selected_blogs s
           JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
           LEFT JOIN editorial_adsense_assistance_consents c
             ON c.user_id=b.user_id AND c.blog_id=b.id AND c.revoked_at IS NULL
           WHERE s.user_id=$1 LIMIT 1`,
          [req.user.id]
        );
        if (!selected.rowCount) return res.json({ blog: null, enabled: false });
        const row = selected.rows[0];
        return res.json({
          blog: { id: String(row.id), name: row.name, url: row.url },
          enabled: Boolean(row.consent_version),
          consent_version: row.consent_version || null,
          granted_at: row.granted_at || null
        });
      } catch (error) {
        console.error('[adsense-assistance-consent-read]', error?.message || 'consent_read_failed');
        return sendOAuthError(res, 'server_error');
      }
    });

    router.post('/adsense/assistance-consent', authenticateUser, requireCsrf, async (req, res) => {
      try {
        if (typeof req.body?.enabled !== 'boolean') return sendOAuthError(res, 'invalid_request');
        const selected = await query(
          `SELECT b.id,b.name FROM editorial_selected_blogs s
           JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
           WHERE s.user_id=$1 LIMIT 1`,
          [req.user.id]
        );
        if (!selected.rowCount) return sendOAuthError(res, 'invalid_request');
        const blogId = selected.rows[0].id;
        if (req.body.enabled) {
          await query(
            `INSERT INTO editorial_adsense_assistance_consents
              (user_id,blog_id,consent_version,granted_at,revoked_at,updated_at)
             VALUES($1,$2,'adsense-assistance-v1',now(),NULL,now())
             ON CONFLICT(user_id,blog_id) DO UPDATE
             SET consent_version=EXCLUDED.consent_version,granted_at=now(),
                 revoked_at=NULL,updated_at=now()`,
            [req.user.id, blogId]
          );
        } else {
          await query(
            `UPDATE editorial_adsense_assistance_consents
             SET revoked_at=COALESCE(revoked_at,now()),updated_at=now()
             WHERE user_id=$1 AND blog_id=$2`,
            [req.user.id, blogId]
          );
        }
        return res.json({
          enabled: req.body.enabled,
          blog_name: selected.rows[0].name,
          note: req.body.enabled
            ? 'Consentimento privado registrado para o blog selecionado.'
            : 'Consentimento privado revogado para o blog selecionado.'
        });
      } catch (error) {
        console.error('[adsense-assistance-consent-write]', error?.message || 'consent_write_failed');
        if (error?.code === '42P01') return sendOAuthError(res, 'schema_pending', 503);
        return sendOAuthError(res, 'server_error');
      }
    });

    router.get('/oauth/connections', authenticateUser, async (req, res) => {
      try {
        const result = await query(
          `WITH token_activity AS (
             SELECT client_id,token_hash,created_at,expires_at,revoked_at,'access'::text AS token_kind
             FROM editorial_mcp_access_tokens WHERE user_id=$1
             UNION ALL
             SELECT client_id,token_hash,created_at,expires_at,revoked_at,'refresh'::text AS token_kind
             FROM editorial_mcp_refresh_tokens WHERE user_id=$1
           )
           SELECT c.client_id,c.client_name,
             count(*) FILTER (WHERE t.token_kind='access' AND t.revoked_at IS NULL AND t.expires_at>now())::int AS active_access_tokens,
             count(*) FILTER (WHERE t.token_kind='refresh' AND t.revoked_at IS NULL AND t.expires_at>now())::int AS active_refresh_tokens,
             max(t.created_at) AS last_authorized_at
           FROM editorial_mcp_clients c
           JOIN token_activity t ON t.client_id=c.client_id
           GROUP BY c.client_id,c.client_name
           ORDER BY max(t.created_at) DESC`,
          [req.user.id]
        );
        return res.json({ connections: result.rows });
      } catch (error) {
        console.error('[editorial-mcp-connections-read]', error?.message || 'connections_failed');
        return sendOAuthError(res, 'server_error');
      }
    });

    router.delete('/oauth/connections/:clientId', authenticateUser, requireCsrf, async (req, res) => {
      try {
        const clientId = String(req.params.clientId || '');
        const refresh = await query(
          `UPDATE editorial_mcp_refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL RETURNING family_id`,
          [req.user.id, clientId]
        );
        await query(
          `UPDATE editorial_mcp_access_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL`,
          [req.user.id, clientId]
        );
        return res.json({ revoked: true, families: refresh.rowCount });
      } catch (error) {
        console.error('[editorial-mcp-connection-revoke]', error?.message || 'revoke_failed');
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
