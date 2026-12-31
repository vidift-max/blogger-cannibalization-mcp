import express from 'express';
import crypto from 'node:crypto';
import { google } from 'googleapis';
import { ADSENSE_READONLY_SCOPE } from './adsense-observatory.js';
import { sha256 } from './security.js';
import { isEditorialIntelligenceAdmin } from './editorial-intelligence-admin-auth.js';
import { buildMonetizationCurationDraft } from './adsense-observatory-curation.js';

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

export function isPositiveBlogId(value) {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value);
}

export function normalizeAdsenseHost(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const candidate = value.includes('://') ? value : `https://${value}`;
    return new URL(candidate).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export async function authForAdsenseUser({userId,query,oauthClient,encryptSecret,decryptSecret}={}) {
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

export function createAdsenseObservatoryRouter({
  query,
  pool,
  currentUser,
  requireCsrf,
  oauthClient,
  encryptSecret,
  decryptSecret,
  getTokenEncryptionKey,
  audit
} = {}) {
  if (![query,currentUser,requireCsrf,oauthClient,encryptSecret,decryptSecret,getTokenEncryptionKey,audit]
    .every(value => typeof value === 'function') || typeof pool?.connect !== 'function') {
    throw new Error('adsense_observatory_dependencies_required');
  }
  const router = express.Router();


  const authForUser = userId => authForAdsenseUser({userId,query,oauthClient,encryptSecret,decryptSecret});


  router.get('/adsense/assistance-consent',currentUser,async(req,res,next)=>{
    try {
      const selected=await query(
        `SELECT b.id::text AS id,b.name,b.url
         FROM editorial_selected_blogs selected
         JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
         WHERE selected.user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      if(!selected.rowCount)return res.json({blog:null,enabled:false});
      const blog=selected.rows[0];
      const consent=await query(
        `SELECT 1 FROM editorial_adsense_assistance_consents
         WHERE user_id=$1 AND blog_id=$2 AND revoked_at IS NULL LIMIT 1`,
        [req.user.id,blog.id]
      );
      res.setHeader('Cache-Control','no-store, private');
      return res.json({blog,enabled:consent.rowCount===1});
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({available:false,reason:'adsense_observatory_schema_pending'});
      return next(error);
    }
  });

  router.post('/adsense/assistance-consent',currentUser,requireCsrf,async(req,res,next)=>{
    if(typeof req.body?.enabled!=='boolean')
      return res.status(400).json({saved:false,reason:'boolean_enabled_required'});
    try {
      const selected=await query(
        `SELECT b.id::text AS id,b.name,b.url
         FROM editorial_selected_blogs selected
         JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
         WHERE selected.user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      if(!selected.rowCount)
        return res.status(409).json({saved:false,reason:'selected_blog_required'});
      const blog=selected.rows[0];
      if(req.body.enabled) {
        await query(
          `INSERT INTO editorial_adsense_assistance_consents
           (user_id,blog_id,consent_version,granted_at,revoked_at,updated_at)
           VALUES($1,$2,'adsense-assistance-v1',now(),NULL,now())
           ON CONFLICT(user_id,blog_id) DO UPDATE SET
             consent_version=EXCLUDED.consent_version,granted_at=now(),
             revoked_at=NULL,updated_at=now()`,
          [req.user.id,blog.id]
        );
      } else {
        await query(
          `UPDATE editorial_adsense_assistance_consents
           SET revoked_at=COALESCE(revoked_at,now()),updated_at=now()
           WHERE user_id=$1 AND blog_id=$2`,
          [req.user.id,blog.id]
        );
      }
      res.setHeader('Cache-Control','no-store, private');
      return res.json({saved:true,enabled:req.body.enabled,blog_name:blog.name,blog_id:blog.id});
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({saved:false,reason:'adsense_observatory_schema_pending'});
      return next(error);
    }
  });

  router.post('/integrations/google/adsense/authorize', currentUser, requireCsrf, async (req,res,next) => {
    try {
      const consent = await query(
        `SELECT 1 FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         JOIN editorial_adsense_assistance_consents c
           ON c.user_id=b.user_id AND c.blog_id=b.id AND c.revoked_at IS NULL
         WHERE s.user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      if (!consent.rowCount)
        return res.status(403).json({available:false,reason:'adsense_assistance_consent_required'});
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
      if (sha256(sid) !== state.sessionHash) return res.status(400).send('A sessão não corresponde à autorização AdSense.');
      const session = await query(
        `SELECT u.id FROM user_sessions s
         JOIN app_users u ON u.id=s.user_id
         WHERE s.id_hash=$1 AND s.user_id=$2 AND s.expires_at>now()`,
        [state.sessionHash,state.userId]
      );
      if (!session.rowCount) return res.status(401).send('Sua sessão expirou. Entre novamente e tente autorizar o AdSense.');
      const consent = await query(
        `SELECT 1 FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         JOIN editorial_adsense_assistance_consents c
           ON c.user_id=b.user_id AND c.blog_id=b.id AND c.revoked_at IS NULL
         WHERE s.user_id=$1 LIMIT 1`,
        [state.userId]
      );
      if (!consent.rowCount) return res.redirect('/settings.html?adsense=consent_required');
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
        `SELECT consented_at,last_checked_at,revoked_at,encrypted_refresh_token,
           EXISTS (
             SELECT 1
             FROM editorial_selected_blogs selected
             JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
             JOIN editorial_adsense_assistance_consents consent
               ON consent.user_id=b.user_id AND consent.blog_id=b.id AND consent.revoked_at IS NULL
             WHERE selected.user_id=adsense_oauth_connections.user_id
           ) AS assistance_active
         FROM adsense_oauth_connections WHERE user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      const row=found.rows[0];
      res.setHeader('Cache-Control','no-store, private');
      return res.json({
        oauth_authorized:Boolean(row?.encrypted_refresh_token&&!row.revoked_at),
        assistance_active:Boolean(row?.assistance_active),
        connected:Boolean(row?.encrypted_refresh_token&&!row.revoked_at&&row.assistance_active),
        consentedAt:row?.consented_at||null,
        lastCheckedAt:row?.last_checked_at||null,
        revoked:Boolean(row?.revoked_at)
      });
    } catch(error) { return next(error); }
  });

  router.post('/integrations/google/adsense/revoke',currentUser,requireCsrf,async(req,res,next)=>{
    try {
      const prior=await query('SELECT encrypted_refresh_token FROM adsense_oauth_connections WHERE user_id=$1 AND revoked_at IS NULL LIMIT 1',[req.user.id]);
      if(prior.rowCount&&prior.rows[0].encrypted_refresh_token) {
        try { await oauthClient().revokeToken(decryptSecret(prior.rows[0].encrypted_refresh_token)); }
        catch(error) { console.warn('[adsense-google-revoke]',error?.code||'remote_revoke_failed'); }
      }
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
      const selected=await query(
        `SELECT b.id,b.name,b.url
         FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         JOIN editorial_adsense_assistance_consents c
           ON c.user_id=b.user_id AND c.blog_id=b.id AND c.revoked_at IS NULL
         WHERE s.user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      if(!selected.rowCount)
        return res.status(403).json({available:false,reason:'adsense_assistance_consent_required'});
      const blog=selected.rows[0];
      let host;
      try { host=new URL(blog.url).hostname.toLowerCase().replace(/^www\./,''); }
      catch { return res.status(422).json({available:false,reason:'blog_url_invalid'}); }
      const auth=await authForUser(req.user.id);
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
            const siteHost=String(site.domain||'').toLowerCase().replace(/^www\./,'');
            if(siteHost!==host) continue;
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
        } while(pageToken&&sites.length<100);
      }
      await query('UPDATE adsense_oauth_connections SET last_checked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[req.user.id]);
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,blog:{name:blog.name,url:blog.url},accounts_count:accounts.length,sites_count:sites.length,sites});
    } catch(error) {
      const reason=error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?'adsense_oauth_not_connected':
        String(error?.code||'adsense_api_request_failed').slice(0,100);
      res.setHeader('Cache-Control','no-store, private');
      return res.status(error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?409:502).json({available:false,reason});
    }
  });


  router.get('/integrations/google/adsense/reports',currentUser,async(req,res,next)=>{
    try {
      const blogId=String(req.query.blogId||'');
      if(!/^[1-9]\d*$/.test(blogId))return res.status(400).json({available:false,reason:'valid_blog_id_required'});
      const blogResult=await query(
        `SELECT b.id,b.name,b.url
         FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         WHERE b.id=$1 AND s.user_id=$2 LIMIT 1`,
        [blogId,req.user.id]
      );
      if(!blogResult.rowCount)return res.status(404).json({available:false,reason:'selected_blog_not_found'});
      const blog=blogResult.rows[0];
      const assistanceConsent=await query(
        `SELECT 1 FROM editorial_adsense_assistance_consents
         WHERE user_id=$1 AND blog_id=$2 AND revoked_at IS NULL LIMIT 1`,
        [req.user.id,blogId]
      );
      if(!assistanceConsent.rowCount)
        return res.status(403).json({available:false,reason:'adsense_assistance_consent_required'});
      let host;
      try { host=new URL(blog.url).hostname.toLowerCase().replace(/^www\./,''); }
      catch { return res.status(422).json({available:false,reason:'blog_url_invalid'}); }
      const auth=await authForUser(req.user.id);
      const api=google.adsense({version:'v2',auth});
      const accountList=await api.accounts.list({pageSize:100});
      const accounts=accountList.data.accounts||[];
      const matches=[];
      for(const account of accounts) {
        let pageToken;
        do {
          const response=await api.accounts.sites.list({parent:account.name,pageSize:100,pageToken});
          for(const site of response.data.sites||[]) {
            const siteHost=String(site.domain||'').toLowerCase().replace(/^www\./,'');
            if(siteHost===host)matches.push({account,site});
          }
          pageToken=response.data.nextPageToken||undefined;
        } while(pageToken);
      }
      if(!matches.length)return res.status(404).json({available:false,reason:'blog_not_found_in_adsense_sites'});
      const totals={impressions:0,ad_requests:0,matched_ad_requests:0,clicks:0,estimated_earnings:0};
      let reportAvailable=false;
      let currencyCode=null;
      let reportStartDate=null;
      let reportEndDate=null;
      for(const match of matches) {
        const report=await api.accounts.reports.generate({
          account:match.account.name,
          dateRange:'LAST_30_DAYS',
          dimensions:['OWNED_SITE_DOMAIN_NAME'],
          metrics:['IMPRESSIONS','AD_REQUESTS','MATCHED_AD_REQUESTS','CLICKS','ESTIMATED_EARNINGS']
        });
        reportAvailable=true;
        currencyCode=report.data.headers?.find(header=>header.name==='ESTIMATED_EARNINGS')?.currencyCode||currencyCode;
        const start=report.data.startDate;
        const end=report.data.endDate;
        const formatDate=value=>{
          if(!value)return null;
          if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
          if(Number.isInteger(value.year)&&Number.isInteger(value.month)&&Number.isInteger(value.day))
            return String(value.year).padStart(4,'0')+'-'+String(value.month).padStart(2,'0')+'-'+String(value.day).padStart(2,'0');
          return null;
        };
        reportStartDate=reportStartDate||formatDate(start);
        reportEndDate=reportEndDate||formatDate(end);
        for(const row of report.data.rows||[]) {
          const cells=row.cells||[];
          const rowHost=String(cells[0]?.value||'').toLowerCase().replace(/^www\./,'');
          if(rowHost!==host)continue;
          totals.impressions+=Number(cells[1]?.value||0)||0;
          totals.ad_requests+=Number(cells[2]?.value||0)||0;
          totals.matched_ad_requests+=Number(cells[3]?.value||0)||0;
          totals.clicks+=Number(cells[4]?.value||0)||0;
          totals.estimated_earnings+=Number(cells[5]?.value||0)||0;
        }
      }
      const selectedSite=matches[0].site;
      const hasActivity=totals.impressions>0||totals.ad_requests>0||totals.matched_ad_requests>0;
      let snapshotStored=false;
      if(reportStartDate&&reportEndDate) {
        await query(
          `INSERT INTO adsense_site_snapshots
            (user_id,blog_id,site_uri,site_state,ads_txt_state,auto_ads_enabled,source,observed_at,evidence)
           VALUES($1,$2,$3,$4,$5,$6,'adsense_management_api_v2',now(),$7::jsonb)`,
          [req.user.id,blog.id,blog.url,selectedSite.state||'UNKNOWN',selectedSite.adsTxtState||null,
           typeof selectedSite.autoAdsEnabled==='boolean'?selectedSite.autoAdsEnabled:null,
           JSON.stringify({account_count:matches.length,report_date_range:'LAST_30_DAYS'})]
        );
        await query(
          `INSERT INTO adsense_report_snapshots
            (user_id,blog_id,site_uri,report_start_date,report_end_date,metrics,currency_code,has_activity,observed_at)
           VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,now())`,
          [req.user.id,blog.id,blog.url,reportStartDate,reportEndDate,JSON.stringify(totals),
           report.data.headers?.find(header=>header.name==='ESTIMATED_EARNINGS')?.currencyCode||null,
           hasActivity]
        );
        snapshotStored=true;
      }
      await query('UPDATE adsense_oauth_connections SET last_checked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[req.user.id]);
      res.setHeader('Cache-Control','no-store, private');
      return res.json({
        available:reportAvailable,
        blog:{name:blog.name,url:blog.url},
        site_state:selectedSite.state||'UNKNOWN',
        ads_txt_state:selectedSite.adsTxtState||null,
        auto_ads_enabled:typeof selectedSite.autoAdsEnabled==='boolean'?selectedSite.autoAdsEnabled:null,
        report_date_range:'LAST_30_DAYS',
        report_start_date:reportStartDate,
        report_end_date:reportEndDate,
        has_activity:hasActivity,
        metrics:totals,
        currency_code:currencyCode,
        snapshot_stored:snapshotStored,
        note:'API report activity is evidence of AdSense ad requests/impressions. A detected ad tag or READY site status alone is not proof that ads were served.'
      });
    } catch(error) {
      const reason=error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?'adsense_oauth_not_connected':
        String(error?.code||'adsense_report_request_failed').slice(0,100);
      res.setHeader('Cache-Control','no-store, private');
      return res.status(error?.code==='ADSENSE_OAUTH_NOT_CONNECTED'?409:502).json({available:false,reason});
    }
  });


  router.get('/integrations/google/adsense/learning-consent',currentUser,async(req,res,next)=>{
    try {
      const blogId=String(req.query.blogId||'');
      if(!/^[1-9]\d*$/.test(blogId))return res.status(400).json({available:false,reason:'valid_blog_id_required'});
      const blog=await query(
        `SELECT b.id FROM editorial_selected_blogs selected
         JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
         WHERE b.id=$1 AND selected.user_id=$2 LIMIT 1`,
        [blogId,req.user.id]
      );
      if(!blog.rowCount)return res.status(404).json({available:false,reason:'selected_blog_not_found'});
      const consent=await query(
        `SELECT consent_version,granted_at,revoked_at
         FROM editorial_monetization_learning_consents
         WHERE user_id=$1 AND blog_id=$2 LIMIT 1`,
        [req.user.id,blogId]
      );
      const row=consent.rows[0];
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,active:Boolean(row&&!row.revoked_at),consent_version:row?.consent_version||null,granted_at:row?.granted_at||null,revoked_at:row?.revoked_at||null});
    } catch(error) { return next(error); }
  });

  router.post('/integrations/google/adsense/learning-consent',currentUser,requireCsrf,async(req,res,next)=>{
    const blogId=String(req.body?.blogId||'');
    const enabled=req.body?.enabled;
    if(!/^[1-9]\d*$/.test(blogId)||typeof enabled!=='boolean')
      return res.status(400).json({updated:false,reason:'valid_blog_id_and_enabled_required'});
    let client;
    try {
      const blog=await query(
        `SELECT b.id FROM editorial_selected_blogs selected
         JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
         WHERE b.id=$1 AND selected.user_id=$2 LIMIT 1`,
        [blogId,req.user.id]
      );
      if(!blog.rowCount)return res.status(404).json({updated:false,reason:'selected_blog_not_found'});
      client=await pool.connect();
      await client.query('BEGIN');
      if(enabled) {
        await client.query(
          `INSERT INTO editorial_monetization_learning_consents(user_id,blog_id,consent_version,granted_at,revoked_at)
           VALUES($1,$2,'monetization-learning-v1',now(),NULL)
           ON CONFLICT(user_id,blog_id) DO UPDATE SET
             consent_version=EXCLUDED.consent_version,granted_at=now(),revoked_at=NULL`,
          [req.user.id,blogId]
        );
      } else {
        await client.query(
          `UPDATE editorial_monetization_learning_consents SET revoked_at=now()
           WHERE user_id=$1 AND blog_id=$2 AND revoked_at IS NULL`,
          [req.user.id,blogId]
        );
        const revoked=await client.query(
          `UPDATE editorial_monetization_observations
           SET share_anonymized=FALSE,status='withdrawn',updated_at=now()
           WHERE user_id=$1 AND blog_id=$2 AND share_anonymized=TRUE
           RETURNING id`,
          [req.user.id,blogId]
        );
        if(revoked.rowCount) {
          const affected=await client.query(
            `DELETE FROM editorial_monetization_cohort_members
             WHERE observation_id=ANY($1::uuid[]) RETURNING cohort_id`,
            [revoked.rows.map(row=>row.id)]
          );
          const cohortIds=[...new Set(affected.rows.map(row=>row.cohort_id))];
          if(cohortIds.length) {
            await client.query(
              `UPDATE editorial_monetization_cohorts c
               SET cohort_size=counts.member_count,
                   status=CASE WHEN c.status='retired' OR counts.member_count<5 THEN 'retired' ELSE 'review' END,
                   updated_at=now()
               FROM (
                 SELECT ids.id,
                        COUNT(DISTINCT CASE
                          WHEN o.status='approved_for_aggregation'
                           AND o.share_anonymized=TRUE
                           AND o.consented_at IS NOT NULL
                           AND consent.user_id IS NOT NULL
                          THEN o.blog_id
                        END)::integer AS member_count
                 FROM unnest($1::uuid[]) AS ids(id)
                 LEFT JOIN editorial_monetization_cohort_members m ON m.cohort_id=ids.id
                 LEFT JOIN editorial_monetization_observations o ON o.id=m.observation_id
                 LEFT JOIN editorial_monetization_learning_consents consent
                   ON consent.user_id=o.user_id AND consent.blog_id=o.blog_id AND consent.revoked_at IS NULL
                 GROUP BY ids.id
               ) counts
               WHERE c.id=counts.id`,
              [cohortIds]
            );
          }
        }
      }
      await client.query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.user.id,enabled?'monetization_collective_learning_consent_granted':'monetization_collective_learning_consent_revoked',
          JSON.stringify({blogId})]
      );
      await client.query('COMMIT');
      res.setHeader('Cache-Control','no-store, private');
      return res.json({updated:true,active:enabled,revoked:!enabled,affected_cohorts_requeued:enabled?0:undefined});
    } catch(error) {
      if(client)try{await client.query('ROLLBACK');}catch{}
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({updated:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    } finally {
      client?.release();
    }
  });


  // Platform-wide curation is fail-closed: only explicit numeric IDs in the
  // server-side allowlist may inspect or review collective submissions.
  function requireEditorialIntelligenceAdmin(req,res,next) {
    if (!isEditorialIntelligenceAdmin(req.user?.id, process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS)) {
      return res.status(403).json({available:false,reason:'editorial_admin_required'});
    }
    return next();
  }

  router.get('/admin/monetization/observations',currentUser,requireEditorialIntelligenceAdmin,async(req,res,next)=>{
    try {
      const pending=await query(
        `SELECT o.id,o.niche_confirmed,o.niche_confidence,o.approval_state,
                o.ad_serving_state,o.current_article_count,o.current_page_count,
                o.historical_article_count,o.approval_date,
                o.evidence_type,o.evidence->>'confidence' AS evidence_confidence,
                o.evidence->>'observed_at' AS evidence_observed_at,o.created_at
         FROM editorial_monetization_observations o
         JOIN editorial_monetization_learning_consents c
           ON c.user_id=o.user_id AND c.blog_id=o.blog_id AND c.revoked_at IS NULL
         WHERE o.status='pending_review' AND o.share_anonymized=TRUE
           AND o.consented_at IS NOT NULL
         ORDER BY o.created_at ASC
         LIMIT 100`
      );
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,items:pending.rows});
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({available:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    }
  });

  router.post('/admin/monetization/observations/:id/review',currentUser,requireCsrf,requireEditorialIntelligenceAdmin,async(req,res,next)=>{
    const id=String(req.params.id||'');
    const decision=req.body?.decision;
    const reason=String(req.body?.reason||'').replace(/[\\u0000-\\u001f\\u007f]/g,'').trim().slice(0,500);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||
       !['approve','reject'].includes(decision)||reason.length<8)
      return res.status(400).json({reviewed:false,reason:'valid_observation_decision_and_review_reason_required'});
    const targetStatus=decision==='approve'?'approved_for_aggregation':'rejected';
    let client;
    try {
      client=await pool.connect();
      await client.query('BEGIN');
      const updated=await client.query(
        `UPDATE editorial_monetization_observations o
         SET status=$2,reviewed_at=now(),updated_at=now()
         WHERE o.id=$1 AND o.status='pending_review' AND o.share_anonymized=TRUE
           AND o.consented_at IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM editorial_monetization_learning_consents c
             WHERE c.user_id=o.user_id AND c.blog_id=o.blog_id AND c.revoked_at IS NULL
           )
         RETURNING o.id,o.status,o.niche_confirmed,o.approval_state,o.ad_serving_state`,
        [id,targetStatus]
      );
      if(!updated.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({reviewed:false,reason:'observation_not_pending_or_consent_inactive'});
      }
      await client.query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.user.id,decision==='approve'?'monetization_observation_approved':'monetization_observation_rejected',
          JSON.stringify({observationId:id,reason})]
      );
      await client.query('COMMIT');
      res.setHeader('Cache-Control','no-store, private');
      return res.json({reviewed:true,item:updated.rows[0]});
    } catch(error) {
      if(client)await client.query('ROLLBACK').catch(()=>{});
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({reviewed:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    } finally {
      client?.release();
    }
  });


  router.post('/admin/monetization/cohorts/draft',currentUser,requireCsrf,requireEditorialIntelligenceAdmin,async(req,res,next)=>{
    let client;
    try {
      // Lock eligible observations and consent rows while constructing the draft.
      // A concurrent consent withdrawal then runs after this commit and removes/re-evaluates
      // the newly linked cohort members, rather than racing with a stale pre-transaction read.
      client=await pool.connect();
      await client.query('BEGIN');
      const observations=await client.query(
        `SELECT o.id::text AS observation_id,o.user_id::text AS user_id,
                o.blog_id::text AS blog_id,o.niche_confirmed AS niche,
                o.status,o.share_anonymized,
                (c.revoked_at IS NULL) AS consent_active,
                (o.reviewed_at IS NOT NULL) AS reviewed,
                o.approval_state,o.ad_serving_state,
                o.historical_article_count,
                FALSE AS historical_count_verified
         FROM editorial_monetization_observations o
         JOIN editorial_monetization_learning_consents c
           ON c.user_id=o.user_id AND c.blog_id=o.blog_id
         WHERE o.status='approved_for_aggregation'
           AND o.share_anonymized=TRUE
           AND o.consented_at IS NOT NULL
           AND c.revoked_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM editorial_monetization_cohort_members m
             WHERE m.observation_id=o.id
           )
         ORDER BY o.niche_confirmed,o.created_at ASC
         LIMIT 5000
         FOR UPDATE OF o,c`
      );
      const secret=getTokenEncryptionKey();
      const prepared=observations.rows.map(row=>({
        ...row,
        blog_fingerprint:crypto.createHmac('sha256',secret)
          .update(String(row.user_id)+':'+String(row.blog_id)).digest('hex')
      }));
      const drafts=buildMonetizationCurationDraft(prepared);
      if(!drafts.length) {
        await client.query('COMMIT');
        res.setHeader('Cache-Control','no-store, private');
        return res.json({available:true,created:0,drafts:[],note:'Nenhuma coorte atingiu o mínimo de cinco blogs distintos com consentimento ativo e revisão aprovada.'});
      }
      const saved=[];
      for(const draft of drafts) {
        const cohort=draft.cohort;
        const cohortId=crypto.randomUUID();
        const evidence={
          approval_state_counts:cohort.approval_state_counts,
          ad_serving_state_counts:cohort.ad_serving_state_counts,
          historical_article_count_sample_size:0,
          median_verified_historical_article_count:null,
          source:'owner_consented_anonymized_observations',
          causal_claim:false
        };
        const inserted=await client.query(
          `INSERT INTO editorial_monetization_cohorts
             (id,niche,cohort_size,pattern_summary,supporting_evidence,confidence,status,created_at,updated_at)
           VALUES($1,$2,$3,$4,$5::jsonb,$6,'draft',now(),now())
           RETURNING id,niche,cohort_size,pattern_summary,confidence,status,created_at`,
          [cohortId,cohort.niche,cohort.cohort_size,cohort.pattern_summary,
           JSON.stringify(evidence),cohort.confidence]
        );
        await client.query(
          `INSERT INTO editorial_monetization_cohort_members(cohort_id,observation_id)
           SELECT $1,members.member_id::uuid FROM unnest($2::text[]) AS members(member_id)
           ON CONFLICT(observation_id) DO NOTHING`,
          [cohortId,draft.member_observation_ids]
        );
        const count=await client.query(
          'SELECT COUNT(*)::integer AS size FROM editorial_monetization_cohort_members WHERE cohort_id=$1',
          [cohortId]
        );
        if(count.rows[0].size<5) {
          await client.query('DELETE FROM editorial_monetization_cohort_members WHERE cohort_id=$1',[cohortId]);
          await client.query('DELETE FROM editorial_monetization_cohorts WHERE id=$1',[cohortId]);
          continue;
        }
        const final=await client.query(
          'UPDATE editorial_monetization_cohorts SET cohort_size=$2,updated_at=now() WHERE id=$1 RETURNING id,niche,cohort_size,pattern_summary,confidence,status',
          [cohortId,count.rows[0].size]
        );
        saved.push(final.rows[0]);
      }
      await client.query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.user.id,'monetization_cohort_drafts_created',JSON.stringify({count:saved.length,niches:saved.map(item=>item.niche)})]
      );
      await client.query('COMMIT');
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,created:saved.length,drafts:saved,note:'Rascunhos agregados; nenhuma observação individual nem identidade de assinante foi incluída. A aprovação final exige revisão administrativa separada.'});
    } catch(error) {
      if(client)await client.query('ROLLBACK').catch(()=>{});
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({available:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    } finally {
      client?.release();
    }
  });

  router.get('/admin/monetization/cohorts',currentUser,requireEditorialIntelligenceAdmin,async(req,res,next)=>{
    try {
      const cohorts=await query(
        `SELECT id,niche,subniche,cohort_size,observation_window_start,
                observation_window_end,pattern_summary,confidence,status,reviewed_at,created_at,updated_at
         FROM editorial_monetization_cohorts
         ORDER BY CASE status WHEN 'review' THEN 0 WHEN 'draft' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
                  updated_at DESC
         LIMIT 200`
      );
      res.setHeader('Cache-Control','no-store, private');
      return res.json({available:true,items:cohorts.rows});
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({available:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    }
  });

  router.post('/admin/monetization/cohorts/:id/review',currentUser,requireCsrf,requireEditorialIntelligenceAdmin,async(req,res,next)=>{
    const id=String(req.params.id||'');
    const decision=req.body?.decision;
    const reason=String(req.body?.reason||'').replace(/[\\u0000-\\u001f\\u007f]/g,'').trim().slice(0,500);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||
       !['approve','retire'].includes(decision)||reason.length<8)
      return res.status(400).json({reviewed:false,reason:'valid_cohort_decision_and_review_reason_required'});
    let client;
    try {
      client=await pool.connect();
      await client.query('BEGIN');
      const nextStatus=decision==='approve'?'approved':'retired';
      const updated=await client.query(
        `UPDATE editorial_monetization_cohorts c
         SET cohort_size=(
               SELECT COUNT(DISTINCT o.blog_id)::integer
               FROM editorial_monetization_cohort_members m
               JOIN editorial_monetization_observations o ON o.id=m.observation_id
               JOIN editorial_monetization_learning_consents consent
                 ON consent.user_id=o.user_id AND consent.blog_id=o.blog_id AND consent.revoked_at IS NULL
               WHERE m.cohort_id=c.id AND o.status='approved_for_aggregation'
                 AND o.share_anonymized=TRUE AND o.consented_at IS NOT NULL
             ),
             status=$2,reviewed_by=$3,reviewed_at=now(),updated_at=now()
         WHERE c.id=$1 AND c.status IN ('draft','review')
           AND ($2='retired' OR (
             SELECT COUNT(DISTINCT o.blog_id)
             FROM editorial_monetization_cohort_members m
             JOIN editorial_monetization_observations o ON o.id=m.observation_id
             JOIN editorial_monetization_learning_consents consent
               ON consent.user_id=o.user_id AND consent.blog_id=o.blog_id AND consent.revoked_at IS NULL
             WHERE m.cohort_id=c.id AND o.status='approved_for_aggregation'
               AND o.share_anonymized=TRUE AND o.consented_at IS NOT NULL
           )>=5)
         RETURNING c.id,c.niche,c.cohort_size,c.status,c.confidence`,
        [id,nextStatus,req.user.id]
      );
      if(!updated.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({reviewed:false,reason:'cohort_not_reviewable_or_below_minimum'});
      }
      await client.query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.user.id,decision==='approve'?'monetization_cohort_approved':'monetization_cohort_retired',
          JSON.stringify({cohortId:id,reason})]
      );
      await client.query('COMMIT');
      res.setHeader('Cache-Control','no-store, private');
      return res.json({reviewed:true,item:updated.rows[0]});
    } catch(error) {
      if(client)await client.query('ROLLBACK').catch(()=>{});
      if(error?.code==='42P01'||error?.code==='42703')
        return res.status(503).json({reviewed:false,reason:'monetization_observatory_schema_pending'});
      return next(error);
    } finally {
      client?.release();
    }
  });

  return router;
}
