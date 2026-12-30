import express from 'express';
import crypto from 'node:crypto';
import { google } from 'googleapis';
import { ADSENSE_READONLY_SCOPE } from './adsense-observatory.js';

function createState(userId, sessionHash, key) {
  const issuedAt = Date.now().toString();
  const nonce = crypto.randomBytes(32).toString('base64url');
  const payload = `adsense.${userId}.${sessionHash}.${issuedAt}.${nonce}`;
  const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyState(value, key) {
  if (typeof value !== 'string') return null;
  const parts = value.split('.');
  if (parts.length !== 6 || parts[0] !== 'adsense') return null;
  const [, userId, sessionHash, issuedAt, nonce, signature] = parts;
  if (!/^[1-9]\d*$/.test(userId) ||
      !/^[a-f0-9]{64}$/.test(sessionHash) ||
      !/^\d{13}$/.test(issuedAt) ||
      !/^[A-Za-z0-9_-]{40,}$/.test(nonce) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const age = Date.now() - Number(issuedAt);
  if (age < 0 || age > 10 * 60 * 1000) return null;
  const payload = parts.slice(0, 5).join('.');
  const expected = crypto.createHmac('sha256', key).update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  return { userId, sessionHash };
}

export function createAdsenseObservatoryRouter({
  query,
  currentUser,
  requireCsrf,
  oauthClient,
  encryptSecret,
  decryptSecret,
  getTokenEncryptionKey,
  audit
} = {}) {
  if (![query,currentUser,requireCsrf,oauthClient,encryptSecret,decryptSecret,getTokenEncryptionKey,audit]
    .every(value => typeof value === 'function')) {
    throw new Error('adsense_observatory_dependencies_required');
  }
  const router = express.Router();

  async function authForAdsenseUser(userId) {
    const found = await query(
      `SELECT encrypted_access_token,encrypted_refresh_token,token_expires_at
       FROM adsense_oauth_connections
       WHERE user_id=$1 AND revoked_at IS NULL LIMIT 1`,
      [userId]
    );
    if (!found.rowCount || !found.rows[0].encrypted_refresh_token) {
      const error = new Error('adsense_oauth_not_connected');
      error.code = 'ADSENSE_OAUTH_NOT_CONNECTED';
      throw error;
    }
    const row = found.rows[0];
    const client = oauthClient();
    client.setCredentials({
      access_token: decryptSecret(row.encrypted_access_token),
      refresh_token: decryptSecret(row.encrypted_refresh_token),
      expiry_date: row.token_expires_at ? new Date(row.token_expires_at).getTime() : undefined
    });
    client.on('tokens', async tokens => {
      try {
        await query(
          `UPDATE adsense_oauth_connections SET
             encrypted_access_token=COALESCE($1,encrypted_access_token),
             encrypted_refresh_token=COALESCE($2,encrypted_refresh_token),
             token_expires_at=COALESCE($3,token_expires_at),
             last_checked_at=now(),updated_at=now()
           WHERE user_id=$4 AND revoked_at IS NULL`,
          [
            tokens.access_token ? encryptSecret(tokens.access_token) : null,
            tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
            tokens.expiry_date ? new Date(tokens.expiry_date) : null,
            userId
          ]
        );
      } catch (error) {
        console.error('[adsense-token-refresh-persist]', error?.code || 'persist_failed');
      }
    });
    return client;
  }

  router.post('/integrations/google/adsense/authorize', currentUser, requireCsrf, (req,res,next) => {
    try {
      const client = oauthClient();
      const state = createState(req.user.id, req.sessionHash, getTokenEncryptionKey());
      const authorizationUrl = client.generateAuthUrl({
        access_type:'offline',
        include_granted_scopes:false,
        prompt:'consent',
        scope:[ADSENSE_READONLY_SCOPE],
        state
      });
      res.setHeader('Cache-Control','no-store');
      return res.json({ authorizationUrl });
    } catch(error) {
      return next(error);
    }
  });

  router.get('/oauth/google/callback', async (req,res,next) => {
    if (typeof req.query.state !== 'string' || !req.query.state.startsWith('adsense.')) return next();
    try {
      const state = verifyState(req.query.state,getTokenEncryptionKey());
      const sid = req.cookies?.sid;
      if (!state || !sid) return res.status(400).send('A validação da autorização AdSense falhou.');
      const { sha256 } = await import('./security.js');
      if (sha256(sid) !== state.sessionHash) return res.status(400).send('A sessão não corresponde à autorização AdSense.');
      const session = await query(
        `SELECT u.id FROM user_sessions s
         JOIN app_users u ON u.id=s.user_id
         WHERE s.id_hash=$1 AND s.user_id=$2 AND s.expires_at>now()`,
        [state.sessionHash,state.userId]
      );
      if (!session.rowCount) return res.status(401).send('Sua sessão expirou. Entre novamente e tente autorizar o AdSense.');
      if (typeof req.query.error === 'string') return res.redirect('/settings.html?adsense=cancelled');
      if (typeof req.query.code !== 'string') return res.status(400).send('O Google não retornou o código de autorização AdSense.');
      const client = oauthClient();
      const { tokens } = await client.getToken(req.query.code);
      if (!tokens?.access_token) return res.redirect('/settings.html?adsense=failed');
      const granted = String(tokens.scope || '').split(/\s+/).filter(Boolean);
      if (!granted.includes(ADSENSE_READONLY_SCOPE)) return res.redirect('/settings.html?adsense=scope_missing');
      const prior = await query(
        'SELECT encrypted_refresh_token FROM adsense_oauth_connections WHERE user_id=$1 LIMIT 1',
        [state.userId]
      );
      let refreshToken = tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null;
      if (!refreshToken && prior.rowCount && prior.rows[0].encrypted_refresh_token) {
        decryptSecret(prior.rows[0].encrypted_refresh_token);
        refreshToken = prior.rows[0].encrypted_refresh_token;
      }
      if (!refreshToken) return res.redirect('/settings.html?adsense=refresh_required');
      await query(
        `INSERT INTO adsense_oauth_connections
          (user_id,encrypted_access_token,encrypted_refresh_token,token_expires_at,scopes,
           consent_version,consented_at,revoked_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,now(),NULL,now())
         ON CONFLICT(user_id) DO UPDATE SET
           encrypted_access_token=EXCLUDED.encrypted_access_token,
           encrypted_refresh_token=EXCLUDED.encrypted_refresh_token,
           token_expires_at=EXCLUDED.token_expires_at,
           scopes=EXCLUDED.scopes,
           consent_version=EXCLUDED.consent_version,
           consented_at=EXCLUDED.consented_at,
           revoked_at=NULL,
           updated_at=now()`,
        [
          state.userId,
          encryptSecret(tokens.access_token),
          refreshToken,
          tokens.expiry_date ? new Date(tokens.expiry_date) : null,
          [ADSENSE_READONLY_SCOPE],
          'adsense-readonly-v1'
        ]
      );
      await audit(state.userId,'google_adsense_readonly_authorized');
      return res.redirect('/settings.html?adsense=connected');
    } catch(error) {
      console.error('[adsense-oauth-callback]',error?.code||'callback_failed');
      return res.redirect('/settings.html?adsense=failed');
    }
  });

  router.get('/integrations/google/adsense/status',currentUser,async(req,res,next)=>{
    try {
      const found=await query(
        `SELECT consented_at,last_checked_at,revoked_at,encrypted_refresh_token
         FROM adsense_oauth_connections WHERE user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      const row=found.rows[0];
      res.setHeader('Cache-Control','no-store, private');
      return res.json({
        connected:Boolean(row?.encrypted_refresh_token&&!row.revoked_at),
        consentedAt:row?.consented_at||null,
        lastCheckedAt:row?.last_checked_at||null,
        revoked:Boolean(row?.revoked_at)
      });
    } catch(error) { return next(error); }
  });

  router.post('/integrations/google/adsense/revoke',currentUser,requireCsrf,async(req,res,next)=>{
    try {
      await query(
        `UPDATE adsense_oauth_connections SET
           encrypted_access_token=NULL,encrypted_refresh_token=NULL,revoked_at=now(),updated_at=now()
         WHERE user_id=$1`,
        [req.user.id]
      );
      await audit(req.user.id,'google_adsense_readonly_revoked');
      res.setHeader('Cache-Control','no-store, private');
      return res.json({revoked:true});
    } catch(error) { return next(error); }
  });

  router.get('/integrations/google/adsense/sites',currentUser,async(req,res,next)=>{
    try {
      const auth=await authForAdsenseUser(req.user.id);
      const api=google.adsense({version:'v2',auth});
      const accounts=[];
      let accountPageToken;
      do {
        const response=await api.accounts.list({pageSize:100,pageToken:accountPageToken});
        accounts.push(...(response.data.accounts||[]));
        accountPageToken=response.data.nextPageToken||undefined;
      } while(accountPageToken&&accounts.length<1000);
      const sites=[];
      for(const account of accounts) {
        let pageToken;
        do {
          const response=await api.accounts.sites.list({
            parent:account.name,
            pageSize:100,
            pageToken
          });
          for(const site of response.data.sites||[]) {
            sites.push({
              account_display_name:account.displayName||null,
              site: {
                domain:site.domain||null,
                state:site.state||'UNKNOWN',
                ads_txt_state:site.adsTxtState||null,
                auto_ads_enabled:typeof site.autoAdsEnabled==='boolean'?site.autoAdsEnabled:null
              }
            });
          }
          pageToken=response.data.nextPageToken||undefined;
        } while(pageToken&&sites.length<5000);
      }
      await query('UPDATE adsense_oauth_connections SET last_checked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[req.user.id]);
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,accounts_count:accounts.length,sites_count:sites.length,sites});
    } catch(error) {
      const reason=error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?'adsense_oauth_not_connected':
        String(error?.code||'adsense_api_request_failed').slice(0,100);
      res.setHeader('Cache-Control','no-store, private');
      return res.status(error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?409:502).json({available:false,reason});
    }
  });

  return router;
}
