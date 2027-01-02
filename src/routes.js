import express from 'express';
import crypto from 'node:crypto';
import { ZipArchive } from 'archiver';
import { google } from 'googleapis';
import { createZipImportRouter } from './zip-import.js';
import { pool, query } from './db.js';
import {
  encryptSecret,
  decryptSecret,
  getTokenEncryptionKey,
  randomToken,
  sha256,
  safeEqual,
  stripHtml
} from './security.js';
import {
  BLOGGER_SCOPE,
  BLOGGER_READONLY_SCOPE,
  oauthClient,
  listBlogs,
  listPosts,
  listPages,
  getPost,
  updatePost,
  getPage,
  updatePage
} from './blogger.js';
import { analyzePosts, analyzeCrossBlogPosts } from './analysis.js';
import { inferBlogProfile } from './blog-profile.js';
import { extractHeroImageUrl } from './hero-image.js';
import { analyzeOnPageSeo } from './on-page-audit.js';
import { analyzePageEditorialQuality } from './page-editorial-audit.js';
import { proposeArticleCorrections, inspectAutomaticCorrectionCandidates } from './automatic-correction-rules.js';
import { countChangedSections } from './diff-count.js';
import { createBloggerSyncService } from './blogger-sync.js';
import { transitionProposalStatus, compareProposalRemoteHtml } from './proposal-lifecycle.js';
import { hashBackupHtml, verifyProposalBackupIntegrity, proposalBackupIntegritySchemaReady } from './proposal-backup-integrity.js';
import { parsePositiveBigIntId } from './route-ids.js';
import { createProposalReconciliationRouter } from './proposal-reconciliation.js';
import { catalogPaginationClause } from './catalog-pagination.js';
import { normalizeGa4Url, ga4PageviewKey, mapGa4PageviewRows } from './ga4-pageviews.js';
import { normalizeBloggerPageViews } from './blogger-pageviews.js';
import { SEARCH_CONSOLE_SCOPE, createSearchConsoleRouter } from './search-console.js';
import { createIndexingRecoveryRouter } from './indexing-recovery.js';
import { createPageSpeedRouter } from './pagespeed-routes.js';
import { createPageProposalsRouter } from './page-proposals.js';
import { createAdsenseObservatoryRouter } from './adsense-observatory-oauth.js';
import { buildPageSpeedHtmlPreview } from './pagespeed-html-preview.js';
import { normalizePageSpeedUrl } from './pagespeed.js';
import { buildClaudeEditorialPackage, buildEditorialDraft, normalizeEditorialSources, validateClaudeEditorialResponse } from './claude-editorial.js';
import { assessEditorialCatalogReadiness } from './editorial-readiness.js';
import { validateGlobalEditorialAssets, renderEditorialDesignTokens, buildEditorialExportBundle, applyEditorialDraftCss } from './editorial-asset-library.js';
import { buildChatGptEditorialPrompt } from './chatgpt-editorial.js';
import { extractEditorialArchitecture, extractEmbeddedEditorialAssets, formatEditorialArchitectureOutline } from './editorial-html-architecture.js';
import { createAutoApplyQueueRouter } from './auto-apply-queue.js';
import { mergeOAuthScopes, hasBloggerReadScope, hasBloggerWriteScope } from './blogger-oauth-scopes.js';
import { createBloggerWriteOAuthState, verifyBloggerWriteOAuthState } from './blogger-oauth-state.js';

export const router = express.Router();
router.use('/auto-apply', createAutoApplyQueueRouter({ query, pool, currentUser, requireCsrf }));
router.use(createAdsenseObservatoryRouter({ query, pool, currentUser, requireCsrf, oauthClient, encryptSecret, decryptSecret, getTokenEncryptionKey, audit }));

const SESSION_MS = 14 * 24 * 60 * 60 * 1000;

function createOAuthState() {
  const issuedAt = Date.now().toString();
  const nonce = randomToken();
  const payload = `${issuedAt}.${nonce}`;
  const key = getTokenEncryptionKey();
  const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

const ANALYTICS_READONLY_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

function createBloggerWriteState(userId, sessionHash) {
  return createBloggerWriteOAuthState({
    userId,
    sessionHash,
    key: getTokenEncryptionKey(),
    nonce: randomToken()
  });
}

function createAnalyticsOAuthState(userId, sessionHash) {
  const issuedAt = Date.now().toString();
  const nonce = randomToken();
  const payload = `analytics.${userId}.${sessionHash}.${issuedAt}.${nonce}`;
  const signature = crypto.createHmac('sha256', getTokenEncryptionKey())
    .update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyAnalyticsOAuthState(state) {
  if (typeof state !== 'string') return null;
  const parts = state.split('.');
  if (parts.length !== 6 || parts[0] !== 'analytics') return null;
  const [, userId, sessionHash, issuedAt, nonce, signature] = parts;
  if (!/^[1-9]\d*$/.test(userId) || !/^[a-f0-9]{64}$/.test(sessionHash) ||
      !/^\d{13}$/.test(issuedAt) || !/^[A-Za-z0-9_-]{40,}$/.test(nonce) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const age = Date.now() - Number(issuedAt);
  if (age < 0 || age > 10 * 60 * 1000) return null;
  const payload = parts.slice(0, 5).join('.');
  const expected = crypto.createHmac('sha256', getTokenEncryptionKey())
    .update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  return { userId, sessionHash };
}

function createSearchConsoleOAuthState(userId, sessionHash, write = false) {
  const issuedAt = Date.now().toString();
  const nonce = randomToken();
  const payload = `${write ? 'searchconsolewrite' : 'searchconsole'}.${userId}.${sessionHash}.${issuedAt}.${nonce}`;
  const signature = crypto.createHmac('sha256', getTokenEncryptionKey()).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySearchConsoleOAuthState(state) {
  if (typeof state !== 'string') return null;
  const parts = state.split('.');
  if (parts.length !== 6 || !['searchconsole', 'searchconsolewrite'].includes(parts[0])) return null;
  const [, userId, sessionHash, issuedAt, nonce, signature] = parts;
  if (!/^[1-9]\d*$/.test(userId) || !/^[a-f0-9]{64}$/.test(sessionHash) ||
      !/^\d{13}$/.test(issuedAt) || !/^[A-Za-z0-9_-]{40,}$/.test(nonce) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const age = Date.now() - Number(issuedAt);
  if (age < 0 || age > 10 * 60 * 1000) return null;
  const payload = parts.slice(0, 5).join('.');
  const expected = crypto.createHmac('sha256', getTokenEncryptionKey()).update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  return { userId, sessionHash, write: parts[0] === 'searchconsolewrite' };
}

async function handleSearchConsoleOAuthCallback(req, res) {
  const state = verifySearchConsoleOAuthState(req.query.state);
  const sid = req.cookies?.sid;
  if (!state || !sid || sha256(sid) !== state.sessionHash) {
    return res.status(400).send('A validação do Search Console falhou. A conexão Blogger e o Analytics não foram alterados.');
  }
  const session = await query(
    `SELECT u.id,u.google_sub FROM user_sessions s
     JOIN app_users u ON u.id=s.user_id
     WHERE s.id_hash=$1 AND s.user_id=$2 AND s.expires_at>now()`,
    [state.sessionHash, state.userId]
  );
  if (!session.rowCount) return res.status(401).send('Sua sessão expirou. Entre novamente e tente autorizar o Search Console.');
  if (typeof req.query.error === 'string') return res.redirect('/indexing.html?gsc=cancelled');
  if (typeof req.query.code !== 'string') return res.status(400).send('O Google não retornou o código de autorização do Search Console.');

  const client = oauthClient();
  const { tokens } = await client.getToken(req.query.code);
  client.setCredentials(tokens);
  const { data: googleProfile } = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
  if (!googleProfile?.id || googleProfile.id !== session.rows[0].google_sub) {
    return res.status(403).send('A conta Google autorizada não corresponde à conta Blogger conectada. Nenhuma credencial foi alterada.');
  }
  if (!tokens?.access_token) return res.redirect('/indexing.html?gsc=failed');
  const granted = String(tokens.scope || '').split(' ').filter(Boolean);
  const requiredScope = state.write ? 'https://www.googleapis.com/auth/webmasters' : SEARCH_CONSOLE_SCOPE;
  if (!granted.includes(requiredScope)) {
    return res.redirect('/indexing.html?gsc=scope_missing');
  }
  const prior = await query(
    'SELECT encrypted_refresh_token, scopes FROM oauth_tokens WHERE user_id=$1',
    [state.userId]
  );
  if (!prior.rowCount || !prior.rows[0].encrypted_refresh_token) {
    return res.status(409).send('A conexão Blogger existente não foi encontrada. Nenhuma credencial foi substituída.');
  }
  decryptSecret(prior.rows[0].encrypted_refresh_token);
  const refresh = tokens.refresh_token ? encryptSecret(tokens.refresh_token) : prior.rows[0].encrypted_refresh_token;
  const scopes = [...new Set([
    ...(Array.isArray(prior.rows[0].scopes) ? prior.rows[0].scopes : []),
    ...granted,
    requiredScope
  ])];
  await query(
    `UPDATE oauth_tokens SET encrypted_access_token=$1,encrypted_refresh_token=$2,
      token_expiry=COALESCE($3,token_expiry),scopes=$4,updated_at=now() WHERE user_id=$5`,
    [encryptSecret(tokens.access_token), refresh,
      tokens.expiry_date ? new Date(tokens.expiry_date) : null, scopes, state.userId]
  );
  await audit(state.userId, 'google_search_console_readonly_authorized');
  return res.redirect(state.write ? '/indexing.html?gsc=write_connected' : '/indexing.html?gsc=connected');
}

async function handleBloggerWriteOAuthCallback(req, res) {
  const state = verifyBloggerWriteOAuthState(req.query.state, getTokenEncryptionKey());
  const sid = req.cookies?.sid;
  if (!state || !sid || sha256(sid) !== state.sessionHash) {
    return res.status(400).send('A validação da autorização de escrita do Blogger falhou. Sua conexão atual não foi alterada.');
  }

  const session = await query(
    `SELECT u.id,u.google_sub FROM user_sessions s
     JOIN app_users u ON u.id=s.user_id
     WHERE s.id_hash=$1 AND s.user_id=$2 AND s.expires_at>now()`,
    [state.sessionHash, state.userId]
  );
  if (!session.rowCount) {
    return res.status(401).send('Sua sessão expirou. Entre novamente e solicite a permissão de escrita.');
  }

  // Consume the signed state atomically before exchanging the authorization code.
  const consumed = await query(
    `UPDATE oauth_pending_states SET consumed_at=now()
     WHERE state_hash=$1 AND user_id=$2 AND session_hash=$3
       AND purpose='blogger_write' AND expires_at>now() AND consumed_at IS NULL
     RETURNING user_id`,
    [sha256(req.query.state), state.userId, state.sessionHash]
  );
  if (!consumed.rowCount) {
    return res.status(400).send('Esta autorização já foi usada ou expirou. Solicite uma nova autorização.');
  }

  if (typeof req.query.error === 'string') {
    return res.redirect('/settings.html?bloggerWrite=cancelled');
  }
  if (typeof req.query.code !== 'string') {
    return res.status(400).send('O Google não retornou o código de autorização. Nenhuma permissão foi alterada.');
  }

  const client = oauthClient();
  const { tokens } = await client.getToken(req.query.code);
  if (!tokens?.access_token) {
    return res.redirect('/settings.html?bloggerWrite=failed');
  }
  client.setCredentials(tokens);
  const { data: profile } = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
  if (!profile?.id || profile.id !== session.rows[0].google_sub) {
    return res.status(403).send('A conta Google autorizada não corresponde à conta conectada. Nenhuma credencial foi alterada.');
  }

  const prior = await query(
    'SELECT encrypted_refresh_token,scopes FROM oauth_tokens WHERE user_id=$1',
    [state.userId]
  );
  if (!prior.rowCount || !prior.rows[0].encrypted_refresh_token) {
    return res.status(409).send('A conexão Blogger existente não foi encontrada. Nenhuma credencial foi substituída.');
  }
  const granted = mergeOAuthScopes([], tokens.scope || '');
  if (!hasBloggerWriteScope(granted)) {
    return res.redirect('/settings.html?bloggerWrite=scope_missing');
  }

  let refresh;
  if (tokens.refresh_token) {
    refresh = encryptSecret(tokens.refresh_token);
  } else {
    // Reuse the prior refresh token only after proving it is decryptable.
    decryptSecret(prior.rows[0].encrypted_refresh_token);
    refresh = prior.rows[0].encrypted_refresh_token;
  }
  const scopes = mergeOAuthScopes(prior.rows[0].scopes, granted);

  await query(
    `UPDATE oauth_tokens SET encrypted_access_token=$1,
       encrypted_refresh_token=$2, token_expiry=COALESCE($3,token_expiry),
       scopes=$4, updated_at=now() WHERE user_id=$5`,
    [
      encryptSecret(tokens.access_token),
      refresh,
      tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      scopes,
      state.userId
    ]
  );
  await audit(state.userId, 'google_blogger_write_authorized');
  return res.redirect('/settings.html?bloggerWrite=connected');
}

async function handleAnalyticsOAuthCallback(req, res) {
  const state = verifyAnalyticsOAuthState(req.query.state);
  const sid = req.cookies?.sid;
  if (!state || !sid || sha256(sid) !== state.sessionHash) {
    return res.status(400).send('A validação da autorização do Analytics falhou. A conexão Blogger não foi alterada.');
  }
  const session = await query(
    `SELECT u.id,u.google_sub FROM user_sessions s
     JOIN app_users u ON u.id=s.user_id
     WHERE s.id_hash=$1 AND s.user_id=$2 AND s.expires_at>now()`,
    [state.sessionHash, state.userId]
  );
  if (!session.rowCount) {
    return res.status(401).send('Sua sessão expirou. Entre novamente e tente autorizar o Analytics.');
  }
  if (typeof req.query.error === 'string') {
    return res.redirect('/settings.html?ga4=cancelled');
  }
  if (typeof req.query.code !== 'string') {
    return res.status(400).send('O Google não retornou o código de autorização do Analytics.');
  }

  const client = oauthClient();
  const { tokens } = await client.getToken(req.query.code);
  client.setCredentials(tokens);
  const { data: googleProfile } = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
  if (!googleProfile?.id || googleProfile.id !== session.rows[0].google_sub) {
    return res.status(403).send('A conta Google autorizada não corresponde à conta Blogger conectada. Nenhuma credencial foi alterada.');
  }
  if (!tokens?.access_token) {
    return res.redirect('/settings.html?ga4=failed');
  }
  const granted = String(tokens.scope || '').split(' ').filter(Boolean);
  if (!granted.includes(ANALYTICS_READONLY_SCOPE)) {
    return res.redirect('/settings.html?ga4=scope_missing');
  }

  const prior = await query(
    'SELECT encrypted_refresh_token, scopes FROM oauth_tokens WHERE user_id=$1',
    [state.userId]
  );
  if (!prior.rowCount || !prior.rows[0].encrypted_refresh_token) {
    return res.status(409).send('A conexão Blogger existente não foi encontrada. Nenhuma credencial foi substituída.');
  }
  // Verify the existing refresh token remains decryptable before preserving it.
  decryptSecret(prior.rows[0].encrypted_refresh_token);
  const refresh = tokens.refresh_token
    ? encryptSecret(tokens.refresh_token)
    : prior.rows[0].encrypted_refresh_token;
  const scopes = [...new Set([
    ...(Array.isArray(prior.rows[0].scopes) ? prior.rows[0].scopes : []),
    ...granted,
    ANALYTICS_READONLY_SCOPE
  ])];

  await query(
    `UPDATE oauth_tokens SET
       encrypted_access_token=$1,
       encrypted_refresh_token=$2,
       token_expiry=COALESCE($3,token_expiry),
       scopes=$4,
       updated_at=now()
     WHERE user_id=$5`,
    [
      encryptSecret(tokens.access_token),
      refresh,
      tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      scopes,
      state.userId
    ]
  );
  await audit(state.userId, 'google_analytics_readonly_authorized');
  return res.redirect('/settings.html?ga4=connected');
}

function oauthStateFailureReason(state) {
  if (typeof state !== 'string') return 'state_missing_or_not_string';
  const parts = state.split('.');
  if (parts.length !== 3) return 'state_format_invalid';
  const [issuedAt, nonce, signature] = parts;
  if (!/^\d{13}$/.test(issuedAt)) return 'timestamp_format_invalid';
  if (!/^[A-Za-z0-9_-]{40,}$/.test(nonce)) return 'nonce_format_invalid';
  const age = Date.now() - Number(issuedAt);
  if (age < 0) return 'state_from_future';
  if (age > 10 * 60 * 1000) return 'state_expired';
  let encryptionKey;
  try {
    encryptionKey = getTokenEncryptionKey();
  } catch {
    return 'encryption_key_missing_or_invalid';
  }
  if (!/^[A-Za-z0-9_-]+$/.test(signature)) return 'signature_format_invalid';
  const payload = `${issuedAt}.${nonce}`;
  const expected = crypto.createHmac('sha256', encryptionKey).update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length) return 'signature_length_invalid';
  return crypto.timingSafeEqual(received, expected) ? null : 'signature_mismatch';
}


const cookieOptions = {
  httpOnly: true,
  secure: process.env.COOKIE_SECURE === 'true',
  sameSite: 'lax',
  path: '/'
};

export async function currentUser(req, res, next) {
  try {
    const sid = req.cookies?.sid;

    if (!sid) {
      return res.status(401).json({ error: 'not_authenticated' });
    }

    const r = await query(
      `SELECT u.id,u.email,u.display_name,s.csrf_hash
       FROM user_sessions s
       JOIN app_users u ON u.id=s.user_id
       WHERE s.id_hash=$1 AND s.expires_at>now()`,
      [sha256(sid)]
    );

    if (!r.rowCount) {
      return res.status(401).json({ error: 'session_expired' });
    }

    req.user = r.rows[0];
    req.sessionHash = sha256(sid);

    next();
  } catch (e) {
    next(e);
  }
}

export function requireCsrf(req, res, next) {
  const token = req.get('x-csrf-token') || req.body?._csrf;

  if (!token || !safeEqual(sha256(token), req.user.csrf_hash)) {
    return res.status(403).json({ error: 'csrf_invalid' });
  }

  next();
}

export async function authForUser(userId) {
  const r = await query(
    'SELECT * FROM oauth_tokens WHERE user_id=$1',
    [userId]
  );

  if (!r.rowCount) {
    throw new Error('Google Blogger não conectado.');
  }

  const row = r.rows[0];
  const client = oauthClient();

  client.setCredentials({
    access_token: decryptSecret(row.encrypted_access_token),
    refresh_token: decryptSecret(row.encrypted_refresh_token),
    expiry_date: row.token_expiry
      ? new Date(row.token_expiry).getTime()
      : undefined
  });

  client.on('tokens', async tokens => {
    try {
      await query(
        `UPDATE oauth_tokens SET
          encrypted_access_token=COALESCE($1,encrypted_access_token),
          encrypted_refresh_token=COALESCE($2,encrypted_refresh_token),
          token_expiry=COALESCE($3,token_expiry),
          updated_at=now()
         WHERE user_id=$4`,
        [
          tokens.access_token
            ? encryptSecret(tokens.access_token)
            : null,
          tokens.refresh_token
            ? encryptSecret(tokens.refresh_token)
            : null,
          tokens.expiry_date
            ? new Date(tokens.expiry_date)
            : null,
          userId
        ]
      );
    } catch (e) {
      console.error('[token-refresh-persist]', e.message);
    }
  });

  return client;
}

async function audit(userId, eventType, details = {}) {
  await query(
    'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
    [
      userId,
      eventType,
      JSON.stringify(details)
    ]
  );
}


async function runEnabledFeedChecks(userId, onlyBlogId = null) {
  const enabled = await query(
    `SELECT b.id, b.name
     FROM blogs b
     JOIN editorial_selected_blogs selected
       ON selected.user_id=b.user_id AND selected.blog_id=b.id
     JOIN LATERAL (
       SELECT event_type
       FROM audit_events
       WHERE user_id=b.user_id
         AND details->>'blogId'=b.id::text
         AND event_type IN ('feed_monitoring_enabled','feed_monitoring_disabled')
       ORDER BY created_at DESC, id DESC
       LIMIT 1
     ) setting ON setting.event_type='feed_monitoring_enabled'
     WHERE b.user_id=$1 AND b.id=selected.blog_id
       AND ($2::bigint IS NULL OR b.id=$2)
     ORDER BY b.id`,
    [userId, onlyBlogId]
  );
  const results = [];
  for (const blog of enabled.rows) {
    const documents = await query(
      `SELECT id,title,url,content_html,content_text,'article' AS document_type
       FROM posts
       WHERE user_id=$1 AND blog_id=$2
       UNION ALL
       SELECT id,title,url,content_html,content_text,'page' AS document_type
       FROM pages
       WHERE user_id=$1 AND blog_id=$2
       ORDER BY document_type,id`,
      [userId, blog.id]
    );
    // Posts and pages use separate tables and may share numeric IDs.
    // Prefix IDs before pairwise analysis so findings never conflate documents.
    const analysisDocuments = documents.rows.map(item => ({
      ...item,
      id: item.document_type + ':' + String(item.id)
    }));
    const findings = analyzePosts(analysisDocuments);
    const articles = documents.rows.filter(item => item.document_type === 'article').length;
    const pages = documents.rows.filter(item => item.document_type === 'page').length;
    const totalDocuments = documents.rows.length;
    await query(
      `INSERT INTO analysis_runs(user_id,blog_id,result)
       VALUES($1,$2,$3)`,
      [userId, blog.id, JSON.stringify({
        findings,
        monitored: true,
        source: 'feed_sync',
        articles,
        pages,
        totalDocuments,
        checked_at: new Date().toISOString()
      })]
    );
    await audit(userId, 'feed_monitoring_check', {
      blogId: String(blog.id),
      articles,
      pages,
      totalDocuments,
      findings: findings.length
    });
    results.push({ blogId: blog.id, articles, pages, totalDocuments, findings: findings.length });
  }
  return results;
}

const bloggerSync = createBloggerSyncService({
  pool,
  query,
  authForUser,
  listBlogs,
  listPosts,
  listPages,
  stripHtml
});

async function refreshGlobalBlogProfile(userId, blogId) {
  try {
    const blogResult=await query(
      `SELECT id,name,url,blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2`,
      [blogId,userId]);
    if(!blogResult.rowCount)return {skipped:true,reason:'blog_not_owned'};
    const blog=blogResult.rows[0];
    const docs=await query(
      `SELECT 'article:'||id::text AS id,title,
              LEFT(COALESCE(NULLIF(content_text,''),content_html,''),6000) AS content_text,updated_at
       FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
       UNION ALL
       SELECT 'page:'||id::text AS id,title,
              LEFT(COALESCE(NULLIF(content_text,''),content_html,''),6000) AS content_text,updated_at
       FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
       ORDER BY id LIMIT 4001`,
      [userId,blogId]);
    if(docs.rowCount>4000)return {skipped:true,reason:'catalog_too_large'};
    let metadata=blog;
    try{
      const auth=await authForUser(userId);
      const detail=await google.blogger({version:'v3',auth}).blogs.get({blogId:blog.blogger_blog_id});
      metadata={...blog,description:detail.data?.description||'',locale:detail.data?.locale||null};
    }catch(error){console.warn('[blog-profile-metadata-unavailable]',error?.code||error?.message||'unknown');}
    const inferred=inferBlogProfile(docs.rows,metadata);
    const fingerprint=sha256(docs.rows.map(item=>[
      item.id,item.title||'',item.updated_at?new Date(item.updated_at).toISOString():'',
      sha256(String(item.content_text||''))
    ].join('|')).join('\n'));
    await query(
      `INSERT INTO editorial_blog_profiles
        (user_id,blog_id,detected_profile,evidence,source_fingerprint,scan_status,confidence,scanned_documents,last_scanned_at)
       VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,now())
       ON CONFLICT(user_id,blog_id) DO UPDATE SET
         detected_profile=EXCLUDED.detected_profile,evidence=EXCLUDED.evidence,
         source_fingerprint=EXCLUDED.source_fingerprint,scan_status=EXCLUDED.scan_status,
         confidence=EXCLUDED.confidence,scanned_documents=EXCLUDED.scanned_documents,
         last_scanned_at=now(),updated_at=now()`,
      [userId,blogId,JSON.stringify(inferred),JSON.stringify(inferred.evidence),fingerprint,
       docs.rowCount?'ready':'partial',inferred.confidence,docs.rowCount]);
    await audit(userId,'editorial_blog_profile_refreshed',{
      blogId:String(blogId),documents:docs.rowCount,language:inferred.language,niche:inferred.niche
    });
    return {ok:true,documents:docs.rowCount,profile:inferred};
  }catch(error){
    if(error?.code==='42P01')return {skipped:true,reason:'profile_migration_pending'};
    console.warn('[blog-profile-refresh-failed]',error?.code||error?.message||'unknown');
    return {skipped:true,reason:'profile_refresh_failed'};
  }
}

export async function refreshBloggerCatalog(userId, bloggerBlogId = null) {
  // Every sync path, including MCP and manual single-blog sync, must obey
  // the account's persisted single-Blogger selection.
  let selected;
  try {
    selected = await query(
      `SELECT b.id, b.blogger_blog_id
       FROM editorial_selected_blogs s
       JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
       WHERE s.user_id=$1
       LIMIT 1`,
      [userId]
    );
  } catch (error) {
    if (error?.code === '42P01') {
      return { skipped: true, reason: 'selected_blog_schema_pending', successful_blogs: 0, failed_blogs: 0 };
    }
    throw error;
  }
  if (!selected.rowCount) {
    return { skipped: true, reason: 'selected_blog_required', successful_blogs: 0, failed_blogs: 0 };
  }
  const selectedBlog = selected.rows[0];
  if (bloggerBlogId && String(bloggerBlogId) !== String(selectedBlog.blogger_blog_id)) {
    return { skipped: true, reason: 'selected_blog_mismatch', successful_blogs: 0, failed_blogs: 0 };
  }
  const result = await bloggerSync.syncBlog(userId, selectedBlog.blogger_blog_id);
  await refreshGlobalBlogProfile(userId, selectedBlog.id);
  await runEnabledFeedChecks(userId, selectedBlog.id);
  return result;
}


/*
 * Rotas estáticas de reconciliação precisam ser registradas antes
 * do GET /proposals/:id do router de importação ZIP, para que
 * "reconciliation" nunca seja interpretado como um ID bigint.
 */
router.use(createProposalReconciliationRouter({
  pool, stripHtml, currentUser, requireCsrf, query, authForUser, getPost, audit
}));

/*
 * ============================================================
 * ROUTER DE IMPORTAÇÃO ZIP
 * ============================================================
 */

router.use(createZipImportRouter({
  currentUser,
  requireCsrf,
  audit
}));


// The batch UI/API has been retired. Historical database records are intentionally preserved.

router.use(createPageProposalsRouter({
  pool, query, currentUser, requireCsrf, authForUser, getPage, updatePage, stripHtml, audit
}));


function safeFileName(name, fallback = 'artigo') {
  let value = String(name || fallback)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

  if (!value) {
    value = fallback;
  }

  if (value.length > 100) {
    value = value.slice(0, 100).replace(/-+$/, '');
  }

  return value;
}

function uniqueFileName(baseName, usedNames) {
  let name = `${baseName}.html`;
  let counter = 2;

  while (usedNames.has(name.toLowerCase())) {
    name = `${baseName}-${counter}.html`;
    counter++;
  }

  usedNames.add(name.toLowerCase());

  return name;
}


function logOAuthStartFailure(stage, error) {
  const rawKey = process.env.TOKEN_ENCRYPTION_KEY || '';
  const normalizedKey = rawKey.trim();
  const hexCharacterCount = (normalizedKey.match(/[a-f0-9]/gi) || []).length;
  const whitespaceCharacterCount = (normalizedKey.match(/\\s/g) || []).length;
  const nonAsciiCharacterCount = (normalizedKey.match(/[^\\x00-\\x7F]/g) || []).length;
  console.error('[oauth-start] failed', JSON.stringify({
    stage,
    errorName: error?.name || 'Error',
    errorCode: error?.code || null,
    errorMessage:
      error?.message === 'TOKEN_ENCRYPTION_KEY deve conter 64 caracteres hexadecimais.'
        ? error.message
        : null,
    diagnostics: {
      encryptionKeyPresent: Boolean(normalizedKey),
      encryptionKeyLength: normalizedKey.length,
      encryptionKeyFormatValid: /^[a-f0-9]{64}$/i.test(normalizedKey),
      encryptionKeyHexCharacterCount: hexCharacterCount,
      encryptionKeyNonHexCharacterCount: normalizedKey.length - hexCharacterCount,
      encryptionKeyWhitespaceCharacterCount: whitespaceCharacterCount,
      encryptionKeyNonAsciiCharacterCount: nonAsciiCharacterCount,
      googleClientIdPresent: Boolean(process.env.GOOGLE_CLIENT_ID),
      googleClientSecretPresent: Boolean(process.env.GOOGLE_CLIENT_SECRET),
      googleRedirectUriPresent: Boolean(process.env.GOOGLE_REDIRECT_URI)
    }
  }));
}

router.post('/integrations/search-console/authorize-sitemap', currentUser, requireCsrf, (req, res, next) => {
  try {
    const client = oauthClient();
    const state = createSearchConsoleOAuthState(req.user.id, req.sessionHash, true);
    const url = client.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: ['https://www.googleapis.com/auth/webmasters'],
      state
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ authorizationUrl: url });
  } catch (error) { next(error); }
});

router.post('/integrations/search-console/authorize', currentUser, requireCsrf, (req, res, next) => {
  try {
    const client = oauthClient();
    const state = createSearchConsoleOAuthState(req.user.id, req.sessionHash);
    const url = client.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: [SEARCH_CONSOLE_SCOPE],
      state
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ authorizationUrl: url });
  } catch (error) { next(error); }
});

router.post('/integrations/google/blogger/write/authorize', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const prior = await query(
      'SELECT encrypted_refresh_token,scopes FROM oauth_tokens WHERE user_id=$1',
      [req.user.id]
    );
    if (!prior.rowCount || !prior.rows[0].encrypted_refresh_token) {
      return res.status(409).json({ error: 'google_connection_not_found' });
    }
    const scopes = Array.isArray(prior.rows[0].scopes) ? prior.rows[0].scopes : [];
    if (hasBloggerWriteScope(scopes)) {
      return res.json({ alreadyAuthorized: true });
    }
    const schema = await query("SELECT to_regclass('public.oauth_pending_states') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) {
      return res.status(503).json({ error: 'blogger_oauth_upgrade_migration_pending' });
    }
    await query(
      "DELETE FROM oauth_pending_states WHERE expires_at < now() - interval '1 day' OR consumed_at < now() - interval '1 day'"
    );
    const state = createBloggerWriteState(req.user.id, req.sessionHash);
    await query(
      `INSERT INTO oauth_pending_states(state_hash,user_id,session_hash,purpose,expires_at)
       VALUES($1,$2,$3,'blogger_write',now()+interval '10 minutes')`,
      [sha256(state), req.user.id, req.sessionHash]
    );
    const client = oauthClient();
    const authorizationUrl = client.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: [BLOGGER_SCOPE],
      state
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ authorizationUrl, expiresInSeconds: 600 });
  } catch (error) {
    next(error);
  }
});

router.post('/integrations/google/analytics/authorize', currentUser, requireCsrf, (req, res, next) => {
  try {
    const client = oauthClient();
    const state = createAnalyticsOAuthState(req.user.id, req.sessionHash);
    const url = client.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: [ANALYTICS_READONLY_SCOPE],
      state
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ authorizationUrl: url });
  } catch (error) {
    next(error);
  }
});

router.get('/auth/google', (req, res) => {
  let state;
  try {
    state = createOAuthState();
  } catch (error) {
    logOAuthStartFailure('createOAuthState', error);
    return res.status(500).send('Não foi possível iniciar a conexão Google. Consulte os logs técnicos do serviço.');
  }

  let c;
  try {
    c = oauthClient();
  } catch (error) {
    logOAuthStartFailure('oauthClient', error);
    return res.status(500).send('Não foi possível iniciar a conexão Google. Consulte os logs técnicos do serviço.');
  }

  let authUrl;
  try {
    authUrl = c.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: ['openid', 'email', 'profile', BLOGGER_READONLY_SCOPE],
      state
    });
  } catch (error) {
    logOAuthStartFailure('generateAuthUrl', error);
    return res.status(500).send('Não foi possível iniciar a conexão Google. Consulte os logs técnicos do serviço.');
  }

  let redirectUri;
  try {
    redirectUri = new URL(authUrl).searchParams.get('redirect_uri');
  } catch (error) {
    logOAuthStartFailure('parseAuthUrl', error);
    return res.status(500).send('Não foi possível iniciar a conexão Google. Consulte os logs técnicos do serviço.');
  }

  console.info('[oauth-start]', JSON.stringify({
    requestHost: req.get('host') || null,
    configuredRedirectUri: process.env.GOOGLE_REDIRECT_URI || null,
    authorizationRedirectUri: redirectUri || null
  }));
  return res.redirect(authUrl);
});


router.get('/oauth/google/callback', async (req, res, next) => {
  if (typeof req.query.state === 'string' && req.query.state.startsWith('bloggerwrite.')) {
    try { return await handleBloggerWriteOAuthCallback(req, res); }
    catch (error) {
      console.error('[blogger-write-oauth-callback]', error?.code || error?.message || 'callback_failed');
      return res.redirect('/settings.html?bloggerWrite=failed');
    }
  }

  if (typeof req.query.state === 'string' && (req.query.state.startsWith('searchconsole.') || req.query.state.startsWith('searchconsolewrite.'))) {
    try { return await handleSearchConsoleOAuthCallback(req, res); }
    catch (error) {
      console.error('[search-console-oauth-callback]', error?.code || error?.message || 'callback_failed');
      return res.redirect('/indexing.html?gsc=failed');
    }
  }
  if (typeof req.query.state === 'string' && req.query.state.startsWith('analytics.')) {
    try { return await handleAnalyticsOAuthCallback(req, res); }
    catch (error) {
      console.error('[analytics-oauth-callback]', error?.code || error?.message || 'callback_failed');
      return res.redirect('/settings.html?ga4=failed');
    }
  }
  try {
    const { code, state, error: googleError } = req.query;
    console.info('[oauth-callback] received', JSON.stringify({
      requestHost: req.get('host') || null,
      configuredRedirectUri: process.env.GOOGLE_REDIRECT_URI || null,
      codePresent: typeof code === 'string',
      statePresent: typeof state === 'string',
      providerError: typeof googleError === 'string' ? googleError : null
    }));

    if (typeof googleError === 'string') {
      console.warn('[oauth-callback] provider_error', googleError);
      return res
        .status(400)
        .send('O Google não concluiu a autorização (' + googleError + '). Confira a configuração OAuth e tente novamente.');
    }

    const stateFailure = oauthStateFailureReason(state);
    if (stateFailure) {
      console.warn('[oauth-callback] invalid_state', JSON.stringify({
        reason: stateFailure,
        codePresent: typeof code === 'string'
      }));
      return res
        .status(400)
        .send('A validação de segurança do retorno Google falhou. O servidor registrou o motivo técnico.');
    }

    if (typeof code !== 'string') {
      console.warn('[oauth-callback] missing_code', {
        codeType: typeof code,
        stateValid: true
      });
      return res
        .status(400)
        .send('O Google retornou sem código de autorização. Verifique a configuração OAuth.');
    }

    const c = oauthClient();
    let tokens;
    try {
      ({ tokens } = await c.getToken(code));
    } catch (error) {
      console.error('[oauth-callback] token_exchange_failed', JSON.stringify({
        errorName: error?.name || 'Error',
        errorCode: error?.code || null,
        httpStatus: error?.response?.status || null
      }));
      throw error;
    }

    console.info('[oauth-callback] token_exchange_succeeded', JSON.stringify({
      accessTokenPresent: Boolean(tokens?.access_token),
      refreshTokenPresent: Boolean(tokens?.refresh_token),
      scopePresent: Boolean(tokens?.scope)
    }));
    c.setCredentials(tokens);

    const oauth2 = google.oauth2({
      version: 'v2',
      auth: c
    });

    const { data: profile } = await oauth2.userinfo.get();

    if (!profile.id || !profile.email) {
      return res
        .status(400)
        .send('Não foi possível identificar sua conta Google.');
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const u = await client.query(
        `INSERT INTO app_users(google_sub,email,display_name)
         VALUES($1,$2,$3)
         ON CONFLICT(google_sub)
         DO UPDATE SET
           email=EXCLUDED.email,
           display_name=EXCLUDED.display_name
         RETURNING id`,
        [
          profile.id,
          profile.email,
          profile.name || ''
        ]
      );

      const uid = u.rows[0].id;

      const prior = await client.query(
        'SELECT encrypted_refresh_token, scopes FROM oauth_tokens WHERE user_id=$1',
        [uid]
      );

      if (!tokens.access_token) {
        throw new Error(
          'Google não forneceu um novo token de acesso. Nenhuma credencial existente foi alterada; tente conectar novamente.'
        );
      }

      let refresh;
      if (tokens.refresh_token) {
        // A new refresh token is encrypted with the currently configured key.
        refresh = encryptSecret(tokens.refresh_token);
      } else if (prior.rows[0]?.encrypted_refresh_token) {
        // Reuse an existing token only when the current key can decrypt it.
        // This prevents silently carrying an unusable token across key rotation.
        try {
          decryptSecret(prior.rows[0].encrypted_refresh_token);
          refresh = prior.rows[0].encrypted_refresh_token;
        } catch {
          console.error('[oauth-callback] refresh_token_reauthorization_required', JSON.stringify({
            reason: 'stored_refresh_token_not_decryptable_with_current_key',
            newRefreshTokenPresent: false
          }));
          throw new Error(
            'A chave de criptografia foi alterada e o Google não enviou um novo token de renovação. A conexão antiga foi preservada. Revogue o acesso antigo do aplicativo na sua Conta Google e tente conectar novamente para emitir uma nova credencial.'
          );
        }
      } else {
        throw new Error(
          'Google não forneceu refresh token. Revogue o acesso antigo na conta Google e tente conectar novamente.'
        );
      }

      const grantedScopes = mergeOAuthScopes(prior.rows[0]?.scopes, tokens.scope || '');

      await client.query(
        `INSERT INTO oauth_tokens(
          user_id,
          encrypted_access_token,
          encrypted_refresh_token,
          token_expiry,
          scopes
        )
        VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(user_id)
        DO UPDATE SET
          encrypted_access_token=
            COALESCE(
              EXCLUDED.encrypted_access_token,
              oauth_tokens.encrypted_access_token
            ),
          encrypted_refresh_token=
            EXCLUDED.encrypted_refresh_token,
          token_expiry=
            EXCLUDED.token_expiry,
          scopes=
            EXCLUDED.scopes,
          updated_at=now()`,
        [
          uid,
          tokens.access_token
            ? encryptSecret(tokens.access_token)
            : null,
          refresh,
          tokens.expiry_date
            ? new Date(tokens.expiry_date)
            : null,
          grantedScopes
        ]
      );

      const sid = randomToken();
      const csrf = randomToken();

      await client.query(
        `INSERT INTO user_sessions(
          id_hash,
          user_id,
          csrf_hash,
          expires_at
        )
        VALUES(
          $1,
          $2,
          $3,
          now()+interval '14 days'
        )`,
        [
          sha256(sid),
          uid,
          sha256(csrf)
        ]
      );

      await client.query('COMMIT');

      res.cookie(
        'sid',
        sid,
        {
          ...cookieOptions,
          maxAge: SESSION_MS
        }
      );

      res.cookie(
        'csrf',
        csrf,
        {
          httpOnly: false,
          secure: cookieOptions.secure,
          sameSite: 'lax',
          path: '/',
          maxAge: SESSION_MS
        }
      );

      await audit(uid, 'google_connected');

      res.redirect('/');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    next(e);
  }
});


router.get('/integrations/google-scopes', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      'SELECT scopes, updated_at FROM oauth_tokens WHERE user_id=$1 LIMIT 1',
      [req.user.id]
    );
    if (!result.rowCount) {
      return res.status(404).json({ error: 'google_connection_not_found' });
    }
    const scopes = Array.isArray(result.rows[0].scopes)
      ? result.rows[0].scopes
      : [];
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blogger: hasBloggerReadScope(scopes),
      bloggerReadonly: scopes.includes(BLOGGER_READONLY_SCOPE),
      bloggerWrite: scopes.includes(BLOGGER_SCOPE),
      analyticsReadonly: scopes.includes('https://www.googleapis.com/auth/analytics.readonly'),
      analyticsFull: scopes.includes('https://www.googleapis.com/auth/analytics'),
      checkedAt: result.rows[0].updated_at
    });
  } catch (error) {
    next(error);
  }
});


async function listAccessibleGa4Properties(auth) {
  const analyticsAdmin = google.analyticsadmin({ version: 'v1beta', auth });
  const properties = [];
  let pageToken;
  do {
    const response = await analyticsAdmin.accountSummaries.list({
      pageSize: 200,
      ...(pageToken ? { pageToken } : {})
    });
    for (const account of response.data.accountSummaries || []) {
      for (const property of account.propertySummaries || []) {
        const resource = String(property.property || '');
        const match = resource.match(/^properties\/(\d+)$/);
        if (match) {
          properties.push({
            id: match[1],
            resource,
            displayName: property.displayName || resource,
            account: account.displayName || ''
          });
        }
      }
    }
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);

  // Account summaries do not expose the website URL. Read each property's
  // web data streams so the owner can distinguish properties with identical names.
  return Promise.all(properties.map(async property => {
    try {
      const response = await analyticsAdmin.properties.dataStreams.list({
        parent: property.resource,
        pageSize: 200
      });
      const streams = (response.data.dataStreams || []).map(stream => {
        const defaultUri = stream.webStreamData?.defaultUri || '';
        let websiteOrigin = '';
        try {
          const parsed = new URL(defaultUri);
          if (['http:', 'https:'].includes(parsed.protocol)) websiteOrigin = parsed.origin;
        } catch {}
        return {
          name: stream.displayName || '',
          type: stream.type || '',
          defaultUri,
          websiteOrigin
        };
      });
      const websiteUris = [...new Set(streams
        .map(stream => stream.websiteOrigin)
        .filter(Boolean))];
      return { ...property, streams, websiteUris, streamLookupAvailable: true };
    } catch (error) {
      console.warn('[ga4-property-streams]', error?.code || 'stream_lookup_failed');
      return { ...property, streams: [], websiteUris: [], streamLookupAvailable: false };
    }
  }));
}

router.get('/integrations/google/analytics/properties', currentUser, async (req, res, next) => {
  try {
    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
    const scopes = token.rows[0]?.scopes || [];
    if (!scopes.includes(ANALYTICS_READONLY_SCOPE) &&
        !scopes.includes('https://www.googleapis.com/auth/analytics')) {
      return res.status(403).json({ error: 'analytics_readonly_scope_required' });
    }
    const auth = await authForUser(req.user.id);
    const properties = await listAccessibleGa4Properties(auth);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ properties });
  } catch (error) {
    next(error);
  }
});

router.get('/integrations/google/analytics/blogs', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT b.id,b.name,b.url,b.ga4_property_id FROM blogs b
       JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.user_id=$1 ORDER BY b.name`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ blogs: result.rows });
  } catch (error) {
    if (error.code === '42703') {
      return res.status(503).json({ error: 'ga4_schema_migration_pending' });
    }
    next(error);
  }
});

router.put('/integrations/google/analytics/blogs/:blogId', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const blogId = String(req.params.blogId || '');
    const propertyId = req.body?.propertyId === null || req.body?.propertyId === ''
      ? null
      : String(req.body?.propertyId || '');
    if (!/^[1-9]\d*$/.test(blogId) ||
        (propertyId !== null && !/^\d{5,}$/.test(propertyId))) {
      return res.status(400).json({ error: 'invalid_blog_or_property_id' });
    }
    const owned = await query('SELECT id FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    if (propertyId) {
      const auth = await authForUser(req.user.id);
      const properties = await listAccessibleGa4Properties(auth);
      if (!properties.some(property => property.id === propertyId)) {
        return res.status(400).json({ error: 'ga4_property_not_accessible' });
      }
    }
    const updated = await query(
      `UPDATE blogs SET ga4_property_id=$1 WHERE id=$2 AND user_id=$3
       AND id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$3 LIMIT 1)
       RETURNING id,ga4_property_id`,
      [propertyId, blogId, req.user.id]
    );
    await query('DELETE FROM ga4_pageview_cache WHERE blog_id=$1 AND user_id=$2', [blogId, req.user.id])
      .catch(error => { if (error.code !== '42P01') throw error; });
    await audit(req.user.id, 'ga4_blog_property_mapped', {
      blogId,
      propertyConfigured: Boolean(propertyId)
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ blog: updated.rows[0] });
  } catch (error) {
    if (error.code === '42703') {
      return res.status(503).json({ error: 'ga4_schema_migration_pending' });
    }
    next(error);
  }
});

router.use(createSearchConsoleRouter({ currentUser, requireCsrf, authForUser, query, audit, syncBlog: (userId, bloggerBlogId) => bloggerSync.syncBlog(userId, bloggerBlogId) }));
router.use(createIndexingRecoveryRouter({ currentUser, requireCsrf, query, audit }));
router.use(createPageSpeedRouter({ currentUser, requireCsrf, query, audit }));

router.get('/me', currentUser, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      email: req.user.email,
      display_name: req.user.display_name
    },
    csrf: req.cookies?.csrf || null
  });
});


router.post(
  '/auth/logout',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      await query(
        'DELETE FROM user_sessions WHERE id_hash=$1',
        [req.sessionHash]
      );

      res.clearCookie('sid', { path: '/' });
      res.clearCookie('csrf', { path: '/' });

      await audit(req.user.id, 'logout');

      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  }
);


router.post(
  '/blogs/:blogId/sync',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const blogId = parsePositiveBigIntId(req.params.blogId);
      if (!blogId) return res.status(400).json({ error: 'invalid_blog_id' });
      const owned = await query(
        'SELECT blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2',
        [blogId, req.user.id]
      );
      if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
      const result = await refreshBloggerCatalog(req.user.id, owned.rows[0].blogger_blog_id);
      if (result?.skipped) {
        return res.status(409).json({ error: result.reason || 'selected_blog_required' });
      }
      await audit(req.user.id, 'single_blog_synced', {
        blogId: String(blogId),
        successfulBlogs: result.successful_blogs,
        failedBlogs: result.failed_blogs
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json(result);
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  '/blogs/sync-all',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const result = await refreshBloggerCatalog(req.user.id);
      if (result?.skipped) {
        return res.status(409).json({ error: result.reason || 'selected_blog_required' });
      }
      await audit(req.user.id, 'selected_blog_synced', {
        totalBlogs: result.total_blogs,
        successfulBlogs: result.successful_blogs,
        failedBlogs: result.failed_blogs
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json(result);
    } catch (e) {
      next(e);
    }
  }
);

router.get('/sync/status', currentUser, async (req, res, next) => {
  try {
    const [blogs, runs] = await Promise.all([
      query(
        `SELECT id, blogger_blog_id, name, url, synced_at,
                sync_status, sync_started_at, last_successful_sync_at,
                last_sync_error, sync_attempts,
                last_sync_posts_count, last_sync_pages_count
         FROM blogs WHERE user_id=$1 ORDER BY name ASC`,
        [req.user.id]
      ),
      query(
        `SELECT r.id, r.blog_id, b.name AS blog_name, r.status,
                r.started_at, r.finished_at, r.posts_seen,
                r.pages_seen, r.error_message
         FROM sync_runs r
         LEFT JOIN blogs b ON b.id=r.blog_id AND b.user_id=r.user_id
         WHERE r.user_id=$1
         ORDER BY r.started_at DESC LIMIT 30`,
        [req.user.id]
      )
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ blogs: blogs.rows, recent_runs: runs.rows });
  } catch (e) {
    next(e);
  }
});

async function loadGa4PageviewsForPeriod(userId, blogId, type, {
  force = false,
  periodKey = 'last_28_days',
  startDate = '28daysAgo',
  periodLabel = 'Últimos 28 dias'
} = {}) {
  const table = type === 'articles' ? 'posts' : 'pages';
  let blog;
  try {
    const result = await query(
      `SELECT b.ga4_property_id FROM blogs b
       JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [blogId, userId]
    );
    blog = result.rows[0];
  } catch (error) {
    if (error.code === '42703') return { available: false, counts: new Map() };
    throw error;
  }
  if (!blog?.ga4_property_id) {
    console.info('[ga4-pageviews-refresh]', JSON.stringify({ outcome: 'skipped', reason: 'property_not_mapped', blogId: String(blogId), contentType: type }));
    return { available: false, counts: new Map() };
  }

  let cached = [];
  try {
    const result = await query(
      `SELECT host_name,page_path,page_views,fetched_at
       FROM ga4_pageview_cache
       WHERE user_id=$1 AND blog_id=$2 AND content_type=$3 AND period_key=$4`,
      [userId, blogId, type, periodKey]
    );
    cached = result.rows;
  } catch (error) {
    if (error.code === '42P01') return { available: false, counts: new Map() };
    throw error;
  }

  const [totalContentResult, contentResult] = await Promise.all([
    query(`SELECT COUNT(*)::int AS total FROM ${table} WHERE user_id=$1 AND blog_id=$2`, [userId, blogId]),
    query(
      `SELECT url FROM ${table}
       WHERE user_id=$1 AND blog_id=$2 AND url IS NOT NULL AND url<>''`,
      [userId, blogId]
    )
  ]);
  const totalContentRows = Number(totalContentResult.rows[0]?.total || 0);
  const normalizedContentUrls = contentResult.rows
    .map(item => normalizeGa4Url(item.url))
    .filter(Boolean);
  const expectedKeys = new Set(normalizedContentUrls
    .map(item => ga4PageviewKey(item.hostName, item.pagePath)));
  console.info('[ga4-content-inventory]', JSON.stringify({
    blogId: String(blogId),
    contentType: type,
    totalContentRows,
    rowsWithStoredUrl: contentResult.rows.length,
    rowsWithValidUrl: normalizedContentUrls.length,
    uniqueUrls: expectedKeys.size,
    duplicateUrlRows: Math.max(0, normalizedContentUrls.length - expectedKeys.size),
    rowsWithoutValidUrl: Math.max(0, totalContentRows - normalizedContentUrls.length)
  }));
  const cachedKeys = new Set(cached.map(row => ga4PageviewKey(row.host_name, row.page_path)));
  const cacheComplete = [...expectedKeys].every(key => cachedKeys.has(key));
  const newest = cached.reduce((latest, row) =>
    !latest || new Date(row.fetched_at) > new Date(latest) ? row.fetched_at : latest, null);
  const cacheFresh = newest && cacheComplete &&
    Date.now() - new Date(newest).getTime() < 6 * 60 * 60 * 1000;

  if (cacheFresh && !force) {
    console.info('[ga4-pageviews-refresh]', JSON.stringify({ outcome: 'skipped', reason: 'cache_fresh', blogId: String(blogId), contentType: type, contentUrls: expectedKeys.size, cachedUrls: cachedKeys.size }));
  }

  if (force || !cacheFresh) {
    try {
      const scopeResult = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [userId]);
      const scopes = scopeResult.rows[0]?.scopes || [];
      if (!scopes.includes(ANALYTICS_READONLY_SCOPE) &&
          !scopes.includes('https://www.googleapis.com/auth/analytics')) {
        console.info('[ga4-pageviews-refresh]', JSON.stringify({ outcome: 'skipped', reason: 'analytics_scope_missing' }));
        return {
          available: cached.length > 0,
          counts: new Map(cached.map(row => [
            ga4PageviewKey(row.host_name, row.page_path), Number(row.page_views)
          ])),
          stale: cached.length > 0,
          period: periodLabel,
          fetchedAt: newest
        };
      }

      const auth = await authForUser(userId);
      const analyticsData = google.analyticsdata({ version: 'v1beta', auth });
      const reportRows = [];
      const limit = 100000;
      let offset = 0;
      let totalRows = 0;
      do {
        const response = await analyticsData.properties.runReport({
          property: 'properties/' + blog.ga4_property_id,
          requestBody: {
            dateRanges: [{ startDate, endDate: 'today' }],
            dimensions: [{ name: 'hostName' }, { name: 'pagePath' }],
            metrics: [{ name: 'screenPageViews' }],
            keepEmptyRows: true,
            limit: String(limit),
            offset: String(offset)
          }
        });
        const pageRows = response.data.rows || [];
        reportRows.push(...pageRows);
        totalRows = Number(response.data.rowCount || pageRows.length);
        if (totalRows > 250000) throw new Error('GA4 report exceeds the safe row limit');
        offset += pageRows.length;
        if (!pageRows.length) break;
      } while (offset < totalRows && offset < 250000);
      if (offset < totalRows) throw new Error('GA4 report pagination was incomplete');

      const counts = mapGa4PageviewRows(reportRows);
      const matchedContentUrls = [...expectedKeys].filter(key => counts.has(key)).length;
      const explicitZeroContentUrls = [...expectedKeys].filter(key =>
        counts.has(key) && counts.get(key) === 0
      ).length;
      console.info('[ga4-pageviews-refresh]', JSON.stringify({
        outcome: 'success', blogId: String(blogId), contentType: type,
        reportRows: reportRows.length, contentUrls: expectedKeys.size,
        matchedContentUrls, explicitZeroContentUrls,
        unmatchedContentUrls: Math.max(0, expectedKeys.size - matchedContentUrls)
      }));
      const periodEnd = new Date().toISOString().slice(0, 10);
      const periodStart = periodKey === 'all_time'
        ? '2020-01-01'
        : (() => {
            const start = new Date();
            start.setUTCDate(start.getUTCDate() - 27);
            return start.toISOString().slice(0, 10);
          })();

      for (const item of contentResult.rows) {
        const normalized = normalizeGa4Url(item.url);
        if (!normalized) continue;
        const pageviewKey = ga4PageviewKey(normalized.hostName, normalized.pagePath);
        // Only an explicit GA4 row is evidence of a pageview count,
        // including an explicit zero. A missing row remains unknown.
        if (!counts.has(pageviewKey)) {
          // Missing GA4 dimension rows are not evidence of zero views.
          await query(
            `DELETE FROM ga4_pageview_cache
             WHERE user_id=$1 AND blog_id=$2 AND content_type=$3
               AND host_name=$4 AND page_path=$5 AND period_key=$6`,
            [userId, blogId, type, normalized.hostName, normalized.pagePath, periodKey]
          );
          continue;
        }

        // Store only the exact count returned by GA4.
        await query(
          `INSERT INTO ga4_pageview_cache(
             user_id,blog_id,content_type,host_name,page_path,page_views,
             period_key,period_start,period_end,fetched_at
           )
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           ON CONFLICT(blog_id,content_type,host_name,page_path,period_key)
           DO UPDATE SET
             user_id=EXCLUDED.user_id,
             page_views=EXCLUDED.page_views,
             period_start=EXCLUDED.period_start,
             period_end=EXCLUDED.period_end,
             fetched_at=now()`,
          [userId, blogId, type, normalized.hostName, normalized.pagePath,
            counts.get(pageviewKey), periodKey, periodStart, periodEnd]
        );
      }
    } catch (error) {
      const apiError = error?.response?.data?.error || {};
      const apiMessage = String(apiError.message || '').toLowerCase();
      const diagnostic = /api.*(not been used|disabled)|service_disabled/.test(apiMessage)
        ? 'analytics_data_api_disabled'
        : /permission|access denied|insufficient/.test(apiMessage)
          ? 'analytics_property_permission_denied'
          : 'analytics_report_request_failed';
      const reasons = Array.isArray(apiError.errors)
        ? apiError.errors.map(item => item?.reason).filter(value => typeof value === 'string').slice(0, 3)
        : [];
      const fieldViolations = Array.isArray(apiError.details)
        ? apiError.details.flatMap(detail => Array.isArray(detail?.fieldViolations)
          ? detail.fieldViolations.map(item => ({
              field: String(item?.field || '').slice(0, 100),
              description: String(item?.description || '').slice(0, 180)
            }))
          : []).slice(0, 5)
        : [];
      console.warn('[ga4-pageviews-refresh]', JSON.stringify({
        httpStatus: Number(error?.response?.status) || null,
        apiStatus: typeof apiError.status === 'string' ? apiError.status : null,
        diagnostic,
        reasons,
        fieldViolations,
        apiMessage: String(apiError.message || '').replace(/properties\/\d+/g, 'properties/[redacted]').slice(0, 240),
        code: typeof error?.code === 'string' ? error.code : null
      }));
      // A failed refresh must not erase or replace previously collected metrics.
    }
  }

  const finalCache = await query(
    `SELECT host_name,page_path,page_views,fetched_at
     FROM ga4_pageview_cache
     WHERE user_id=$1 AND blog_id=$2 AND content_type=$3 AND period_key=$4`,
    [userId, blogId, type, periodKey]
  );
  const finalNewest = finalCache.rows.reduce((latest, row) =>
    !latest || new Date(row.fetched_at) > new Date(latest) ? row.fetched_at : latest, null);
  return {
    available: finalCache.rowCount > 0,
    counts: new Map(finalCache.rows.map(row => [
      ga4PageviewKey(row.host_name, row.page_path), Number(row.page_views)
    ])),
    period: periodLabel,
    fetchedAt: finalNewest,
    stale: Boolean(finalNewest && Date.now() - new Date(finalNewest).getTime() >= 6 * 60 * 60 * 1000)
  };
}


export async function loadGa4Pageviews(userId, blogId, type, { force = false } = {}) {
  const [recent, allTime] = await Promise.all([
    loadGa4PageviewsForPeriod(userId, blogId, type, {
      force, periodKey: 'last_28_days', startDate: '28daysAgo',
      periodLabel: 'Últimos 28 dias'
    }),
    loadGa4PageviewsForPeriod(userId, blogId, type, {
      // GA4 reporting data begins with GA4-era collection; avoid querying
      // dates before the platform existed, which can produce INVALID_ARGUMENT.
      force, periodKey: 'all_time', startDate: '2020-01-01',
      periodLabel: 'Total histórico disponível'
    })
  ]);
  return { ...recent, allTime };
}

router.get('/integrations/blogger/pageviews', currentUser, async (req, res, next) => {
  try {
    const blogId = String(req.query.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) {
      return res.status(400).json({ error: 'valid_blog_id_required' });
    }

    const owned = await query(
      'SELECT id,name,url,blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    if (!owned.rows[0].blogger_blog_id) {
      return res.status(409).json({ error: 'blogger_blog_id_missing' });
    }

    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
    const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
    if (!hasBloggerReadScope(scopes)) {
      return res.status(403).json({ error: 'blogger_pageviews_readonly_scope_required' });
    }

    const auth = await authForUser(req.user.id);
    const blogger = google.blogger({ version: 'v3', auth });
    const bloggerBlogId = String(owned.rows[0].blogger_blog_id);
    const responses = await Promise.allSettled(['7DAYS', '30DAYS', 'all'].map(range =>
      blogger.pageViews.get({ blogId: bloggerBlogId, range })
    ));
    const successfulResponses = responses
      .filter(item => item.status === 'fulfilled')
      .map(item => item.value);
    if (!successfulResponses.length) {
      throw responses.find(item => item.status === 'rejected')?.reason ||
        new Error('blogger_pageviews_unavailable');
    }
    const counts = normalizeBloggerPageViews({
      counts: successfulResponses.flatMap(item => item.data?.counts || [])
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blog: { id: owned.rows[0].id, name: owned.rows[0].name, url: owned.rows[0].url },
      source: 'Blogger API v3',
      readOnly: true,
      scopeGranted: true,
      counts,
      fetchedAt: new Date().toISOString(),
      note: 'Estatísticas do blog inteiro; a API oficial do Blogger não separa visualizações por artigo ou página.'
    });
  } catch (error) {
    const status = Number(error?.response?.status || error?.code);
    if (status === 403) {
      return res.status(403).json({ error: 'blogger_pageviews_forbidden' });
    }
    if (status === 401) {
      return res.status(401).json({ error: 'blogger_authorization_expired' });
    }
    if (status === 429) {
      return res.status(503).json({ error: 'blogger_rate_limited' });
    }
    next(error);
  }
});


// Private research-session history, strictly scoped to the authenticated user and one owned Blogger.
router.get('/editorial/research-sessions', currentUser, async (req, res, next) => {
  try {
    const blogId = String(req.query?.blogId ?? '').trim();
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'blog_selection_required' });
    const owned = await query('SELECT id FROM blogs WHERE user_id=$1 AND id=$2', [req.user.id, blogId]);
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const result = await query(
      `SELECT id::text,blog_id::text,topic,content_type,selections,status,created_at,updated_at
       FROM editorial_research_sessions
       WHERE user_id=$1 AND blog_id=$2
          AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1)
        ORDER BY updated_at DESC LIMIT 30`,
      [req.user.id, blogId]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ sessions: result.rows });
  } catch (error) { next(error); }
});

router.get('/editorial/research-sessions/:id', currentUser, async (req, res, next) => {
  try {
    const sessionId = parsePositiveBigIntId(req.params.id);
    const blogId = String(req.query?.blogId ?? '').trim();
    if (!sessionId) return res.status(400).json({ error: 'invalid_research_session_id' });
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'blog_selection_required' });
    const result = await query(
      `SELECT id::text,blog_id::text,topic,content_type,selections,chatgpt_prompt,chatgpt_result,claude_prompt,status,created_at,updated_at
       FROM editorial_research_sessions
       WHERE id=$1 AND user_id=$2 AND blog_id=$3
          AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1) LIMIT 1`,
      [sessionId, req.user.id, blogId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'research_session_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ session: result.rows[0] });
  } catch (error) { next(error); }
});

router.post('/editorial/research-sessions', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const blogId = String(req.body?.blogId ?? '').trim();
    const topic = String(req.body?.topic ?? '').trim().slice(0, 500);
    const contentType = String(req.body?.contentType ?? 'article');
    const prompt = typeof req.body?.chatgptPrompt === 'string' ? req.body.chatgptPrompt : '';
    const selections = req.body?.selections && typeof req.body.selections === 'object' && !Array.isArray(req.body.selections)
      ? req.body.selections : {};
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'blog_selection_required' });
    if (!['article','page'].includes(contentType)) return res.status(400).json({ error: 'invalid_content_type' });
    if (!prompt.trim() || prompt.length > 30000) return res.status(400).json({ error: 'invalid_chatgpt_prompt' });
    const owned = await query('SELECT id FROM blogs WHERE user_id=$1 AND id=$2', [req.user.id, blogId]);
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const active = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 AND blog_id=$2', [req.user.id, blogId]);
    if (!active.rowCount) return res.status(409).json({ error: 'editorial_blog_not_active', message: 'Selecione este Blogger como ativo antes de salvar a pesquisa.' });
    const saved = await query(
      `INSERT INTO editorial_research_sessions
       (user_id,blog_id,topic,content_type,selections,chatgpt_prompt)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING id::text,status,created_at`,
      [req.user.id, blogId, topic, contentType, JSON.stringify(selections), prompt]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ session: saved.rows[0] });
  } catch (error) { next(error); }
});

router.patch('/editorial/research-sessions/:id', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const sessionId = parsePositiveBigIntId(req.params.id);
    const research = typeof req.body?.chatgptResult === 'string' ? req.body.chatgptResult : null;
    const claudePrompt = typeof req.body?.claudePrompt === 'string' ? req.body.claudePrompt : null;
    const wizardState = req.body?.wizardState;
    const blogId = String(req.body?.blogId ?? '').trim();
    if (!sessionId) return res.status(400).json({ error: 'invalid_research_session_id' });
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'blog_selection_required' });
    if ((research ?? '').length > 12000 || (claudePrompt ?? '').length > 50000) return res.status(400).json({ error: 'research_session_content_too_large' });
    if (wizardState !== undefined) {
      if (!wizardState || typeof wizardState !== 'object' || Array.isArray(wizardState) ||
          JSON.stringify(wizardState).length > 80000 ||
          !Number.isInteger(wizardState.step) || wizardState.step < 1 || wizardState.step > 8 ||
          !wizardState.fields || typeof wizardState.fields !== 'object' || Array.isArray(wizardState.fields)) {
        return res.status(400).json({ error: 'editorial_wizard_state_invalid' });
      }
      const allowedFields = new Set(['contentType','topic','intelligenceMode','researchDateMode','researchSpecificDate','researchDateStart','researchDateEnd','researchLanguage','researchCategory','researchContentType','researchMarket','researchExtra','researchSources','chatgptPrompt','chatgptResearchResult','claudePrompt','claudeResponse','heroImageAlt','inlineImageAlt','imagePlan','customCss','customCssPosition']);
      if (Object.keys(wizardState.fields).some(key => !allowedFields.has(key)) ||
          Object.values(wizardState.fields).some(value => typeof value !== 'string' && typeof value !== 'boolean')) {
        return res.status(400).json({ error: 'editorial_wizard_state_fields_invalid' });
      }
    }
    const status = claudePrompt?.trim() ? 'claude_brief_ready' : research?.trim() ? 'research_received' : undefined;
    const saved = await query(
      `UPDATE editorial_research_sessions
       SET chatgpt_result=COALESCE($1,chatgpt_result),
           claude_prompt=COALESCE($2,claude_prompt),
           selections=CASE WHEN $3::jsonb IS NULL THEN selections
             ELSE jsonb_set(COALESCE(selections,'{}'::jsonb),'{wizardState}',$3::jsonb,true) END,
           status=COALESCE($4,status),updated_at=now()
       WHERE id=$5 AND user_id=$6 AND blog_id=$7
          AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$6 LIMIT 1)
        RETURNING id::text,status,updated_at`,
      [research, claudePrompt, wizardState === undefined ? null : JSON.stringify(wizardState), status, sessionId, req.user.id, blogId]
    );
    if (!saved.rowCount) return res.status(404).json({ error: 'research_session_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ session: saved.rows[0] });
  } catch (error) { next(error); }
});

// ChatGPT prepares the external-news research prompt; it does not call a paid API.
router.post('/editorial/chatgpt-prompt', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const requestedBlogId = String(req.body?.blogId ?? '').trim();
    if (!/^[1-9]\d*$/.test(requestedBlogId)) {
      return res.status(400).json({ error: 'blog_selection_required', message: 'Selecione o Blogger de destino antes de preparar o prompt.' });
    }
    const selectedBlog = await query(
      'SELECT id,name,url FROM blogs WHERE user_id=$1 AND id=$2',
      [req.user.id, requestedBlogId]
    );
    if (!selectedBlog.rowCount) {
      return res.status(404).json({ error: 'blog_not_found', message: 'O Blogger selecionado não pertence à sua conta ou não está conectado.' });
    }
    const blog = selectedBlog.rows[0];
    const activeSelection = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 AND blog_id=$2', [req.user.id, requestedBlogId]);
    if (!activeSelection.rowCount) return res.status(409).json({ error: 'editorial_blog_not_active', message: 'Selecione este Blogger como ativo antes de preparar a pesquisa externa.' });
    const editorialContentType = ['article', 'page'].includes(req.body?.editorialContentType)
      ? req.body.editorialContentType : 'article';
    const architectureResult = await query(
      `SELECT id,version_no,content_type,structure,inventory
       FROM editorial_html_architecture_versions
       WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE
         AND content_type IN ('both',$3)
       ORDER BY (content_type=$3) DESC,version_no DESC LIMIT 1`,
      [req.user.id, blog.id, editorialContentType]
    );
    const activeArchitecture = architectureResult.rows[0];
    if (!activeArchitecture) {
      return res.status(409).json({
        error: 'editorial_html_architecture_required',
        message: 'Salve primeiro a arquitetura HTML do artigo ou página deste Blogger. O prompt do ChatGPT precisa receber a estrutura real e os componentes disponíveis.'
      });
    }
    const architectureOutline = formatEditorialArchitectureOutline(activeArchitecture.structure, { maxLines: 120, maxChars: 6000 });
    const result = buildChatGptEditorialPrompt({
      dateMode: req.body?.dateMode,
      date: req.body?.date,
      dateStart: req.body?.dateStart,
      dateEnd: req.body?.dateEnd,
      language: req.body?.language,
      category: req.body?.category,
      contentType: req.body?.researchContentType,
      market: req.body?.market,
      topic: req.body?.topic,
      extraInstructions: req.body?.extraInstructions,
      intelligenceMode: req.body?.intelligenceMode,
      editorialContentType,
      imagePlan: req.body?.imagePlan,
      architectureVersion: String(activeArchitecture.version_no),
      architectureOutline,
      architectureInventory: activeArchitecture.inventory || {},
      blogId: String(blog.id),
      blogName: blog.name,
      blogUrl: blog.url
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) {
    if (error.message === 'date_range_required') {
      return res.status(400).json({ error: 'date_range_required', message: 'Escolha uma data inicial e uma data final válidas; a data final não pode ser anterior à inicial.' });
    }
    if (error.message === 'specific_date_required') {
      return res.status(400).json({ error: 'specific_date_required', message: 'Escolha uma data válida para a pesquisa.' });
    }
    if (error.message === 'blog_selection_required') {
      return res.status(400).json({ error: 'blog_selection_required', message: 'Selecione o Blogger de destino antes de preparar o prompt.' });
    }
    next(error);
  }
});

// Editorial handoff: builds a Claude-ready brief from only the explicitly selected Blogger.
router.post('/editorial/claude-package', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const topic = String(req.body?.topic || '').trim().slice(0, 500);
    const contentType = String(req.body?.contentType || 'article');
    const requestedBlogId = req.body?.blogId ? String(req.body.blogId) : '';
    if (!topic) return res.status(400).json({ error: 'topic_required' });
    if (typeof req.body?.researchContext === 'string' && req.body.researchContext.length > 12000) return res.status(400).json({ error: 'research_context_too_large', message: 'O resultado do ChatGPT deve ter no máximo 12.000 caracteres.' });
    if (!['article', 'page'].includes(contentType)) return res.status(400).json({ error: 'invalid_content_type' });
    if (!/^[1-9]\d*$/.test(requestedBlogId)) return res.status(400).json({ error: 'blog_selection_required', message: 'Selecione o Blogger de destino antes de preparar o briefing.' });

    const selectedBlogResult = await query(
      'SELECT id,name,url,sync_status,last_successful_sync_at,last_sync_posts_count,last_sync_pages_count FROM blogs WHERE user_id=$1 AND id=$2',
      [req.user.id, requestedBlogId]
    );
    if (!selectedBlogResult.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const activeSelection = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 AND blog_id=$2', [req.user.id, requestedBlogId]);
    if (!activeSelection.rowCount) return res.status(409).json({ error: 'editorial_blog_not_active', message: 'Selecione este Blogger como ativo antes de preparar o briefing.' });
    const targetBlog = selectedBlogResult.rows[0];
    const blogs = [targetBlog];
    let sources;
    try { sources = normalizeEditorialSources(req.body?.sources ?? []); }
    catch (error) { return res.status(400).json({ error: error.message || 'invalid_sources' }); }

    const readiness = assessEditorialCatalogReadiness([targetBlog], { expectedBlogs: 1 });
    if (!readiness.ready) {
      return res.status(409).json({
        error: 'editorial_catalog_not_ready',
        message: 'O catálogo do Blogger selecionado está desatualizado. Sincronize esse blog antes de preparar o briefing.',
        catalog: readiness
      });
    }

    // Enforce the feed-monitoring gate only for the selected Blogger. Other blogs remain independent.
    const monitorResult = await query(
      `SELECT b.id,b.name,
              CASE WHEN setting.event_type='feed_monitoring_enabled' THEN setting.created_at ELSE NULL END AS enabled_at,
              checked.created_at AS checked_at,
              checked.details AS check_details
       FROM blogs b
       LEFT JOIN LATERAL (
         SELECT event_type,created_at
         FROM audit_events
         WHERE user_id=b.user_id AND details->>'blogId'=b.id::text
           AND event_type IN ('feed_monitoring_enabled','feed_monitoring_disabled')
         ORDER BY created_at DESC,id DESC LIMIT 1
       ) setting ON TRUE
       LEFT JOIN LATERAL (
         SELECT created_at,details
         FROM audit_events
         WHERE user_id=b.user_id AND details->>'blogId'=b.id::text
           AND event_type='feed_monitoring_check'
         ORDER BY created_at DESC,id DESC LIMIT 1
       ) checked ON TRUE
       WHERE b.user_id=$1 AND b.id=$2
       ORDER BY b.id`,
      [req.user.id, targetBlog.id]
    );
    const monitoredBlogs = monitorResult.rows;
    const monitoringReady = monitoredBlogs.length === 1 &&
      monitoredBlogs.every(blog => {
        if (!blog.enabled_at || !blog.checked_at ||
            new Date(blog.checked_at).getTime() < new Date(blog.enabled_at).getTime()) return false;
        const details = blog.check_details || {};
        const articles = Number(details.articles);
        const pages = Number(details.pages);
        const total = Number(details.totalDocuments);
        return Number.isInteger(articles) && articles >= 0 &&
          Number.isInteger(pages) && pages >= 0 &&
          Number.isInteger(total) && total === articles + pages;
      });
    if (!monitoringReady) {
      const pending = monitoredBlogs.filter(blog => {
        if (!blog.enabled_at || !blog.checked_at ||
            new Date(blog.checked_at).getTime() < new Date(blog.enabled_at).getTime()) return true;
        const details = blog.check_details || {};
        const articles = Number(details.articles);
        const pages = Number(details.pages);
        const total = Number(details.totalDocuments);
        return !Number.isInteger(articles) || articles < 0 ||
          !Number.isInteger(pages) || pages < 0 ||
          !Number.isInteger(total) || total !== articles + pages;
      }).map(blog => ({ id: String(blog.id), name: blog.name }));
      return res.status(409).json({
        error: 'editorial_feed_monitoring_not_ready',
        message: 'Ative o Monitoramento automático do feed e conclua a análise inicial no Blogger selecionado antes de preparar o pacote para Claude.',
        monitoring: { expected_blogs: 1, monitored_blogs: monitoredBlogs.length, blogs_pending: pending }
      });
    }

    const corpusResult = await query(
      `SELECT p.id::text AS id,p.blog_id::text AS blog_id,b.name AS blog_name,b.url AS blog_url,
              p.title,p.url,p.content_html,p.updated_at,p.labels,'article'::text AS document_type
       FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
       WHERE p.user_id=$1 AND p.blog_id=$2
       UNION ALL
       SELECT pg.id::text AS id,pg.blog_id::text AS blog_id,b.name AS blog_name,b.url AS blog_url,
              pg.title,pg.url,pg.content_html,pg.updated_at,pg.labels,'page'::text AS document_type
       FROM pages pg JOIN blogs b ON b.id=pg.blog_id AND b.user_id=pg.user_id
       WHERE pg.user_id=$1 AND pg.blog_id=$2
       ORDER BY updated_at DESC NULLS LAST
       LIMIT 5000`,
      [req.user.id, targetBlog.id]
    );
    const corpus = corpusResult.rows.map(item => ({
      ...item,
      content_text: stripHtml(item.content_html || '').slice(0, 30000),
      labels: Array.isArray(item.labels) ? item.labels : []
    }));
    const { buildEditorialBrief } = await import('./editorial-brief.js');
    const brief = buildEditorialBrief({ corpus, query: topic, limit: 20 });
    let architecture = null;
    const architectureSchema = await query("SELECT to_regclass('public.editorial_html_architecture_versions') IS NOT NULL AS ready");
    if (architectureSchema.rows[0]?.ready) {
      const activeArchitecture = await query(
        `SELECT version_no,content_type,structure,inventory
         FROM editorial_html_architecture_versions
         WHERE user_id=$1 AND blog_id=$3 AND is_active=TRUE
           AND content_type IN ('both',$2)
         ORDER BY (content_type=$2) DESC,version_no DESC LIMIT 1`,
        [req.user.id, contentType, targetBlog.id]
      );
      architecture = activeArchitecture.rows[0] || null;
    }
    const pkg = buildClaudeEditorialPackage({ topic, contentType, targetBlog, blogs: [targetBlog], brief, sources, architecture, researchContext: req.body?.researchContext, intelligenceMode: req.body?.intelligenceMode });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      package: pkg,
      catalog: { blogs: 1, selected_blog: { id: String(targetBlog.id), name: targetBlog.name, url: targetBlog.url }, documents: corpus.length, blogs_needing_sync: readiness.blogs_needing_sync, sync: readiness.sync },
      editorial_warning: 'A análise considera somente artigos e páginas do Blogger selecionado. Revise os conteúdos relacionados antes de enviar ao Claude.'
    });
  } catch (error) { next(error); }
});

router.post('/editorial/validate-claude-response', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = validateClaudeEditorialResponse(req.body?.response);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.valid) return res.status(422).json(result);
    const draftId = req.body?.draftId == null ? null : parsePositiveBigIntId(req.body.draftId);
    if (req.body?.draftId != null && !draftId) return res.status(400).json({ error: 'invalid_draft_id' });
    let architecture = null;
    if (draftId) {
      const pinnedArchitecture = await query('SELECT a.id,a.version_no,a.content_type,a.structure,a.inventory FROM editorial_drafts d LEFT JOIN editorial_html_architecture_versions a ON a.id=d.html_architecture_version_id AND a.user_id=d.user_id AND a.blog_id=d.blog_id WHERE d.id=$1 AND d.user_id=$2 AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)', [draftId, req.user.id]);
      if (!pinnedArchitecture.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
      architecture = pinnedArchitecture.rows[0]?.id ? pinnedArchitecture.rows[0] : null;
    } else {
      const activeArchitecture = await query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE user_id=$1 AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1) AND is_active=TRUE AND content_type IN (\'both\',$2) ORDER BY (content_type=$2) DESC,version_no DESC LIMIT 1', [req.user.id, result.content.content_type]);
      architecture = activeArchitecture.rows[0] || null;
    }
    const preview = buildEditorialDraft(result.content, { architecture });
    const customCss = typeof req.body?.customCss === 'string' ? req.body.customCss : '';
    const customCssPosition = req.body?.customCssPosition ?? 'final';
    if (!['start', 'below_hero', 'final'].includes(customCssPosition)) {
      return res.status(400).json({ error: 'invalid_editorial_css_position' });
    }
    if (customCss.length > 50000) return res.status(400).json({ error: 'editorial_css_too_large' });
    let positionedPreview;
    try {
      positionedPreview = applyEditorialDraftCss(preview.renderedHtml, customCss, customCssPosition);
    } catch (error) {
      if (String(error?.message).startsWith('editorial_css_below_hero_requires_hero')) {
        return res.status(409).json({ error: 'editorial_css_below_hero_requires_hero', message: 'A opção Embaixo do Hero exige uma imagem Hero identificada e confirmada na arquitetura deste conteúdo.' });
      }
      if (String(error?.message).startsWith('invalid_editorial_draft_css')) {
        return res.status(422).json({ error: 'invalid_editorial_draft_css', message: 'O CSS específico não passou pela validação de segurança.' });
      }
      throw error;
    }
    let library = null;
    if (draftId) {
      const pinned = await query(
        `SELECT a.id,a.version_no,a.css,a.design_tokens
         FROM editorial_drafts d
         LEFT JOIN editorial_asset_library_versions a
           ON a.id=d.asset_library_version_id AND a.user_id=d.user_id AND a.blog_id=d.blog_id
         WHERE d.id=$1 AND d.user_id=$2
           AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)`,
        [draftId, req.user.id]
      );
      if (!pinned.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
      library = pinned.rows[0];
    } else {
      const active = await query(
        `SELECT id,version_no,css,design_tokens FROM editorial_asset_library_versions
         WHERE user_id=$1 AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1) AND is_active=TRUE LIMIT 1`,
        [req.user.id]
      );
      library = active.rows[0] || null;
    }
    const cssValidation = validateGlobalEditorialAssets({ css: library?.css || '', js: '', design_tokens: {} });
    if (!cssValidation.valid) return res.status(409).json({ error: 'pinned_global_css_invalid', details: cssValidation.errors });
    return res.json({
      ...result,
      preview: {
        title: preview.title,
        contentType: preview.contentType,
        renderedHtml: positionedPreview.html,
        customCssPosition: positionedPreview.position,
        structuredData: preview.structuredData,
        metaDescription: preview.metaDescription,
        excerpt: preview.excerpt,
        globalCss: cssValidation.assets.css,
        designTokensCss: renderEditorialDesignTokens(library?.design_tokens || {}),
        assetLibraryVersionId: library?.id || null,
        assetLibraryVersionNo: library?.version_no || null,
        htmlArchitectureVersionId: architecture?.id || null,
        htmlArchitectureVersionNo: architecture?.version_no || null
      }
    });
  } catch (error) { next(error); }
});

// Private editorial drafts are stored in the application database only.
// These endpoints never call Blogger and never publish content.
async function requireEditorialDraftSchema(res) {
  const result = await query(`SELECT
    to_regclass('public.editorial_drafts') IS NOT NULL AS ready,
    to_regclass('public.editorial_draft_versions') IS NOT NULL AS versions_ready,
    EXISTS(SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='editorial_drafts' AND column_name='custom_css') AS assets_ready,
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='editorial_drafts' AND column_name='asset_library_version_id') AS library_ready,
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='editorial_drafts' AND column_name='html_architecture_version_id') AS architecture_ready,
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='editorial_drafts' AND column_name='custom_css_position') AS css_position_ready`);
  if (result.rows[0]?.ready === true && result.rows[0]?.versions_ready === true && result.rows[0]?.assets_ready === true && result.rows[0]?.library_ready === true && result.rows[0]?.architecture_ready === true && result.rows[0]?.css_position_ready === true) return true;
  res.status(503).json({
    error: 'editorial_drafts_migration_pending',
    message: 'A biblioteca de rascunhos ainda está sendo preparada. Nenhum conteúdo foi salvo.'
  });
  return false;
}

router.post('/editorial/drafts', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  let transactionOpen = false;
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const blogId = parsePositiveBigIntId(req.body?.blogId);
    if (!blogId) return res.status(400).json({ error: 'valid_blog_id_required' });
    const validation = validateClaudeEditorialResponse(req.body?.content);
    if (!validation.valid) return res.status(422).json({ error: 'invalid_editorial_content', details: validation.errors });
    let draft = null;
    const customCss = typeof req.body?.customCss === 'string' ? req.body.customCss : '';
    const customJs = typeof req.body?.customJs === 'string' ? req.body.customJs : '';
    const customCssPosition = req.body?.customCssPosition ?? 'final';
    if (!['start', 'below_hero', 'final'].includes(customCssPosition)) return res.status(400).json({ error: 'invalid_editorial_css_position' });
    if (customCss.length > 50000) return res.status(400).json({ error: 'editorial_css_too_large' });
    const customCssValidation = validateGlobalEditorialAssets({ css: customCss });
    if (!customCssValidation.valid) return res.status(422).json({ error: 'invalid_editorial_css', details: customCssValidation.errors });
    if (customJs.length > 30000) return res.status(400).json({ error: 'editorial_js_too_large' });

    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    const selected = await client.query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 FOR SHARE',
      [blogId, req.user.id]
    );
    if (!selected.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(404).json({ error: 'blog_not_found' });
    }
    const activeSelection = await client.query(
      'SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1 FOR SHARE',
      [req.user.id]
    );
    if (!activeSelection.rowCount || String(activeSelection.rows[0].blog_id) !== String(blogId)) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'editorial_blog_not_active', message: 'Selecione este Blogger como ativo antes de salvar o rascunho.' });
    }
    const requestedLibraryVersionId = req.body?.assetLibraryVersionId == null ? null : parsePositiveBigIntId(req.body.assetLibraryVersionId);
    if (req.body?.assetLibraryVersionId != null && !requestedLibraryVersionId) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(400).json({ error: 'invalid_asset_library_version_id' });
    }
    const selectedLibrary = requestedLibraryVersionId
      ? await client.query('SELECT id,version_no FROM editorial_asset_library_versions WHERE user_id=$1 AND id=$2 AND blog_id=$3', [req.user.id, requestedLibraryVersionId, blogId])
      : req.body?.assetLibraryVersionSelected === true
        ? { rows: [], rowCount: 0 }
        : await client.query('SELECT id,version_no FROM editorial_asset_library_versions WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE LIMIT 1', [req.user.id, blogId]);
    if (requestedLibraryVersionId && !selectedLibrary.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'asset_library_version_not_available' });
    }
    const libraryVersionId = selectedLibrary.rows[0]?.id || null;
    const libraryVersionNo = selectedLibrary.rows[0]?.version_no || null;
    const requestedArchitectureVersionId = req.body?.htmlArchitectureVersionId == null ? null : parsePositiveBigIntId(req.body.htmlArchitectureVersionId);
    if (req.body?.htmlArchitectureVersionId != null && !requestedArchitectureVersionId) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(400).json({ error: 'invalid_html_architecture_version_id' }); }
    const selectedArchitecture = requestedArchitectureVersionId ? await client.query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE user_id=$1 AND id=$2 AND blog_id=$3 AND content_type IN (\'both\',$4)', [req.user.id, requestedArchitectureVersionId, blogId, validation.content.content_type]) : { rows: [], rowCount: 0 };
    if (requestedArchitectureVersionId && !selectedArchitecture.rowCount) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(409).json({ error: 'html_architecture_version_not_available' }); }
    const architecture = selectedArchitecture.rows[0] || null;
    draft = buildEditorialDraft(validation.content, { architecture });
    const architectureVersionId = architecture?.id || null;
    const architectureVersionNo = architecture?.version_no || null;
    const saved = await client.query(
      `INSERT INTO editorial_drafts(
         user_id,blog_id,content_type,title,slug_suggestion,meta_description,excerpt,
         content_json,rendered_html,sources,internal_link_suggestions,editorial_notes,custom_css,custom_js,custom_css_position,asset_library_version_id,html_architecture_version_id
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17)
       RETURNING id,blog_id,content_type,title,status,asset_library_version_id,html_architecture_version_id,created_at,updated_at`,
      [req.user.id, blogId, draft.contentType, draft.title, draft.slugSuggestion,
       draft.metaDescription, draft.excerpt, JSON.stringify(draft.content), draft.renderedHtml,
       JSON.stringify(draft.sources), JSON.stringify(draft.internalLinkSuggestions),
       JSON.stringify(draft.editorialNotes), customCss, customJs, customCssPosition, libraryVersionId, architectureVersionId]
    );
    const initialSnapshot = {
      content_type: draft.contentType, title: draft.title, slug_suggestion: draft.slugSuggestion,
      meta_description: draft.metaDescription, excerpt: draft.excerpt,
      content_json: draft.content, rendered_html: draft.renderedHtml,
      custom_css: customCss, custom_js: customJs, custom_css_position: customCssPosition,
      asset_library_version_id: libraryVersionId, asset_library_version_no: libraryVersionNo,
      html_architecture_version_id: architectureVersionId, html_architecture_version_no: architectureVersionNo,
      sources: draft.sources,
      internal_link_suggestions: draft.internalLinkSuggestions, editorial_notes: draft.editorialNotes
    };
    await client.query(
      'INSERT INTO editorial_draft_versions(draft_id,user_id,version_no,snapshot) VALUES($1,$2,1,$3::jsonb)',
      [saved.rows[0].id, req.user.id, JSON.stringify(initialSnapshot)]
    );
    await client.query('COMMIT');
    transactionOpen = false;
    await audit(req.user.id, 'editorial_draft_saved', {
      draftId: String(saved.rows[0].id), blogId: String(blogId),
      contentType: draft.contentType, renderedLength: draft.renderedHtml.length,
      cssLength: customCss.length, jsLength: customJs.length, version: 1
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      ok: true, draft: saved.rows[0], blog: selected.rows[0], version: 1,
      message: 'Rascunho privado salvo no Blogger SEO Intelligence. Nada foi enviado ao Blogger.'
    });
  } catch (error) {
    if (client && transactionOpen) await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client?.release();
  }
});

router.put('/editorial/drafts/:id', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  let transactionOpen = false;
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_draft_id' });
    const validation = validateClaudeEditorialResponse(req.body?.content);
    if (!validation.valid) return res.status(422).json({ error: 'invalid_editorial_content', details: validation.errors });
    let draft = null;
    const customCss = typeof req.body?.customCss === 'string' ? req.body.customCss : '';
    const customJs = typeof req.body?.customJs === 'string' ? req.body.customJs : '';
    const customCssPosition = req.body?.customCssPosition ?? 'final';
    if (!['start', 'below_hero', 'final'].includes(customCssPosition)) return res.status(400).json({ error: 'invalid_editorial_css_position' });
    if (customCss.length > 50000) return res.status(400).json({ error: 'editorial_css_too_large' });
    const customCssValidation = validateGlobalEditorialAssets({ css: customCss });
    if (!customCssValidation.valid) return res.status(422).json({ error: 'invalid_editorial_css', details: customCssValidation.errors });
    if (customJs.length > 30000) return res.status(400).json({ error: 'editorial_js_too_large' });

    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    const owned = await client.query(
      "SELECT id,blog_id,asset_library_version_id,html_architecture_version_id FROM editorial_drafts WHERE id=$1 AND user_id=$2 AND status='draft' AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1) FOR UPDATE",
      [id, req.user.id]
    );
    if (!owned.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(404).json({ error: 'editorial_draft_not_found' });
    }
    let architecture = null;
    if (owned.rows[0].html_architecture_version_id) {
      const pinnedArchitecture = await client.query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND content_type IN (\'both\',$4)', [owned.rows[0].html_architecture_version_id, req.user.id, owned.rows[0].blog_id, validation.content.content_type]);
      if (!pinnedArchitecture.rowCount) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(409).json({ error: 'pinned_html_architecture_scope_mismatch' }); }
      architecture = pinnedArchitecture.rows[0];
    }
    draft = buildEditorialDraft(validation.content, { architecture });
    const updated = await client.query(
      `UPDATE editorial_drafts SET
         content_type=$1,title=$2,slug_suggestion=$3,meta_description=$4,excerpt=$5,
         content_json=$6::jsonb,rendered_html=$7,sources=$8::jsonb,
         internal_link_suggestions=$9::jsonb,editorial_notes=$10::jsonb,
         custom_css=$11,custom_js=$12,custom_css_position=$13,updated_at=now()
       WHERE id=$14 AND user_id=$15 AND status='draft'
       RETURNING id,blog_id,content_type,title,status,created_at,updated_at`,
      [draft.contentType,draft.title,draft.slugSuggestion,draft.metaDescription,draft.excerpt,
       JSON.stringify(draft.content),draft.renderedHtml,JSON.stringify(draft.sources),
       JSON.stringify(draft.internalLinkSuggestions),JSON.stringify(draft.editorialNotes),
       customCss,customJs,customCssPosition,id,req.user.id]
    );
    const snapshot = {
      content_type:draft.contentType,title:draft.title,slug_suggestion:draft.slugSuggestion,
      meta_description:draft.metaDescription,excerpt:draft.excerpt,content_json:draft.content,
      rendered_html:draft.renderedHtml,custom_css:customCss,custom_js:customJs,custom_css_position:customCssPosition,
      asset_library_version_id:owned.rows[0].asset_library_version_id,
      html_architecture_version_id:owned.rows[0].html_architecture_version_id,
      sources:draft.sources,internal_link_suggestions:draft.internalLinkSuggestions,
      editorial_notes:draft.editorialNotes
    };
    const version = await client.query(
      `INSERT INTO editorial_draft_versions(draft_id,user_id,version_no,snapshot)
       SELECT $1,$2,COALESCE(MAX(version_no),0)+1,$3::jsonb
       FROM editorial_draft_versions WHERE draft_id=$1
       RETURNING version_no`,
      [id,req.user.id,JSON.stringify(snapshot)]
    );
    await client.query('COMMIT');
    transactionOpen = false;
    await audit(req.user.id,'editorial_draft_updated',{
      draftId:String(id),version:version.rows[0].version_no,
      cssLength:customCss.length,jsLength:customJs.length
    });
    res.setHeader('Cache-Control','no-store');
    return res.json({ok:true,draft:updated.rows[0],version:version.rows[0].version_no,
      message:'Rascunho atualizado e nova versão preservada. Nada foi enviado ao Blogger.'});
  } catch (error) {
    if (client && transactionOpen) await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client?.release();
  }
});

router.get('/editorial/drafts', currentUser, async (req, res, next) => {
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const result = await query(
      `SELECT d.id,d.blog_id,b.name AS blog_name,d.content_type,d.title,d.status,d.html_architecture_version_id,
              d.created_at,d.updated_at
       FROM editorial_drafts d JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id
       WHERE d.user_id=$1 AND d.status='draft'
         AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1)
       ORDER BY d.updated_at DESC,d.id DESC LIMIT 100`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ drafts: result.rows });
  } catch (error) { next(error); }
});

router.get('/editorial/drafts/:id/versions', currentUser, async (req, res, next) => {
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_draft_id' });
    const result = await query(
      `SELECT v.version_no,v.created_at,v.snapshot
       FROM editorial_draft_versions v
       JOIN editorial_drafts d ON d.id=v.draft_id AND d.user_id=v.user_id
       WHERE v.draft_id=$1 AND v.user_id=$2
         AND EXISTS (SELECT 1 FROM editorial_drafts d
                     WHERE d.id=v.draft_id AND d.user_id=$2
                       AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1))
       ORDER BY v.version_no DESC LIMIT 50`,
      [id, req.user.id]
    );
    if (!result.rowCount) {
      const owned = await query('SELECT id FROM editorial_drafts WHERE id=$1 AND user_id=$2 AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)', [id, req.user.id]);
      if (!owned.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ versions: result.rows });
  } catch (error) { next(error); }
});

router.get('/editorial/drafts/:id', currentUser, async (req, res, next) => {
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_draft_id' });
    const result = await query(
      `SELECT d.id,d.blog_id,b.name AS blog_name,b.url AS blog_url,d.content_type,d.title,
              d.slug_suggestion,d.meta_description,d.excerpt,d.content_json,d.rendered_html,
              d.sources,d.internal_link_suggestions,d.editorial_notes,d.custom_css,d.custom_js,d.custom_css_position,d.asset_library_version_id,d.html_architecture_version_id,d.status,d.created_at,d.updated_at
       FROM editorial_drafts d JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id
       WHERE d.id=$1 AND d.user_id=$2
         AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)`,
      [id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ draft: result.rows[0] });
  } catch (error) { next(error); }
});

// Read-only manual export bundle. It never calls Blogger or publishes content.
router.get('/editorial/drafts/:id/export', currentUser, async (req, res, next) => {
  try {
    if (!await requireEditorialDraftSchema(res)) return;
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_draft_id' });
    const result = await query(
      `SELECT d.id,d.blog_id,d.content_type,d.title,d.slug_suggestion,d.rendered_html,
              d.content_json,d.html_architecture_version_id,
              d.custom_css,d.custom_js,d.custom_css_position,d.asset_library_version_id
       FROM editorial_drafts d
       WHERE d.id=$1 AND d.user_id=$2
         AND d.blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)`,
      [id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
    const draft = result.rows[0];
    let architecture = null;
    if (draft.html_architecture_version_id) {
      const pinnedArchitecture = await query(
        `SELECT id,version_no,content_type,structure,inventory
         FROM editorial_html_architecture_versions
         WHERE id=$1 AND user_id=$2 AND blog_id=$3`,
        [draft.html_architecture_version_id, req.user.id, draft.blog_id]
      );
      if (!pinnedArchitecture.rowCount) return res.status(409).json({ error: 'pinned_html_architecture_unavailable' });
      architecture = pinnedArchitecture.rows[0];
    }
    let mediaResult = { rows: [] };
    try {
      mediaResult = await query(
        `SELECT DISTINCT ON (slot) id,slot,public_url,mime_type,width,height,alt_text,slot_confirmed
         FROM editorial_media_assets
         WHERE user_id=$1 AND blog_id=$2 AND draft_id=$3 AND status='ready'
         ORDER BY slot,created_at DESC,id DESC`,
        [req.user.id, draft.blog_id, id]
      );
    } catch (mediaSchemaError) {
      if (mediaSchemaError?.code === '42P01') {
        mediaResult = { rows: [] };
      } else if (mediaSchemaError?.code === '42703') {
        const legacyMedia = await query(
          `SELECT DISTINCT ON (slot) id,slot,public_url,mime_type,width,height,alt_text
           FROM editorial_media_assets
           WHERE user_id=$1 AND blog_id=$2 AND draft_id=$3 AND status='ready'
           ORDER BY slot,created_at DESC,id DESC`,
          [req.user.id, draft.blog_id, id]
        );
        mediaResult = { rows: legacyMedia.rows.map(asset => ({ ...asset, slot_confirmed: false })) };
      } else {
        throw mediaSchemaError;
      }
    }
    const mediaAssets = {};
    for (const media of mediaResult.rows) {
      mediaAssets[media.slot] = {
        assetId: 'media_asset_' + media.id,
        publicUrl: media.public_url,
        alt: media.alt_text,
        width: media.width,
        height: media.height,
        slotConfirmed: media.slot_confirmed === true
      };
    }
    if (Object.keys(mediaAssets).length) {
      const rebuilt = buildEditorialDraft(draft.content_json, { architecture, mediaAssets });
      if (rebuilt.mediaWarnings.length) {
        return res.status(409).json({ error: 'editorial_media_slot_not_resolved', warnings: rebuilt.mediaWarnings });
      }
      draft.rendered_html = rebuilt.renderedHtml;
    }
    let assets = null;
    if (draft.asset_library_version_id) {
      const pinned = await query(
        `SELECT id,version_no,css,js,design_tokens
         FROM editorial_asset_library_versions
         WHERE id=$1 AND user_id=$2 AND blog_id=$3`,
        [draft.asset_library_version_id, req.user.id, draft.blog_id]
      );
      if (!pinned.rowCount) return res.status(409).json({ error: 'pinned_asset_library_version_unavailable' });
      assets = pinned.rows[0];
    }
    const bundle = buildEditorialExportBundle({ draft, assets });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, bundle });
  } catch (error) {
    if (String(error.message || '').startsWith('invalid_pinned_global_assets:') ||
        String(error.message || '').startsWith('invalid_legacy_draft_assets:') ||
        String(error.message || '').startsWith('invalid_editorial_draft_css:')) {
      return res.status(409).json({ error: 'editorial_export_assets_invalid', message: error.message });
    }
    if (error.message === 'editorial_css_below_hero_requires_hero') {
      return res.status(409).json({ error: 'editorial_css_below_hero_requires_hero', message: 'A opção Embaixo do Hero exige uma imagem Hero confirmada neste rascunho. Escolha Final do HTML ou adicione/ confirme o Hero.' });
    }
    if (error?.code === '42P01' || error?.code === '42703') {
      return res.status(503).json({ error: 'editorial_media_schema_pending' });
    }
    next(error);
  }
});

router.get('/catalog', currentUser, async (req, res, next) => {
  try {
    const blogId = String(req.query.blogId || '');
    const type = String(req.query.type || 'articles');
    const search = String(req.query.q || '').trim().slice(0, 200);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);

    if (!/^[1-9]\d*$/.test(blogId)) {
      return res.status(400).json({ error: 'valid_blog_id_required' });
    }
    if (!['articles', 'pages'].includes(type)) {
      return res.status(400).json({ error: 'invalid_catalog_type' });
    }

    const owned = await query(
      'SELECT id,name FROM blogs WHERE id=$1 AND user_id=$2',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    const table = type === 'articles' ? 'posts' : 'pages';
    const sourceId = type === 'articles' ? 'blogger_post_id' : 'blogger_page_id';
    const values = [req.user.id, blogId];
    let searchClause = '';
    if (search) {
      values.push(`%${search}%`);
      searchClause = ` AND (title ILIKE $3 OR content_text ILIKE $3)`;
    }

    const count = await query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE url IS NOT NULL AND BTRIM(url)<>'')::int AS with_url
       FROM ${table}
       WHERE user_id=$1 AND blog_id=$2${searchClause}`,
      values
    );
    const rows = await query(
      `SELECT id, ${sourceId} AS blogger_id, title, url, content_html, updated_at,
              availability_status, labels
       FROM ${table}
       WHERE user_id=$1 AND blog_id=$2${searchClause}
       ORDER BY updated_at DESC NULLS LAST, id DESC
       ${catalogPaginationClause(values.length)}`,
      [...values, limit, offset]
    );
    const pageviews = await loadGa4Pageviews(req.user.id, blogId, type, {
      force: req.query.refreshGa4 === '1'
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      blog: owned.rows[0],
      type,
      ga4_views_available: pageviews.available,
      ga4_views_period: pageviews.period || null,
      ga4_views_fetched_at: pageviews.fetchedAt || null,
      ga4_views_stale: pageviews.stale === true,
      ga4_all_time_available: pageviews.allTime?.available === true,
      ga4_all_time_fetched_at: pageviews.allTime?.fetchedAt || null,
      ga4_all_time_stale: pageviews.allTime?.stale === true,
      items: rows.rows.map(item => {
        const normalized = normalizeGa4Url(item.url);
        const pageviewKey = normalized
          ? ga4PageviewKey(normalized.hostName, normalized.pagePath)
          : null;
        return {
          ...item,
          hero_image_url: extractHeroImageUrl(item.content_html),
          ga4_page_views: pageviews.available && pageviewKey
            ? (pageviews.counts.get(pageviewKey) ?? null)
            : null,
          ga4_page_views_all_time: pageviews.allTime?.available && pageviewKey
            ? (pageviews.allTime.counts.get(pageviewKey) ?? null)
            : null,
          ga4_url_available: Boolean(normalized),
          labels: Array.isArray(item.labels) ? item.labels : [],
          labels_available: true,
          labels_source: type === 'articles' ? 'blogger' : 'internal'
        };
      }),
      total: count.rows[0]?.total || 0,
      url_coverage: {
        with_url: Number(count.rows[0]?.with_url || 0),
        without_url: Math.max(0, Number(count.rows[0]?.total || 0) - Number(count.rows[0]?.with_url || 0))
      },
      limit,
      offset,
      hasMore: offset + rows.rowCount < Number(count.rows[0]?.total || 0)
    });
  } catch (error) {
    next(error);
  }
});




// The Editorial Center is scoped to exactly one persisted active Blogger.
router.get('/integrations/corrections/blogs', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT b.id,b.name,b.url,b.blogger_blog_id
       FROM editorial_selected_blogs selected
       JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
       WHERE selected.user_id=$1
       LIMIT 1`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ blogs: result.rows, selectedBlogId: result.rows[0]?.id ? String(result.rows[0].id) : null });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'selected_blog_schema_pending' });
    next(error);
  }
});

router.get('/integrations/corrections/overview', currentUser, async (req, res, next) => {
  try {
    const blogId = String(req.query.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
    const owned = await query(
      `SELECT b.id,b.name,b.url
       FROM editorial_selected_blogs selected
       JOIN blogs b ON b.id=selected.blog_id AND b.user_id=selected.user_id
       WHERE b.id=$1 AND b.user_id=$2 AND selected.user_id=$2
       LIMIT 1`,
      [blogId, req.user.id]
    );
    if (!owned.rowCount) {
      const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
      return exists.rowCount
        ? res.status(409).json({ error: 'blog_not_selected' })
        : res.status(404).json({ error: 'blog_not_found' });
    }

    const safeRows = async (sql, params) => {
      try { return (await query(sql, params)).rows; }
      catch (error) {
        if (error.code === '42P01') return [];
        throw error;
      }
    };
    const params = [req.user.id, blogId];
    const [onPageRuns, recoveryRuns, inspections, pageSpeedReports, cannibalizationRuns] = await Promise.all([
      safeRows('SELECT id,report,created_at FROM on_page_audit_runs WHERE user_id=$1 AND blog_id=$2 ORDER BY id DESC LIMIT 1', params),
      safeRows('SELECT id,report,created_at FROM indexing_recovery_runs WHERE user_id=$1 AND blog_id=$2 ORDER BY id DESC LIMIT 1', params),
      safeRows(
        `SELECT url,coverage_state,indexing_state,robots_txt_state,page_fetch_state,
                google_canonical,user_canonical,last_crawl_time,inspection_error,inspected_at
         FROM search_console_inspections WHERE user_id=$1 AND blog_id=$2
         ORDER BY inspected_at DESC,url`, params
      ),
      safeRows(
        'SELECT id,url,strategy,report,created_at FROM pagespeed_reports WHERE user_id=$1 AND blog_id=$2 ORDER BY created_at DESC LIMIT 100',
        params
      ),
      safeRows("SELECT id,result,created_at FROM analysis_runs WHERE user_id=$1 AND blog_id=$2 AND result ? 'findings' ORDER BY id DESC LIMIT 1", params)
    ]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blog: owned.rows[0],
      sources: {
        onPage: onPageRuns[0] || null,
        recovery: recoveryRuns[0] || null,
        inspections,
        pageSpeedReports,
        cannibalization: cannibalizationRuns[0] || null
      },
      generatedAt: new Date().toISOString(),
      readOnly: true
    });
  } catch (error) { next(error); }
});

// Batch creation endpoint retired; individual editorial proposals are the supported workflow.

// Read-only on-page SEO audit for every synchronized article and page in one blog.
router.get('/audit/latest', currentUser, async (req, res, next) => {
  try {
    const blogId = parsePositiveBigIntId(req.query.blogId);
    if (!blogId) return res.status(400).json({ error: 'valid_blog_id_required' });
    const selected = await query(
      `SELECT b.id FROM blogs b
       JOIN editorial_selected_blogs s
         ON s.user_id=b.user_id AND s.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [blogId, req.user.id]
    );
    if (!selected.rowCount) {
      const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
      return exists.rowCount
        ? res.status(409).json({ error: 'blog_not_selected' })
        : res.status(404).json({ error: 'blog_not_found' });
    }
    const latest = await query(
      `SELECT result FROM analysis_runs
       WHERE user_id=$1 AND blog_id=$2
         AND result->>'engine' IN ('deterministic_professional_audit','deterministic_professional_audit_v2')
         AND ($3::text IS NULL OR result->>'contentType'=$3 OR result->>'contentType' IS NULL)
       ORDER BY id DESC LIMIT 1`,
      [req.user.id, blogId, req.query.contentType === 'article' || req.query.contentType === 'page' ? req.query.contentType : null]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json(latest.rowCount ? { found: true, report: latest.rows[0].result } : { found: false });
  } catch (error) {
    next(error);
  }
});

router.get('/audit/document/:contentType/:documentId', currentUser, async (req, res, next) => {
  try {
    const contentType = String(req.params.contentType || '');
    const documentId = parsePositiveBigIntId(req.params.documentId);
    if (!['article','page'].includes(contentType) || !documentId) {
      return res.status(400).json({ error: 'invalid_audit_document' });
    }
    const table = contentType === 'article' ? 'posts' : 'pages';
    const result = await query(
      `SELECT d.id,d.title,d.url,d.content_html,d.content_text,d.blog_id,b.name AS blog_name
       FROM ${table} d
       JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id
       JOIN editorial_selected_blogs selected
         ON selected.user_id=d.user_id AND selected.blog_id=d.blog_id
       WHERE d.id=$1 AND d.user_id=$2`,
      [documentId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'document_not_found_or_not_in_active_blog' });
    res.setHeader('Cache-Control', 'no-store');
    const row = result.rows[0];
    const contentHash = sha256([
      contentType, row.id, row.title, row.url, row.content_html, row.content_text
    ].join('\u001f'));
    return res.json({
      id: String(row.id),
      contentType,
      title: row.title,
      url: row.url,
      blog: row.blog_name,
      contentHash,
      html: row.content_html || '',
      text: row.content_text || ''
    });
  } catch (error) {
    next(error);
  }
});

router.get('/audit/ai-review/:contentType/:documentId', currentUser, async (req, res, next) => {
  try {
    const contentType = String(req.params.contentType || '');
    const documentId = parsePositiveBigIntId(req.params.documentId);
    if (!['article','page'].includes(contentType) || !documentId) {
      return res.status(400).json({ error: 'invalid_audit_document' });
    }
    const table = contentType === 'article' ? 'posts' : 'pages';
    const document = await query(
      `SELECT d.id,d.title,d.url,d.content_html,d.content_text,d.blog_id
       FROM ${table} d
       JOIN editorial_selected_blogs selected
         ON selected.user_id=d.user_id AND selected.blog_id=d.blog_id
       WHERE d.id=$1 AND d.user_id=$2`,
      [documentId, req.user.id]
    );
    if (!document.rowCount) return res.status(404).json({ error: 'document_not_found_or_not_in_active_blog' });
    const row = document.rows[0];
    const contentHash = sha256([contentType,row.id,row.title,row.url,row.content_html,row.content_text].join('\u001f'));
    const saved = await query(
      `SELECT result FROM analysis_runs
       WHERE user_id=$1 AND blog_id=$2
         AND result->>'engine'='manual_ai_review'
         AND result->>'documentId'=$3
         AND result->>'contentHash'=$4
       ORDER BY id DESC LIMIT 1`,
      [req.user.id, row.blog_id, String(row.id), contentHash]
    );
    res.setHeader('Cache-Control','no-store');
    return res.json(saved.rowCount ? { found:true, review:saved.rows[0].result } : { found:false, contentHash });
  } catch (error) { next(error); }
});

router.post('/audit/ai-review', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const contentType = String(req.body?.contentType || '');
    const documentId = parsePositiveBigIntId(req.body?.documentId);
    const provider = String(req.body?.provider || '');
    const reviewText = String(req.body?.reviewText || '').trim();
    const contentHash = String(req.body?.contentHash || '');
    if (!['article','page'].includes(contentType) || !documentId ||
        !['chatgpt','claude'].includes(provider) ||
        !reviewText || reviewText.length > 50000 ||
        !/^[a-f0-9]{64}$/i.test(contentHash)) {
      return res.status(400).json({ error:'invalid_ai_review_payload' });
    }
    const table = contentType === 'article' ? 'posts' : 'pages';
    const document = await query(
      `SELECT d.id,d.title,d.url,d.content_html,d.content_text,d.blog_id,b.name AS blog_name
       FROM ${table} d
       JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id
       JOIN editorial_selected_blogs selected
         ON selected.user_id=d.user_id AND selected.blog_id=d.blog_id
       WHERE d.id=$1 AND d.user_id=$2`,
      [documentId, req.user.id]
    );
    if (!document.rowCount) return res.status(404).json({ error:'document_not_found_or_not_in_active_blog' });
    const row = document.rows[0];
    const currentHash = sha256([contentType,row.id,row.title,row.url,row.content_html,row.content_text].join('\u001f'));
    if (currentHash !== contentHash) {
      return res.status(409).json({ error:'document_changed_since_ai_review', message:'O conteúdo mudou desde que o prompt foi preparado. Gere uma nova auditoria antes de salvar este relatório.' });
    }
    const saved = {
      engine:'manual_ai_review',
      provider,
      documentId:String(row.id),
      documentType:contentType,
      documentTitle:row.title,
      blogId:String(row.blog_id),
      blogName:row.blog_name,
      contentHash,
      reviewText,
      savedAt:new Date().toISOString()
    };
    await query(
      'INSERT INTO analysis_runs(user_id,blog_id,result) VALUES($1,$2,$3)',
      [req.user.id,row.blog_id,JSON.stringify(saved)]
    );
    await audit(req.user.id,'manual_ai_review_saved',{
      blogId:String(row.blog_id),documentId:String(row.id),contentType,provider,contentHash
    });
    res.setHeader('Cache-Control','no-store');
    return res.status(201).json({ok:true,review:saved,message:'Relatório de IA salvo para este documento e versão do conteúdo.'});
  } catch (error) { next(error); }
});

router.post('/posts/:postId/generate', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const postId = parsePositiveBigIntId(req.params.postId);
    if (!postId) return res.status(400).json({ error: 'invalid_post_id' });
    const selected = await query(
      `SELECT p.id,p.title,p.url,p.blogger_post_id,p.content_html,b.blogger_blog_id
       FROM posts p
       JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
       JOIN editorial_selected_blogs active ON active.user_id=p.user_id AND active.blog_id=p.blog_id
       WHERE p.id=$1 AND p.user_id=$2`,
      [postId, req.user.id]
    );
    if (!selected.rowCount) return res.status(404).json({ error: 'post_not_found_or_not_in_active_blog' });
    const post = selected.rows[0];
    const auth = await authForUser(req.user.id);
    const live = await getPost(auth, post.blogger_blog_id, post.blogger_post_id);
    if (!live || String(live.id) !== String(post.blogger_post_id) ||
        String(live.title || '') !== String(post.title || '') ||
        String(live.url || '') !== String(post.url || '')) {
      return res.status(409).json({ error: 'post_identity_mismatch', message: 'A identidade do artigo no Blogger não corresponde ao catálogo. Sincronize antes de gerar a proposta.' });
    }
    if (!compareProposalRemoteHtml(live.content || '', post.content_html || '').matches) {
      return res.status(409).json({ error: 'post_sync_stale', message: 'O HTML publicado difere do catálogo sincronizado. A geração foi bloqueada; sincronize o blog e tente novamente.' });
    }
    const generated = proposeArticleCorrections(live.content || '');
    if (!generated.changed) return res.status(422).json({
      error: 'no_safe_rule_match',
      message: 'Nenhuma regra automática conservadora encontrou correspondência. Nenhum conteúdo foi alterado.',
      diagnostics: inspectAutomaticCorrectionCandidates(live.content || '').diagnostics
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true, html: generated.html, changes: generated.changes,
      article: { id: String(post.id), title: live.title, url: live.url },
      rules: generated.rules, requiresReview: true, published: false,
      message: 'Prévia automática criada. Nada foi salvo nem publicado no Blogger.'
    });
  } catch (error) { next(error); }
});

router.post('/posts/:postId/pagespeed-preview', currentUser, requireCsrf, async(req,res,next)=>{
  try{
    const postId=parsePositiveBigIntId(req.params.postId);
    const reportId=parsePositiveBigIntId(req.body?.reportId);
    if(!postId||!reportId)return res.status(400).json({error:'invalid_pagespeed_preview_request'});
    const selected=await query(
      `SELECT p.id,p.title,p.url,p.blogger_post_id,p.content_html,b.id AS blog_id,b.blogger_blog_id
       FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
       JOIN editorial_selected_blogs active ON active.user_id=p.user_id AND active.blog_id=p.blog_id
       WHERE p.id=$1 AND p.user_id=$2`,
      [postId,req.user.id]);
    if(!selected.rowCount)return res.status(404).json({error:'post_not_found_or_not_in_active_blog'});
    const post=selected.rows[0];
    const reportResult=await query(
      `SELECT url,strategy,report FROM pagespeed_reports
       WHERE id=$1 AND user_id=$2 AND blog_id=$3`,
      [reportId,req.user.id,post.blog_id]);
    if(!reportResult.rowCount)return res.status(404).json({error:'pagespeed_report_not_found'});
    const savedReport=reportResult.rows[0];
    if(normalizePageSpeedUrl(savedReport.url)!==normalizePageSpeedUrl(post.url))
      return res.status(409).json({error:'pagespeed_report_url_mismatch'});
    const report=typeof savedReport.report==='string'?JSON.parse(savedReport.report):savedReport.report;
    if(!report||report.strategy!==savedReport.strategy||report.requestedUrl&&normalizePageSpeedUrl(report.requestedUrl)!==normalizePageSpeedUrl(post.url))
      return res.status(409).json({error:'pagespeed_report_invalid'});
    const auth=await authForUser(req.user.id);
    const live=await getPost(auth,post.blogger_blog_id,post.blogger_post_id);
    if(!live||String(live.id)!==String(post.blogger_post_id)||String(live.title||'')!==String(post.title||'')||String(live.url||'')!==String(post.url||''))
      return res.status(409).json({error:'post_identity_mismatch',message:'A identidade do artigo mudou. Nenhuma prévia foi criada.'});
    if(!compareProposalRemoteHtml(live.content||'',post.content_html||'').matches)
      return res.status(409).json({error:'post_sync_stale',message:'O artigo publicado difere do catálogo sincronizado. Atualize a sincronização antes de gerar a prévia.'});
    const preview=buildPageSpeedHtmlPreview({report,html:live.content||''});
    res.setHeader('Cache-Control','no-store');
    return res.json({ok:true,documentType:'article',article:{id:String(post.id),title:live.title,url:live.url},
      reportId:String(reportId),strategy:savedReport.strategy,...preview});
  }catch(error){next(error);}
});

function attachSameTypeCannibalizationIssues(report,documents,contentType){
  const findings=analyzePosts(documents);
  const byId=new Map((report.results||[]).map(item=>[String(item.id),item]));
  for(const finding of findings){
    const pair=finding.posts||[];
    for(const document of pair){
      const target=byId.get(String(document.id));
      if(!target)continue;
      const related=pair.find(item=>String(item.id)!==String(document.id));
      if(!related)continue;
      target.issues.push({
        code:contentType+'_intent_overlap_'+String(related.id),
        priority:finding.risk==='HIGH'?'ALTA':'MÉDIA',
        diagnosis:'Possível sobreposição de intenção com '+(contentType==='page'?'outra página':'outro artigo')+': '+(related.title||'sem título'),
        recommendation:finding.recommendation,
        evidence:[{
          detail:'Comparação de intenção e conteúdo',
          snippet:'Similaridade de título: '+finding.title_similarity+'; similaridade de conteúdo: '+finding.body_similarity+'; termos compartilhados: '+(finding.shared_terms||[]).join(', ')+'.'
        }],
        relatedDocument:related
      });
      target.issueCount=target.issues.length;
    }
  }
  report.issueCount=(report.results||[]).reduce((sum,item)=>sum+(item.issues||[]).length,0);
  return findings;
}

async function persistEditorialIssueStates(userId,blogId,contentType,report,contentHash) {
  const auditedDocuments=(report.results||[]).map(item=>({
    document_type:item.contentType,
    document_id:String(item.id),
    document_url:item.url||''
  }));
  const activeIssues=(report.results||[]).flatMap(item=>(item.issues||[]).map(issue=>({
    document_type:item.contentType,
    document_id:String(item.id),
    document_url:item.url||'',
    issue_code:String(issue.code||'unknown_issue'),
    title:String(issue.diagnosis||issue.title||issue.code||'Problema identificado').slice(0,500),
    priority:String(issue.priority||'low').slice(0,30),
    evidence:Array.isArray(issue.evidence)?issue.evidence:[]
  })));
  if(activeIssues.length){
    await query(
      `INSERT INTO editorial_issue_states
        (user_id,blog_id,document_type,document_id,document_url,issue_code,source,title,priority,state,evidence,source_fingerprint,first_seen_at,last_seen_at,updated_at)
       SELECT $1,$2,x.document_type,x.document_id,x.document_url,x.issue_code,'editorial_audit',x.title,x.priority,'pending',x.evidence,$4,now(),now(),now()
       FROM jsonb_to_recordset($3::jsonb) AS x(
         document_type text,document_id text,document_url text,issue_code text,title text,priority text,evidence jsonb
       )
       ON CONFLICT(user_id,blog_id,document_type,document_id,issue_code,source) DO UPDATE SET
         document_url=EXCLUDED.document_url,title=EXCLUDED.title,priority=EXCLUDED.priority,
         state='pending',evidence=EXCLUDED.evidence,source_fingerprint=EXCLUDED.source_fingerprint,
         last_seen_at=now(),resolved_at=NULL,verified_at=NULL,updated_at=now()`,
      [userId,blogId,JSON.stringify(activeIssues),contentHash]);
  }
  if(auditedDocuments.length){
    const types=contentType==='both'?['article','page']:[contentType];
    await query(
      `UPDATE editorial_issue_states existing
       SET state='resolved',resolved_at=now(),verified_at=now(),source_fingerprint=$6,updated_at=now()
       WHERE existing.user_id=$1 AND existing.blog_id=$2 AND existing.source='editorial_audit'
         AND existing.document_type=ANY($3::text[]) AND existing.state='pending'
         AND EXISTS(
           SELECT 1 FROM jsonb_to_recordset($4::jsonb) doc(document_type text,document_id text,document_url text)
           WHERE doc.document_type=existing.document_type AND doc.document_id=existing.document_id
         )
         AND NOT EXISTS(
           SELECT 1 FROM jsonb_to_recordset($5::jsonb) active(
             document_type text,document_id text,document_url text,issue_code text,title text,priority text,evidence jsonb
           )
           WHERE active.document_type=existing.document_type
             AND active.document_id=existing.document_id AND active.issue_code=existing.issue_code
         )`,
      [userId,blogId,types,JSON.stringify(auditedDocuments),JSON.stringify(activeIssues),contentHash]);
  }
  return {auditedDocuments:auditedDocuments.length,activeIssues:activeIssues.length};
}

router.get('/blogs/:blogId/issues',currentUser,async(req,res,next)=>{
  try{
    const blog=await requireSelectedProfileBlog(req,res);
    if(!blog)return;
    const result=await query(
      `SELECT id,document_type,document_id,document_url,issue_code,source,title,priority,state,evidence,
              first_seen_at,last_seen_at,resolved_at,verified_at,updated_at,
              COUNT(*) FILTER (WHERE state='pending') OVER(PARTITION BY document_type,document_id) AS document_pending_count
       FROM editorial_issue_states WHERE user_id=$1 AND blog_id=$2
       ORDER BY CASE WHEN state='pending' THEN 0 ELSE 1 END,updated_at DESC,id DESC
       LIMIT 5000`,
      [req.user.id,blog.id]);
    res.setHeader('Cache-Control','no-store');
    return res.json({issues:result.rows.map(row=>({...row,id:String(row.id),document_id:String(row.document_id),document_pending_count:Number(row.document_pending_count)})),truncated:result.rowCount===5000});
  }catch(error){
    if(error?.code==='42P01')return res.status(503).json({error:'editorial_issue_states_migration_pending'});
    next(error);
  }
});

router.post('/audit/on-page', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const blogId=String(req.body?.blogId||'');
    const contentType=String(req.body?.contentType||'both');
    if(!/^[1-9]\d*$/.test(blogId))return res.status(400).json({error:'valid_blog_id_required'});
    if(!['article','page','both'].includes(contentType))return res.status(400).json({error:'invalid_audit_content_type'});
    const owned=await query(
      `SELECT b.id,b.name,b.url,b.blogger_blog_id FROM blogs b
       JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [blogId,req.user.id]);
    if(!owned.rowCount){
      const exists=await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2',[blogId,req.user.id]);
      return exists.rowCount
        ? res.status(409).json({ error: 'blog_not_selected' })
        : res.status(404).json({ error: 'blog_not_found' });
    }

    // Enforce freshness at the API boundary, not only in the browser clients.
    // Every caller must audit a complete snapshot fetched from the selected live Blogger.
    const syncResult=await refreshBloggerCatalog(req.user.id,owned.rows[0].blogger_blog_id);
    if(syncResult?.skipped){
      return res.status(409).json({
        error: syncResult.reason || 'blog_sync_unavailable',
        message: 'A auditoria foi interrompida porque não foi possível sincronizar o blog ativo.'
      });
    }
    const syncedBlog=(syncResult?.results||[]).find(item=>String(item.blog_id)===blogId);
    if(!syncedBlog || syncedBlog.status!=='success'){
      return res.status(502).json({
        error: 'blog_sync_incomplete',
        message: syncedBlog?.error || 'A auditoria foi interrompida porque a sincronização do Blogger não foi concluída.'
      });
    }

    const [articles,pages]=await Promise.all([
      contentType==='page'?Promise.resolve({rows:[]}):query(
        `SELECT id,title,url,content_html,content_text,'article' AS content_type
         FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available' ORDER BY id`,
        [req.user.id,blogId]),
      contentType==='article'?Promise.resolve({rows:[]}):query(
        `SELECT id,title,url,content_html,content_text,'page' AS content_type
         FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available' ORDER BY id`,
        [req.user.id,blogId])
    ]);
    let profileContext={language:'undetermined',niche:'undetermined',audience:'a confirmar',purpose:'a confirmar',confirmed_fields:[]};
    try{
      const profileRow=await query('SELECT detected_profile,confirmed_profile FROM editorial_blog_profiles WHERE user_id=$1 AND blog_id=$2',[req.user.id,blogId]);
      if(profileRow.rowCount)profileContext={...profileRow.rows[0].detected_profile,...profileRow.rows[0].confirmed_profile,confirmed_fields:Object.keys(profileRow.rows[0].confirmed_profile||{})};
    }catch(profileError){if(profileError?.code!=='42P01')throw profileError;}
    const articleReport=articles.rows.length?analyzeOnPageSeo(articles.rows,owned.rows[0].url,profileContext):{checked:0,articles:0,pages:0,issueCount:0,results:[],profileContext};
    const pageReport=pages.rows.length?analyzePageEditorialQuality(pages.rows,profileContext):{checked:0,articles:0,pages:0,issueCount:0,results:[],profileContext};
    const articleCannibalization=articles.rows.length?attachSameTypeCannibalizationIssues(articleReport,articles.rows,'article'):[];
    const pageCannibalization=pages.rows.length?attachSameTypeCannibalizationIssues(pageReport,pages.rows,'page'):[];
    const report={
      profileContext,
      cannibalization:{articles:articleCannibalization,pages:pageCannibalization},
      checked:articleReport.checked+pageReport.checked,
      articles:articleReport.articles,
      pages:pageReport.pages,
      issueCount:articleReport.issueCount+pageReport.issueCount,
      results:[...articleReport.results,...pageReport.results],
      analysisByType:{articles:{...articleReport,analysisType:'article_on_page_seo'},pages:pageReport}
    };
    const documents=[...articles.rows,...pages.rows];
    const contentHash=sha256([contentType,...documents.map(item=>
      [item.content_type,item.id,item.title,item.url,item.content_html,item.content_text].join('\u001f')
    ).join('\u001e')].join('\u001d'));
    const cached=await query(
      `SELECT result FROM analysis_runs WHERE user_id=$1 AND blog_id=$2 AND result->>'contentHash'=$3 ORDER BY id DESC LIMIT 1`,
      [req.user.id,blogId,contentHash]);
    if(cached.rowCount&&cached.rows[0].result){
      const cachedReport=typeof cached.rows[0].result==='string'?JSON.parse(cached.rows[0].result):cached.rows[0].result;
      // Cached audit results still need to hydrate the issue lifecycle table.
      // This matters for audits created before lifecycle persistence was enabled
      // and after a schema migration or a recoverable persistence interruption.
      const issueLifecycle=await persistEditorialIssueStates(req.user.id,blogId,contentType,cachedReport,contentHash);
      res.setHeader('Cache-Control','no-store');
      return res.json({...cachedReport,issueLifecycle,cached:true});
    }
    const issueLifecycle=await persistEditorialIssueStates(req.user.id,blogId,contentType,report,contentHash);
    const saved={
      issueLifecycle,
      blog:{id:owned.rows[0].id,name:owned.rows[0].name,url:owned.rows[0].url},
      generatedAt:new Date().toISOString(),contentHash,contentType,
      engine:'deterministic_professional_audit_v2',readOnly: true,...report
    };
    await query('INSERT INTO analysis_runs(user_id,blog_id,result) VALUES($1,$2,$3)',[req.user.id,blogId,JSON.stringify(saved)]);
    await audit(req.user.id,'professional_content_audit_completed',{
      blogId,contentType,checked:report.checked,issueCount:report.issueCount,contentHash
    });
    res.setHeader('Cache-Control','no-store');
    return res.json(saved);
  }catch(error){next(error);}
});


router.post('/pages/:pageId/labels', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const pageId = String(req.params.pageId || '');
    if (!/^[1-9]\d*$/.test(pageId)) {
      return res.status(400).json({ error: 'invalid_page_id' });
    }
    const labels = req.body?.labels;
    if (!Array.isArray(labels) || labels.length > 30 ||
        labels.some(label => typeof label !== 'string')) {
      return res.status(400).json({ error: 'invalid_labels' });
    }
    const normalized = [...new Set(labels
      .map(label => label.trim().replace(/\s+/g, ' ').slice(0, 50))
      .filter(Boolean))].slice(0, 30);
    const updated = await query(
      `UPDATE pages SET labels=$1
       WHERE id=$2 AND user_id=$3
       RETURNING id, labels`,
      [normalized, pageId, req.user.id]
    );
    if (!updated.rowCount) return res.status(404).json({ error: 'page_not_found' });
    await audit(req.user.id, 'internal_page_labels_updated', {
      pageId, labelsCount: normalized.length
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ id: updated.rows[0].id, labels: updated.rows[0].labels });
  } catch (error) {
    next(error);
  }
});


/**
 * Internal Blogger workspace: all data is fetched server-side with the
 * authenticated tenant's encrypted OAuth credentials and their selected blog.
 * This endpoint is deliberately read-only; no Blogger mutations are exposed.
 */
router.get('/integrations/blogger/workspace/:section', currentUser, async (req, res, next) => {
  try {
    const allowed = new Set(['posts', 'pages', 'comments']);
    const section = String(req.params.section || '');
    if (!allowed.has(section)) return res.status(404).json({ error: 'workspace_section_not_found' });

    const selected = await query(
      `SELECT b.id,b.blogger_blog_id,b.name,b.url
       FROM blogs b
       JOIN editorial_selected_blogs s ON s.user_id=b.user_id AND s.blog_id=b.id
       WHERE b.user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!selected.rowCount || !selected.rows[0].blogger_blog_id) {
      return res.status(409).json({ error: 'selected_blog_required' });
    }

    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
    const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
    if (!hasBloggerReadScope(scopes)) {
      return res.status(403).json({ error: 'blogger_readonly_scope_required' });
    }

    const auth = await authForUser(req.user.id);
    const blog = selected.rows[0];
    let items = [];
    if (section === 'posts') {
      const posts = await listPosts(auth, String(blog.blogger_blog_id));
      items = posts.map(post => ({
        id: post.blogger_post_id, title: post.title, url: post.url,
        status: post.status, updated: post.updated_at, published: post.published_at,
        labels: post.labels, excerpt: stripHtml(post.content_html || '').slice(0, 500)
      }));
    } else if (section === 'pages') {
      const pages = await listPages(auth, String(blog.blogger_blog_id));
      items = pages.map(page => ({
        id: page.blogger_page_id, title: page.title, url: page.url,
        updated: page.updated_at, excerpt: stripHtml(page.content_html || '').slice(0, 500)
      }));
    } else {
      const api = google.blogger({ version: 'v3', auth });
      let partial = false;
      const seenComments = new Set();
      // Include every native moderation state, not only publicly visible comments.
      for (const status of ['LIVE', 'PENDING', 'SPAM', 'EMPTIED']) {
        let pageToken;
        let pageCount = 0;
        do {
          const response = await api.comments.listByBlog({
            blogId: String(blog.blogger_blog_id),
            status,
            fetchBodies: true,
            maxResults: 100,
            pageToken
          });
          for (const comment of response.data.items || []) {
            const id = String(comment.id || '');
            if (!id || seenComments.has(id)) continue;
            seenComments.add(id);
            items.push({
              id,
              author: String(comment.author?.displayName || 'Autor não identificado').slice(0, 120),
              content: stripHtml(String(comment.content || '')).slice(0, 600),
              published: comment.published || null,
              updated: comment.updated || null,
              status: comment.status || status,
              postTitle: String(comment.post?.title || '').slice(0, 240)
            });
          }
          pageToken = response.data.nextPageToken;
          pageCount++;
        } while (pageToken && pageCount < 5);
        if (pageToken) partial = true;
      }
      if (partial) {
        res.setHeader('Cache-Control', 'no-store, private');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
        await audit(req.user.id, 'blogger_internal_workspace_read', {
          blogId: String(blog.id), section, itemCount: items.length, partial: true
        });
        return res.status(206).json({
          blog: { id: String(blog.id), name: blog.name, url: blog.url },
          items, partial: true, nextPageAvailable: true,
          message: 'Exibindo até 500 comentários por estado de moderação para manter a área responsiva.'
        });
      }
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    await audit(req.user.id, 'blogger_internal_workspace_read', {
      blogId: String(blog.id), section, itemCount: items.length
    });
    return res.json({
      blog: { id: String(blog.id), name: blog.name, url: blog.url },
      source: 'Blogger API v3', readOnly: true, section, items
    });
  } catch (error) {
    const status = Number(error?.response?.status || error?.code);
    if (status === 401) return res.status(401).json({ error: 'blogger_authorization_expired' });
    if (status === 403) return res.status(403).json({ error: 'blogger_access_denied' });
    if (status === 429) return res.status(503).json({ error: 'blogger_rate_limited' });
    next(error);
  }
});


/** Fetch the full text of one Blogger article/page only when the user opens it. */
router.get('/integrations/blogger/workspace/:section/:documentId', currentUser, async (req, res, next) => {
  try {
    const section = String(req.params.section || '');
    const documentId = String(req.params.documentId || '');
    if (!['posts', 'pages'].includes(section) || !/^[1-9][0-9]{0,39}$/.test(documentId)) {
      return res.status(400).json({ error: 'invalid_workspace_document' });
    }
    const selected = await query(
      `SELECT b.id,b.blogger_blog_id,b.name,b.url
       FROM blogs b
       JOIN editorial_selected_blogs s ON s.user_id=b.user_id AND s.blog_id=b.id
       WHERE b.user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!selected.rowCount || !selected.rows[0].blogger_blog_id) {
      return res.status(409).json({ error: 'selected_blog_required' });
    }
    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
    const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
    if (!hasBloggerReadScope(scopes)) return res.status(403).json({ error: 'blogger_readonly_scope_required' });

    const auth = await authForUser(req.user.id);
    const blogId = String(selected.rows[0].blogger_blog_id);
    const resource = section === 'posts'
      ? await getPost(auth, blogId, documentId)
      : await getPage(auth, blogId, documentId);

    // A green correction marker is allowed only when an applied proposal exists
    // for this exact tenant/blog/document and the live Blogger HTML still matches it.
    let correctionEvidence = null;
    try {
      const table = section === 'posts' ? 'posts' : 'pages';
      const sourceId = section === 'posts' ? 'blogger_post_id' : 'blogger_page_id';
      const localDocument = await query(
        `SELECT id FROM ${table}
         WHERE user_id=$1 AND blog_id=$2 AND ${sourceId}=$3 LIMIT 1`,
        [req.user.id, selected.rows[0].id, documentId]
      );
      if (localDocument.rowCount) {
        const backupTable = section === 'posts' ? 'post_backups' : 'page_backups';
        const foreignKey = section === 'posts' ? 'post_id' : 'page_id';
        const applied = await query(
          `SELECT id,previous_html,proposed_html,applied_at
           FROM ${backupTable}
           WHERE user_id=$1 AND ${foreignKey}=$2 AND status='applied'
           ORDER BY applied_at DESC NULLS LAST,id DESC LIMIT 10`,
          [req.user.id, localDocument.rows[0].id]
        );
        const matching = applied.rows.find(row =>
          String(row.previous_html || '').length <= 100000 &&
          String(resource.content || '').length <= 100000 &&
          compareProposalRemoteHtml(
            String(resource.content || ''),
            String(row.proposed_html || '')
          ).matches
        );
        if (matching) {
          correctionEvidence = {
            status: 'verified',
            proposalId: String(matching.id),
            appliedAt: matching.applied_at || null,
            previousHtml: String(matching.previous_html || '')
          };
        }
      }
    } catch (evidenceError) {
      // Missing historical schema or no evidence must never block read-only viewing.
      if (!['42P01', '42703'].includes(evidenceError?.code)) {
        console.error('[blogger-workspace-correction-evidence]', evidenceError?.code || 'lookup_failed');
      }
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    await audit(req.user.id, 'blogger_internal_workspace_document_read', {
      blogId: String(selected.rows[0].id), section, documentId
    });
    return res.json({
      blog: { id: String(selected.rows[0].id), name: selected.rows[0].name },
      section, readOnly: true,
      item: {
        id: String(resource.id || documentId),
        title: String(resource.title || '').slice(0, 500),
        url: String(resource.url || ''),
        status: String(resource.status || ''),
        published: resource.published || null,
        updated: resource.updated || null,
        contentText: stripHtml(String(resource.content || '')).slice(0, 50000),
        contentHtml: String(resource.content || '').slice(0, 100000),
        contentHtmlTruncated: String(resource.content || '').length > 100000,
        correctionEvidence
      }
    });
  } catch (error) {
    const status = Number(error?.response?.status || error?.code);
    if (status === 401) return res.status(401).json({ error: 'blogger_authorization_expired' });
    if (status === 403) return res.status(403).json({ error: 'blogger_access_denied' });
    if (status === 404) return res.status(404).json({ error: 'blogger_document_not_found' });
    if (status === 429) return res.status(503).json({ error: 'blogger_rate_limited' });
    next(error);
  }
});

// Encrypted XML snapshot for the currently selected blog, isolated by tenant.
router.get('/integrations/blogger/theme-architecture', currentUser, async (req, res, next) => {
  try {
    const selected = await query(
      `SELECT b.id,b.name FROM blogs b
       JOIN editorial_selected_blogs s ON s.user_id=b.user_id AND s.blog_id=b.id
       WHERE b.user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!selected.rowCount) return res.status(409).json({ error: 'selected_blog_required' });
    const saved = await query(
      `SELECT source_name,encrypted_xml,source_sha256,parser_version,created_at
       FROM blogger_theme_architectures WHERE user_id=$1 AND blog_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 1`,
      [req.user.id, selected.rows[0].id]
    );
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (!saved.rowCount) return res.json({ exists: false, blog: selected.rows[0] });
    const xml = decryptSecret(saved.rows[0].encrypted_xml);
    if (!xml || sha256(xml) !== String(saved.rows[0].source_sha256).trim()) {
      return res.status(409).json({ error: 'theme_snapshot_integrity_failed' });
    }
    const versions = await query(
      `SELECT source_name,source_sha256,parser_version,created_at
       FROM blogger_theme_architectures
       WHERE user_id=$1 AND blog_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 20`,
      [req.user.id, selected.rows[0].id]
    );
    await audit(req.user.id, 'blogger_theme_architecture_read', {
      blogId: String(selected.rows[0].id), sha256: String(saved.rows[0].source_sha256)
    });
    return res.json({
      exists: true, blog: selected.rows[0], fileName: saved.rows[0].source_name,
      xml, sha256: String(saved.rows[0].source_sha256).trim(),
      parserVersion: saved.rows[0].parser_version,
      updatedAt: saved.rows[0].created_at,
      versions: versions.rows.map(row => ({
        fileName: row.source_name, sha256: String(row.source_sha256).trim(),
        parserVersion: row.parser_version, createdAt: row.created_at
      }))
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'theme_storage_migration_required' });
    next(error);
  }
});

router.put('/integrations/blogger/theme-architecture', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const xml = typeof req.body?.xml === 'string' ? req.body.xml : '';
    const fileName = String(req.body?.fileName || 'tema.xml').replace(/[\x00-\x1f]/g, '').trim().slice(0, 255);
    if (!xml || Buffer.byteLength(xml, 'utf8') > 2_000_000) {
      return res.status(400).json({ error: 'theme_xml_size_invalid', maxBytes: 2_000_000 });
    }
    if (!/<(?:\?xml\b|html\b|!DOCTYPE\b|b:template\b|b:skin\b|b:section\b)/i.test(xml)) {
      return res.status(400).json({ error: 'theme_xml_format_invalid' });
    }
    const selected = await query(
      `SELECT b.id,b.name FROM blogs b
       JOIN editorial_selected_blogs s ON s.user_id=b.user_id AND s.blog_id=b.id
       WHERE b.user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!selected.rowCount) return res.status(409).json({ error: 'selected_blog_required' });
    const digest = sha256(xml);
    const previous = await query(
      `SELECT source_sha256 FROM blogger_theme_architectures
       WHERE user_id=$1 AND blog_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 1`,
      [req.user.id, selected.rows[0].id]
    );
    const previousSha256 = previous.rowCount ? String(previous.rows[0].source_sha256).trim() : null;
    const versionChanged = previousSha256 !== null && previousSha256 !== digest;
    const encrypted = encryptSecret(xml);
    const saved = await query(
      `INSERT INTO blogger_theme_architectures
         (user_id,blog_id,source_name,encrypted_xml,source_sha256,parser_version)
       VALUES($1,$2,$3,$4,$5,'1')
       ON CONFLICT(user_id,blog_id,source_sha256) DO UPDATE SET
         source_name=EXCLUDED.source_name,
         encrypted_xml=EXCLUDED.encrypted_xml,
         parser_version=EXCLUDED.parser_version,
         created_at=now()
       RETURNING id,source_name,source_sha256,created_at`,
      [req.user.id, selected.rows[0].id, fileName || 'tema.xml', encrypted, digest]
    );
    await audit(req.user.id, 'blogger_theme_architecture_saved', {
      blogId: String(selected.rows[0].id), sha256: digest,
      previousSha256, versionChanged, bytes: Buffer.byteLength(xml, 'utf8')
    });
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return res.json({
      saved: true, blog: selected.rows[0], fileName: saved.rows[0].source_name,
      sha256: String(saved.rows[0].source_sha256).trim(),
      previousSha256, versionChanged,
      createdAt: saved.rows[0].created_at, versionId: String(saved.rows[0].id)
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'theme_storage_migration_required' });
    next(error);
  }
});

// Read-only inventory of Blogger-native settings exposed by Blogger API v3.
router.get('/integrations/blogger/settings', currentUser, async (req, res, next) => {
  try {
    const blogId = parsePositiveBigIntId(req.query.blogId);
    if (!blogId) return res.status(400).json({ error: 'invalid_blog_id' });

    const owned = await query(
      `SELECT b.id,b.blogger_blog_id,b.name,b.url FROM blogs b
       JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    const auth = await authForUser(req.user.id);
    const api = google.blogger({ version: 'v3', auth });
    const response = await api.blogs.get({
      blogId: owned.rows[0].blogger_blog_id
    });
    const blog = response.data || {};
    const locale = blog.locale || {};

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blog: {
        id: String(blog.id || owned.rows[0].blogger_blog_id),
        localId: String(owned.rows[0].id),
        name: String(blog.name || owned.rows[0].name || ''),
        description: stripHtml(String(blog.description || '')).slice(0, 5000),
        url: String(blog.url || owned.rows[0].url || ''),
        published: blog.published || null,
        updated: blog.updated || null,
        postsCount: Number.isFinite(Number(blog.posts?.totalItems)) ? Number(blog.posts.totalItems) : null,
        pagesCount: Number.isFinite(Number(blog.pages?.totalItems)) ? Number(blog.pages.totalItems) : null,
        locale: {
          language: String(locale.language || ''),
          country: String(locale.country || ''),
          variant: String(locale.variant || '')
        }
      },
      source: 'Blogger API v3',
      readOnly: true,
      unsupportedNativeSettings: [
        'privacy_visibility',
        'custom_domain_and_https_redirect',
        'permissions_and_authors',
        'comments_and_email_notifications',
        'timezone_and_date_formats',
        'search_description_toggle',
        'custom_404_and_redirects',
        'robots_txt_and_robots_header_tags',
        'ads_txt_and_adsense',
        'feed_configuration'
      ],
      message: 'A API oficial expõe os dados básicos e o locale do blog, mas não fornece leitura/edição para várias opções nativas exibidas no painel Blogger. Essas opções serão apresentadas como não verificadas, nunca como ativadas ou desativadas por suposição.'
    });
  } catch (error) {
    next(error);
  }
});

router.get('/blogs', currentUser, async (req, res, next) => {
  try {
    const auth = await authForUser(req.user.id);
    const blogs = await listBlogs(auth);
    const saved = [];

    for (const b of blogs) {
      const result = await query(
        `INSERT INTO blogs(user_id,blogger_blog_id,name,url)
         VALUES($1,$2,$3,$4)
         ON CONFLICT(user_id,blogger_blog_id)
         DO UPDATE SET name=EXCLUDED.name,url=EXCLUDED.url
         RETURNING id,blogger_blog_id,name,url`,
        [req.user.id, b.blogger_blog_id, b.name, b.url]
      );
      saved.push(result.rows[0]);
    }

    const selected = await query(
      'SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1',
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blogs: saved,
      selectedBlogId: selected.rows[0]?.blog_id ? String(selected.rows[0].blog_id) : null
    });
  } catch (error) {
    if (error.code === '42P01') {
      return res.status(503).json({ error: 'selected_blog_schema_pending' });
    }
    next(error);
  }
});

router.put('/blogs/selected', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const blogId = String(req.body?.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) {
      return res.status(400).json({ error: 'invalid_blog_id' });
    }
    const owned = await query(
      'SELECT id FROM blogs WHERE id=$1 AND user_id=$2 LIMIT 1',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    const selected = await query(
      `INSERT INTO editorial_selected_blogs(user_id,blog_id)
       VALUES($1,$2)
       ON CONFLICT(user_id) DO UPDATE
       SET blog_id=EXCLUDED.blog_id,updated_at=now()
       RETURNING blog_id`,
      [req.user.id, blogId]
    );

    // Revoke old-blog grants permanently. Token validation also compares the
    // current selection, so a selection change fails closed immediately.
    await query(
      `UPDATE editorial_mcp_refresh_tokens
       SET revoked_at=COALESCE(revoked_at,now())
       WHERE user_id=$1 AND blog_id<>$2 AND revoked_at IS NULL`,
      [req.user.id, blogId]
    );
    await query(
      `UPDATE editorial_mcp_access_tokens
       SET revoked_at=COALESCE(revoked_at,now())
       WHERE user_id=$1 AND blog_id<>$2 AND revoked_at IS NULL`,
      [req.user.id, blogId]
    );

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ selectedBlogId: String(selected.rows[0].blog_id), reauthorizationRequiredForPreviousBlog: true });
  } catch (error) {
    if (error.code === '42P01') {
      return res.status(503).json({ error: 'selected_blog_schema_pending' });
    }
    next(error);
  }
});


/*
 * Monitoramento do feed: o estado fica registrado no histórico de auditoria.
 * O processamento automático usa o analisador local após cada sincronização.
 */
router.get('/blogs/:blogId/feed-monitor', currentUser, async (req, res, next) => {
  try {
    if (!/^[1-9]\d*$/.test(String(req.params.blogId || ''))) {
      return res.status(400).json({ error: 'invalid_blog_id' });
    }
    const owned = await query(
      `SELECT b.id,b.name
       FROM blogs b
       JOIN editorial_selected_blogs selected
         ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [req.params.blogId, req.user.id]
    );
    if (!owned.rowCount) {
      const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [req.params.blogId, req.user.id]);
      return exists.rowCount
        ? res.status(409).json({ error: 'blog_not_selected' })
        : res.status(404).json({ error: 'blog_not_found' });
    }
    const state = await query(
      `SELECT event_type, created_at FROM audit_events
       WHERE user_id=$1 AND details->>'blogId'=$2
         AND event_type IN ('feed_monitoring_enabled','feed_monitoring_disabled')
       ORDER BY created_at DESC,id DESC LIMIT 1`,
      [req.user.id, String(req.params.blogId)]
    );
    const lastCheck = await query(
      `SELECT created_at,details FROM audit_events
       WHERE user_id=$1 AND event_type='feed_monitoring_check'
         AND details->>'blogId'=$2
       ORDER BY created_at DESC,id DESC LIMIT 1`,
      [req.user.id, String(req.params.blogId)]
    );
    res.setHeader('Cache-Control','no-store');
    res.json({
      enabled: state.rows[0]?.event_type === 'feed_monitoring_enabled',
      lastChangedAt: state.rows[0]?.created_at || null,
      lastCheck: lastCheck.rows[0] || null
    });
  } catch (e) {
    if (e?.code === '42P01') return res.status(503).json({ error: 'selected_blog_schema_pending' });
    next(e);
  }
});

router.post('/blogs/:blogId/feed-monitor', currentUser, requireCsrf, async (req, res, next) => {
  try {
    if (!/^[1-9]\d*$/.test(String(req.params.blogId || ''))) {
      return res.status(400).json({ error: 'invalid_blog_id' });
    }
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled_boolean_required' });
    const owned = await query(
      `SELECT b.id
       FROM blogs b
       JOIN editorial_selected_blogs selected
         ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [req.params.blogId, req.user.id]
    );
    if (!owned.rowCount) {
      const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [req.params.blogId, req.user.id]);
      return exists.rowCount
        ? res.status(409).json({ error: 'blog_not_selected' })
        : res.status(404).json({ error: 'blog_not_found' });
    }
    await audit(req.user.id, enabled ? 'feed_monitoring_enabled' : 'feed_monitoring_disabled', {
      blogId: String(req.params.blogId),
      source: 'user_toggle'
    });
    let checks = [];
    if (enabled) checks = await runEnabledFeedChecks(req.user.id, req.params.blogId);
    res.setHeader('Cache-Control','no-store');
    res.json({ enabled, checks, message: enabled
      ? 'Monitoramento ativado. A análise será repetida nas próximas sincronizações do Blogger.'
      : 'Monitoramento pausado. Nenhuma nova análise automática será iniciada.' });
  } catch (e) {
    if (e?.code === '42P01') return res.status(503).json({ error: 'selected_blog_schema_pending' });
    next(e);
  }
});

/*
 * ============================================================
 * FEED COMPLETO PARA COMPARTILHAMENTO COM CHATGPT
 * ============================================================
 */

router.get(
  '/blogs/:blogId/share-feed',
  currentUser,
  async (req, res, next) => {
    try {
      const owned = await query(
        `SELECT b.blogger_blog_id, b.name, b.url
         FROM blogs b
         JOIN editorial_selected_blogs selected
           ON selected.user_id=b.user_id AND selected.blog_id=b.id
         WHERE b.id=$1 AND b.user_id=$2`,
        [
          req.params.blogId,
          req.user.id
        ]
      );

      if (!owned.rowCount) {
        return res.status(404).json({
          error: 'blog_not_found'
        });
      }

      const auth = await authForUser(req.user.id);
      const bloggerBlogId = owned.rows[0].blogger_blog_id;

      const [posts, pages] = await Promise.all([
        listPosts(auth, bloggerBlogId),
        listPages(auth, bloggerBlogId)
      ]);

      await audit(
        req.user.id,
        'feed_prepared_for_sharing',
        {
          blogId: req.params.blogId,
          articles: posts.length,
          pages: pages.length
        }
      );

      res.setHeader('Cache-Control', 'no-store');

      res.json({
        blog: {
          name: owned.rows[0].name,
          url: owned.rows[0].url
        },
        totalArticles: posts.length,
        totalPages: pages.length,
        items: [...posts, ...pages]
      });
    } catch (e) {
      next(e);
    }
  }
);


// Legacy duplicate /blogs/:blogId/sync handler removed; all sync requests use the selected-blog guarded route above.

// Read-only, tenant-scoped cross-blog analysis. No Blogger content is modified.
router.post(
  '/analysis/cross-blog',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const blogsResult = await query(
        `SELECT id, name, url, sync_status, synced_at
         FROM blogs WHERE user_id=$1 ORDER BY id`,
        [req.user.id]
      );
      if (!blogsResult.rowCount) {
        return res.status(409).json({ error: 'catalog_empty', message: 'Nenhum blog foi sincronizado ainda.' });
      }
      const incomplete = blogsResult.rows.filter(blog => blog.sync_status !== 'success' || !blog.synced_at);
      if (incomplete.length) {
        return res.status(409).json({
          error: 'catalog_sync_incomplete',
          message: 'A comparação cruzada exige que todos os blogs estejam sincronizados com sucesso.',
          blogs: incomplete.map(blog => ({ id: blog.id, name: blog.name, sync_status: blog.sync_status }))
        });
      }
      const postsResult = await query(
        `SELECT p.id, p.blog_id, b.name AS blog_name, b.url AS blog_url,
                p.title, p.url, p.content_html, p.content_text
         FROM posts p
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
         WHERE p.user_id=$1 AND p.availability_status='available'
         ORDER BY p.blog_id, p.id LIMIT 2001`,
        [req.user.id]
      );
      if (postsResult.rowCount > 2000) {
        return res.status(413).json({
          error: 'cross_blog_catalog_too_large',
          limit: 2000,
          message: 'O catálogo ultrapassou o limite seguro desta versão. Nenhuma análise parcial foi executada.'
        });
      }
      const findings = analyzeCrossBlogPosts(postsResult.rows);
      const blogSummary = blogsResult.rows.map(blog => ({
        id: blog.id, name: blog.name, url: blog.url, synced_at: blog.synced_at
      }));
      await audit(req.user.id, 'cross_blog_analysis_run', {
        blogs: blogSummary.length, articles: postsResult.rowCount, findings: findings.length
      });
      return res.json({
        scope: 'cross_blog_read_only',
        blogs: blogSummary,
        blog_count: blogSummary.length,
        articles: postsResult.rowCount,
        findings_count: findings.length,
        findings,
        checked_at: new Date().toISOString(),
        note: 'Relatório textual somente de leitura. Os sinais não comprovam canibalização; valide dados do Search Console antes de qualquer decisão editorial.'
      });
    } catch (error) {
      next(error);
    }
  }
);



/*
 * Perfil global do Blogger: uma única fonte de contexto para as inteligências
 * editorial e técnica. A inferência é baseada no catálogo e nunca substitui
 * campos confirmados pelo proprietário.
 */
async function requireSelectedProfileBlog(req, res) {
  const blogId = String(req.params.blogId || '');
  if (!/^[1-9]\\d*$/.test(blogId)) {
    res.status(400).json({ error: 'invalid_blog_id' });
    return null;
  }
  const owned = await query(
    `SELECT b.id,b.name,b.url,b.blogger_blog_id
     FROM blogs b
     JOIN editorial_selected_blogs s
       ON s.user_id=b.user_id AND s.blog_id=b.id
     WHERE b.id=$1 AND b.user_id=$2
     LIMIT 1`,
    [blogId, req.user.id]
  );
  if (owned.rowCount) return owned.rows[0];
  const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
  res.status(exists.rowCount ? 409 : 404).json({
    error: exists.rowCount ? 'blog_not_selected' : 'blog_not_found'
  });
  return null;
}

router.get('/blogs/:blogId/profile', currentUser, async (req,res,next)=>{
  try {
    const blog = await requireSelectedProfileBlog(req,res);
    if (!blog) return;
    const result = await query(
      `SELECT detected_profile,confirmed_profile,evidence,source_fingerprint,
              scan_status,confidence,scanned_documents,last_scanned_at,confirmed_at,updated_at
       FROM editorial_blog_profiles WHERE user_id=$1 AND blog_id=$2`,
      [req.user.id,blog.id]
    );
    const row = result.rows[0] || null;
    const detected = row?.detected_profile || {};
    const confirmed = row?.confirmed_profile || {};
    res.setHeader('Cache-Control','no-store');
    return res.json({
      blog:{id:String(blog.id),name:blog.name,url:blog.url},
      profile:row ? {...detected,...confirmed,confirmed_fields:Object.keys(confirmed),detected_profile:detected,confirmed_profile:confirmed} : null,
      evidence:row?.evidence || null,
      scan:{status:row?.scan_status || 'not_scanned',confidence:Number(row?.confidence||0),documents:row?.scanned_documents||0,lastScannedAt:row?.last_scanned_at||null},
      needsConfirmation:['language','niche','audience','purpose'].some(key=>!Object.hasOwn(confirmed,key))
    });
  } catch(error) {
    if(error?.code==='42P01') return res.status(503).json({error:'blog_profile_migration_pending'});
    next(error);
  }
});

router.post('/blogs/:blogId/profile/scan', currentUser, requireCsrf, async(req,res,next)=>{
  try {
    const blog = await requireSelectedProfileBlog(req,res);
    if (!blog) return;
    const documents = await query(
      `SELECT 'article:'||id::text AS id,'article' AS document_type,title,
              LEFT(COALESCE(NULLIF(content_text,''),content_html,''),6000) AS content_text,
              updated_at
       FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
       UNION ALL
       SELECT 'page:'||id::text AS id,'page' AS document_type,title,
              LEFT(COALESCE(NULLIF(content_text,''),content_html,''),6000) AS content_text,
              updated_at
       FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
       ORDER BY document_type,id LIMIT 4001`,
      [req.user.id,blog.id]
    );
    if(documents.rowCount>4000) return res.status(413).json({
      error:'blog_profile_catalog_too_large',limit:4000,
      message:'O catálogo excedeu o limite seguro desta etapa. Nenhum perfil parcial foi salvo.'
    });
    const fingerprintInput = documents.rows.map(item=>[
      item.id,item.title||'',item.updated_at?new Date(item.updated_at).toISOString():'',
      crypto.createHash('sha256').update(String(item.content_text||'')).digest('hex')
    ].join('|')).join('\\n');
    const fingerprint = crypto.createHash('sha256').update(fingerprintInput).digest('hex');
    let blogMetadata = blog;
    try {
      const auth = await authForUser(req.user.id);
      const detail = await google.blogger({version:'v3',auth}).blogs.get({blogId:blog.blogger_blog_id});
      blogMetadata = {...blog,description:detail.data?.description||'',locale:detail.data?.locale||null};
    } catch (metadataError) {
      console.warn('[blog-profile-metadata-unavailable]', metadataError?.code || metadataError?.message || 'unknown');
    }
    const inferred = inferBlogProfile(documents.rows,blogMetadata);
    const saved = await query(
      `INSERT INTO editorial_blog_profiles
        (user_id,blog_id,detected_profile,evidence,source_fingerprint,scan_status,confidence,scanned_documents,last_scanned_at)
       VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$8,$6,$7,now())
       ON CONFLICT(user_id,blog_id) DO UPDATE SET
         detected_profile=EXCLUDED.detected_profile,
         evidence=EXCLUDED.evidence,
         source_fingerprint=EXCLUDED.source_fingerprint,
         scan_status=EXCLUDED.scan_status,confidence=EXCLUDED.confidence,
         scanned_documents=EXCLUDED.scanned_documents,last_scanned_at=now(),updated_at=now()
       RETURNING detected_profile,confirmed_profile,evidence,confidence,scanned_documents,last_scanned_at,confirmed_at`,
      [req.user.id,blog.id,JSON.stringify(inferred),JSON.stringify(inferred.evidence),fingerprint,inferred.confidence,documents.rowCount?'ready':'partial',documents.rowCount]
    );
    await audit(req.user.id,'editorial_blog_profile_scanned',{
      blogId:String(blog.id),documents:documents.rowCount,
      language:inferred.language,niche:inferred.niche,confidence:inferred.confidence
    });
    const row=saved.rows[0];
    res.setHeader('Cache-Control','no-store');
    return res.json({
      ok:true,
      profile:{...row.detected_profile,...row.confirmed_profile,detected_profile:row.detected_profile,confirmed_profile:row.confirmed_profile},
      evidence:row.evidence,
      scan:{status:row.scan_status,confidence:Number(row.confidence),documents:row.scanned_documents,lastScannedAt:row.last_scanned_at},
      needsConfirmation:['language','niche','audience','purpose'].some(key=>!Object.hasOwn(row.confirmed_profile||{},key)),
      message:'Perfil inferido a partir do catálogo. Confirme ou ajuste os campos antes que as análises especializadas o usem como contexto definitivo.'
    });
  } catch(error) {
    if(error?.code==='42P01') return res.status(503).json({error:'blog_profile_migration_pending'});
    next(error);
  }
});

router.put('/blogs/:blogId/profile', currentUser, requireCsrf, async(req,res,next)=>{
  try {
    const blog=await requireSelectedProfileBlog(req,res);
    if(!blog) return;
    const allowed=['language','niche','audience','purpose'];
    const submitted=req.body?.profile;
    if(!submitted || typeof submitted!=='object' || Array.isArray(submitted)) {
      return res.status(400).json({error:'profile_object_required'});
    }
    const confirmed={};
    for(const key of allowed) {
      if(submitted[key]===undefined) continue;
      if(typeof submitted[key]!=='string' || !submitted[key].trim() || submitted[key].length>180) {
        return res.status(400).json({error:'invalid_profile_field',field:key});
      }
      confirmed[key]=submitted[key].trim();
    }
    if(!Object.keys(confirmed).length) return res.status(400).json({error:'profile_fields_required'});
    const saved=await query(
      `INSERT INTO editorial_blog_profiles(user_id,blog_id,confirmed_profile,confirmed_at,updated_at)
       VALUES($1,$2,$3::jsonb,now(),now())
       ON CONFLICT(user_id,blog_id) DO UPDATE SET
         confirmed_profile=editorial_blog_profiles.confirmed_profile || EXCLUDED.confirmed_profile,
         confirmed_at=now(),updated_at=now()
       RETURNING detected_profile,confirmed_profile,evidence,scan_status,confidence,scanned_documents,last_scanned_at,confirmed_at`,
      [req.user.id,blog.id,JSON.stringify(confirmed)]
    );
    await audit(req.user.id,'editorial_blog_profile_confirmed',{
      blogId:String(blog.id),fields:Object.keys(confirmed)
    });
    const row=saved.rows[0];
    res.setHeader('Cache-Control','no-store');
    return res.json({
      ok:true,
      profile:{...row.detected_profile,...row.confirmed_profile,detected_profile:row.detected_profile,confirmed_profile:row.confirmed_profile},
      scan:{status:row.scan_status,confidence:Number(row.confidence||0),documents:row.scanned_documents,lastScannedAt:row.last_scanned_at},
      confirmedAt:row.confirmed_at,
      message:'Perfil confirmado. As próximas análises poderão usar estes dados como contexto do blog.'
    });
  } catch(error) {
    if(error?.code==='42P01') return res.status(503).json({error:'blog_profile_migration_pending'});
    next(error);
  }
});

router.post(
  '/blogs/:blogId/analyze',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const blogId = String(req.params.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const active = await query(
        `SELECT b.id
         FROM blogs b
         JOIN editorial_selected_blogs selected
           ON selected.user_id=b.user_id AND selected.blog_id=b.id
         WHERE b.id=$1 AND b.user_id=$2
         LIMIT 1`,
        [blogId, req.user.id]
      );
      if (!active.rowCount) {
        const exists = await query('SELECT 1 FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
        return exists.rowCount
          ? res.status(409).json({ error: 'blog_not_selected' })
          : res.status(404).json({ error: 'blog_not_found' });
      }
      const result = await query(
        `SELECT 'article:'||p.id::text AS id,p.id AS source_id,'article' AS content_type,
                p.title,p.url,p.content_html,p.content_text
         FROM posts p
         WHERE p.blog_id=$1 AND p.user_id=$2 AND p.availability_status='available'
         UNION ALL
         SELECT 'page:'||pg.id::text AS id,pg.id AS source_id,'page' AS content_type,
                pg.title,pg.url,pg.content_html,pg.content_text
         FROM pages pg
         WHERE pg.blog_id=$1 AND pg.user_id=$2 AND pg.availability_status='available'
         ORDER BY content_type,id
         LIMIT 4001`,
        [blogId, req.user.id]
      );
      if (result.rowCount > 4000) {
        return res.status(413).json({
          error: 'active_blog_catalog_too_large',
          limit: 4000,
          message: 'O catálogo deste blog ultrapassou o limite seguro. Nenhuma análise parcial foi executada.'
        });
      }
      const allFindings=analyzePosts(result.rows);
      const articleIds=new Set(result.rows.filter(item=>item.content_type==='article').map(item=>String(item.id)));
      const pageIds=new Set(result.rows.filter(item=>item.content_type==='page').map(item=>String(item.id)));
      const articleFindings=allFindings.filter(finding=>(finding.posts||[]).length>0&&finding.posts.every(item=>articleIds.has(String(item.id))));
      const pageFindings=allFindings.filter(finding=>(finding.posts||[]).length>0&&finding.posts.every(item=>pageIds.has(String(item.id))));
      const crossTypeFindings=allFindings.filter(finding=>(finding.posts||[]).some(item=>articleIds.has(String(item.id)))&&(finding.posts||[]).some(item=>pageIds.has(String(item.id))));
      const findings=[...articleFindings,...pageFindings];
      const problemsByDocument = new Map(result.rows.map(item => [String(item.id), []]));
      for (const finding of findings) {
        for (const document of finding.posts || []) {
          const target = problemsByDocument.get(String(document.id));
          if (!target) continue;
          target.push({
            type: finding.classification === 'sinal_fraco' ? 'sinal_fraco' : 'possivel_conflito',
            risk: finding.risk,
            score: finding.score,
            relatedDocument: (finding.posts || []).find(item => String(item.id) !== String(document.id)) || null,
            relatedArticle: (finding.posts || []).find(item => String(item.id) !== String(document.id)) || null,
            sharedTerms: finding.shared_terms || [],
            sharedPhrases: finding.shared_phrases || [],
            recommendation: finding.recommendation
          });
        }
      }
      const documents = result.rows.map(item => ({
        id: item.source_id,
        documentKey: item.id,
        contentType: item.content_type,
        title: item.title,
        url: item.url,
        content_html: item.content_html || '',
        problems: problemsByDocument.get(String(item.id)) || []
      }));
      await query(
        `INSERT INTO analysis_runs(user_id,blog_id,result) VALUES($1,$2,$3)`,
        [req.user.id, blogId, JSON.stringify({ findings, crossTypeFindings, documents, articles: documents.filter(item => item.contentType === 'article'), pages: documents.filter(item => item.contentType === 'page') })]
      );
      await audit(req.user.id, 'analysis_run', {
        blogId, articles: documents.filter(item => item.contentType === 'article').length,
        pages: documents.filter(item => item.contentType === 'page').length, findings: findings.length,crossTypeFindings:crossTypeFindings.length
      });
      const articleDocuments = documents.filter(item => item.contentType === 'article');
      // Page content is reviewed through the dedicated page workflow; keep this session payload compact.
      const pageDocuments = documents.filter(item => item.contentType === 'page').map(({ id, title, url, problems }) => ({ id, title, url, problems }));
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        posts: articleDocuments.length,
        articles: articleDocuments,
        pages: pageDocuments,
        articleCount: articleDocuments.length,
        pageCount: pageDocuments.length,
        documents: documents.length,
        findings,
        crossTypeFindings,
        note: 'Similaridade textual é um indício, não prova de canibalização. Artigos são comparados com artigos e páginas com páginas. Sinais entre artigo e página ficam separados como possíveis conflitos entre formatos; valide intenção de busca e dados do Search Console.'
      });
    } catch (error) { next(error); }
  }
);


/*
 * ============================================================
 * DOWNLOAD DE TODOS OS ARTIGOS
 * ============================================================
 */

router.get(
  '/blogs/:blogId/download-all',
  currentUser,
  async (req, res, next) => {
    try {
      const blogResult = await query(
        `SELECT
          id,
          blogger_blog_id,
          name,
          url
         FROM blogs
         WHERE id=$1 AND user_id=$2`,
        [
          req.params.blogId,
          req.user.id
        ]
      );

      if (!blogResult.rowCount) {
        return res.status(404).json({
          error: 'blog_not_found'
        });
      }

      const blog = blogResult.rows[0];

      const postsResult = await query(
        `SELECT
          id,
          blogger_post_id,
          title,
          url,
          content_html,
          updated_at
         FROM posts
         WHERE blog_id=$1
           AND user_id=$2
         ORDER BY id ASC`,
        [
          blog.id,
          req.user.id
        ]
      );

      if (!postsResult.rowCount) {
        return res.status(404).json({
          error: 'no_posts',
          message:
            'Nenhum artigo sincronizado foi encontrado. Sincronize o blog antes de baixar.'
        });
      }

      const safeBlogName =
        safeFileName(blog.name, 'blogger');

      const zipFileName =
        `blogger-seo-${safeBlogName}-artigos.zip`;

      res.status(200);

      res.setHeader(
        'Content-Type',
        'application/zip'
      );

      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${zipFileName}"`
      );

      res.setHeader(
        'Cache-Control',
        'no-store'
      );

      const archive = new ZipArchive({
        zlib: {
          level: 9
        }
      });

      archive.on('error', error => {
        console.error(
          '[zip-error]',
          error
        );

        if (!res.headersSent) {
          next(error);
        } else {
          res.destroy(error);
        }
      });

      archive.pipe(res);

      const usedNames = new Set();

      const manifest = {
        version: 1,
        generatedAt:
          new Date().toISOString(),

        blog: {
          id: blog.id,
          bloggerBlogId:
            blog.blogger_blog_id,
          name: blog.name,
          url: blog.url
        },

        totalArticles:
          postsResult.rowCount,

        articles: []
      };

      for (const post of postsResult.rows) {
        const baseName =
          safeFileName(
            post.title,
            `artigo-${post.id}`
          );

        const fileName =
          uniqueFileName(
            baseName,
            usedNames
          );

        const html =
          typeof post.content_html === 'string'
            ? post.content_html
            : '';

        archive.append(
          html,
          {
            name: `artigos/${fileName}`
          }
        );

        manifest.articles.push({
          databaseId: post.id,
          bloggerPostId:
            post.blogger_post_id,
          title: post.title,
          url: post.url,
          file:
            `artigos/${fileName}`,
          updatedAt:
            post.updated_at
        });
      }

      archive.append(
        JSON.stringify(
          manifest,
          null,
          2
        ),
        {
          name: 'manifest.json'
        }
      );

      await archive.finalize();

      await audit(
        req.user.id,
        'articles_downloaded_zip',
        {
          blogId: blog.id,
          posts:
            postsResult.rowCount
        }
      );
    } catch (e) {
      next(e);
    }
  }
);


/*
 * ============================================================
 * CRIAÇÃO DE PROPOSTA INDIVIDUAL
 * ============================================================
 */

router.post(
  '/posts/:postId/proposals',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      if (!await proposalBackupIntegritySchemaReady(query)) {
        return res.status(503).json({
          error: 'proposal_backup_integrity_migration_pending',
          message: 'A proteção de integridade dos backups precisa ser habilitada em Configurações antes de criar novas propostas.'
        });
      }
      const { html } = req.body || {};

      if (
        typeof html !== 'string' ||
        !html.trim() ||
        html.length > 1000000
      ) {
        return res.status(400).json({
          error: 'invalid_html'
        });
      }

      const r = await query(
        `SELECT p.id,p.content_html,p.title,p.url,p.blogger_post_id,b.blogger_blog_id
         FROM posts p
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
         JOIN editorial_selected_blogs selected
           ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE p.id=$1 AND p.user_id=$2`,
        [req.params.postId, req.user.id]
      );

      if (!r.rowCount) {
        return res.status(404).json({ error: 'post_not_found' });
      }

      const post = r.rows[0];
      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, post.blogger_blog_id, post.blogger_post_id);
      if (!live || String(live.id) !== String(post.blogger_post_id) ||
          String(live.title || '') !== String(post.title || '') ||
          String(live.url || '') !== String(post.url || '')) {
        return res.status(409).json({
          error: 'post_identity_mismatch',
          message: 'A identidade do artigo no Blogger mudou. Sincronize o blog antes de salvar a proposta.'
        });
      }
      if (!compareProposalRemoteHtml(live.content || '', post.content_html || '').matches) {
        return res.status(409).json({
          error: 'post_sync_stale',
          message: 'O HTML publicado difere do catálogo sincronizado. Sincronize o blog antes de salvar a proposta.'
        });
      }

      const previousHtml = live.content || '';

      const changeCount =
        countChangedSections(
          previousHtml,
          html
        );

      const b = await query(
        `INSERT INTO post_backups(
          user_id,
          post_id,
          previous_html,
          proposed_html,
          change_count,
          previous_html_sha256,
          proposed_html_sha256,
          integrity_version,
          integrity_recorded_at
        )
        VALUES($1,$2,$3,$4,$5,$6,$7,1,now())
        RETURNING
          id,
          status,
          created_at,
          change_count`,
        [
          req.user.id,
          r.rows[0].id,
          previousHtml,
          html,
          changeCount,
          hashBackupHtml(previousHtml),
          hashBackupHtml(html)
        ]
      );

      await audit(
        req.user.id,
        'proposal_created',
        {
          proposalId:
            b.rows[0].id,
          postId:
            r.rows[0].id,
          changeCount
        }
      );

      res.status(201).json({
        proposal:
          b.rows[0],

        message:
          'Proposta salva. Nenhuma alteração foi enviada ao Blogger.'
      });
    } catch (e) {
      next(e);
    }
  }
);


/*
 * ============================================================
 * RECÁLCULO DAS CONTAGENS
 * ============================================================
 */

router.post(
  '/proposals/recalculate-counts',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    const client =
      await pool.connect();

    try {
      await client.query(
        'BEGIN'
      );

      const proposalsResult =
        await client.query(
          `SELECT
            id,
            previous_html,
            proposed_html
           FROM post_backups
           WHERE user_id=$1
           ORDER BY id ASC
           LIMIT 500
           FOR UPDATE`,
          [
            req.user.id
          ]
        );

      let updated = 0;

      for (
        const proposal
        of proposalsResult.rows
      ) {
        const changeCount =
          countChangedSections(
            proposal.previous_html || '',
            proposal.proposed_html || ''
          );

        await client.query(
          `UPDATE post_backups
           SET change_count=$1
           WHERE id=$2
             AND user_id=$3`,
          [
            changeCount,
            proposal.id,
            req.user.id
          ]
        );

        updated++;
      }

      await client.query(
        'COMMIT'
      );

      await audit(
        req.user.id,
        'proposal_counts_recalculated',
        {
          updated
        }
      );

      res.json({
        ok: true,
        updated,

        message:
          `${updated} propostas tiveram suas contagens recalculadas. Nenhum artigo foi publicado.`
      });

    } catch (e) {
      try {
        await client.query(
          'ROLLBACK'
        );
      } catch {}

      next(e);

    } finally {
      client.release();
    }
  }
);


router.get(
  '/proposals',
  currentUser,
  async (req, res, next) => {
    try {
      const r = await query(
        `SELECT
          pb.id,
          pb.post_id,
          pb.status,
          pb.change_count,
          pb.created_at,
          pb.applied_at,
          p.title,
          p.url
         FROM post_backups pb
         JOIN posts p
           ON p.id=pb.post_id
         JOIN editorial_selected_blogs selected
           ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE pb.user_id=$1
           AND p.user_id=$1
         ORDER BY pb.id DESC
         LIMIT 100`,
        [
          req.user.id
        ]
      );

      res.json({
        proposals:
          r.rows
      });

    } catch (e) {
      next(e);
    }
  }
);


/*
 * ============================================================
 * BLOQUEIO DE APROVAÇÃO IMEDIATA (COMPATIBILIDADE)
 * ============================================================
 *
 * A rota antiga permanece registrada para devolver um erro claro
 * a clientes desatualizados. Ela nunca grava no Blogger.
 *
 * A única escrita automática permitida passa pelo processador
 * durável da fila individual, após cinco minutos, conferência do
 * conteúdo original e releitura de confirmação no Blogger.
 * ============================================================
 */

router.post('/proposals/:id/approve', currentUser, requireCsrf, (_req,res) => res.status(409).json({error:'five_minute_schedule_required',message:'A aprovação imediata foi desativada. Autorize a correção individual pela fila de cinco minutos; ela só será aplicada após nova conferência do artigo.'}));
router.post(
  '/proposals/:id/restore',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    let client;
    let row;
    let remoteWriteStarted = false;
    let claimed = false;

    try {
      const proposalId = parsePositiveBigIntId(req.params.id);
      if (!proposalId) return res.status(400).json({ error: 'invalid_proposal_id' });
      if (!await proposalBackupIntegritySchemaReady(query)) {
        return res.status(503).json({ error: 'proposal_backup_integrity_migration_pending' });
      }
      client = await pool.connect();
      await client.query('BEGIN');
      const selected = await client.query(
        `SELECT pb.*, p.blogger_post_id, p.updated_at AS local_updated_at,
                b.blogger_blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         JOIN blogs b ON b.id=p.blog_id
         JOIN editorial_selected_blogs selected
           ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE pb.id=$1 AND pb.user_id=$2
           AND p.user_id=$2 AND b.user_id=$2
         FOR UPDATE OF pb, p`,
        [proposalId, req.user.id]
      );

      if (!selected.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'backup_not_found' });
      }

      row = selected.rows[0];
      const bloggerWriteGrant = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
      const bloggerGrantedScopes = Array.isArray(bloggerWriteGrant.rows[0]?.scopes) ? bloggerWriteGrant.rows[0].scopes : [];
      if (!bloggerGrantedScopes.includes(BLOGGER_SCOPE)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'blogger_write_scope_required', message: 'Autorize a permissão de escrita do Blogger antes de restaurar este artigo. Nenhuma alteração foi enviada.' });
      }
      if (row.status !== 'applied') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'backup_not_applied', status: row.status });
      }
      const backupIntegrity = verifyProposalBackupIntegrity(row);
      if (!backupIntegrity.valid) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: backupIntegrity.reason === 'integrity_mismatch' ? 'proposal_backup_integrity_mismatch' : 'proposal_backup_integrity_unverified',
          message: 'O backup original ou corrigido não possui integridade SHA-256 confirmada. Nenhuma restauração foi enviada ao Blogger.'
        });
      }

      claimed = await transitionProposalStatus(client, {
        id: row.id,
        userId: req.user.id,
        expectedStatus: 'applied',
        nextStatus: 'restoring'
      });
      if (!claimed) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'backup_not_applied' });
      }
      await client.query('COMMIT');

      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      const remoteComparison = compareProposalRemoteHtml(live?.content, row.proposed_html);
      const timestampChanged = row.local_updated_at && live?.updated &&
        new Date(live.updated).getTime() !== new Date(row.local_updated_at).getTime();
      if (!remoteComparison.matches || timestampChanged) {
        await transitionProposalStatus(pool, {
          id: row.id,
          userId: req.user.id,
          expectedStatus: 'restoring',
          nextStatus: 'applied'
        });
        claimed = false;
        await audit(req.user.id, 'proposal_restore_blocked_remote_mismatch', {
          proposalId: String(row.id), postId: String(row.post_id),
          reason: remoteComparison.reason || 'remote_updated_timestamp_changed',
          remoteHash: remoteComparison.remoteHash,
          expectedHash: remoteComparison.expectedHash
        });
        return res.status(remoteComparison.reason === 'content_unavailable' ? 502 : 409).json({
          error: remoteComparison.reason === 'content_unavailable' ? 'blogger_content_unavailable' : 'blogger_content_changed',
          message: 'O conteúdo atual no Blogger não corresponde exatamente à versão corrigida salva nesta proposta. Nenhuma restauração foi enviada. Sincronize e revise o artigo antes de tentar novamente.'
        });
      }

      remoteWriteStarted = true;
      const restoredResult = await updatePost(auth, row.blogger_blog_id, row.blogger_post_id, row.previous_html);
      const restoredUpdatedAt = restoredResult?.data?.updated || restoredResult?.updated || null;

      await client.query('BEGIN');
      await client.query(
        `UPDATE posts SET content_html=$1, content_text=$2,
                          updated_at=COALESCE($3, updated_at)
         WHERE id=$4 AND user_id=$5`,
        [row.previous_html, stripHtml(row.previous_html), restoredUpdatedAt, row.post_id, req.user.id]
      );
      const completed = await transitionProposalStatus(client, {
        id: row.id,
        userId: req.user.id,
        expectedStatus: 'restoring',
        nextStatus: 'restored'
      });
      if (!completed) throw new Error('proposal_state_transition_lost_after_remote_restore');
      await client.query(
        `UPDATE post_backups SET restored_at=now()
         WHERE id=$1 AND user_id=$2`,
        [row.id, req.user.id]
      );
      await client.query(
        `INSERT INTO audit_events(user_id,event_type,details)
         VALUES($1,'proposal_restored',$2)`,
        [req.user.id, JSON.stringify({ proposalId: row.id, postId: row.post_id })]
      );
      await client.query('COMMIT');
      claimed = false;
      return res.json({ ok: true, restoredBackupId: row.id });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch {}
      if (claimed && !remoteWriteStarted && row?.id) {
        try {
          await transitionProposalStatus(pool, {
            id: row.id,
            userId: req.user.id,
            expectedStatus: 'restoring',
            nextStatus: 'applied'
          });
        } catch (releaseError) {
          console.error('[proposal-restore-claim-release]', releaseError.message);
        }
      }
      next(error);
    } finally {
      client?.release();
    }
  }
);


const editorialArchitectureSchemaReady = async () => {
  const result = await query("SELECT to_regclass('public.editorial_html_architecture_versions') IS NOT NULL AS ready");
  return Boolean(result.rows[0]?.ready);
};

// Read the active structure and its version history; source HTML is never returned or stored.
router.get('/editorial/html-architecture', currentUser, async (req, res, next) => {
  try {
    if (!await editorialArchitectureSchemaReady()) return res.status(503).json({ error: 'editorial_html_architecture_migration_pending' });
    const selected = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_selected_blog_required' });
    const blogId = selected.rows[0].blog_id;
    const [active, versions] = await Promise.all([
      query(`SELECT id,version_no,content_type,structure,inventory,structure_sha256,created_at
             FROM editorial_html_architecture_versions WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE
             ORDER BY CASE content_type WHEN 'article' THEN 1 WHEN 'page' THEN 2 ELSE 3 END`, [req.user.id, blogId]),
      query(`SELECT id,version_no,content_type,is_active,created_at
             FROM editorial_html_architecture_versions WHERE user_id=$1 AND blog_id=$2
             ORDER BY version_no DESC LIMIT 20`, [req.user.id, blogId])
    ]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ active: active.rows[0] || null, active_by_scope: Object.fromEntries(active.rows.map(row => [row.content_type, row])), versions: versions.rows, source_html_stored: false, sharedAcrossConnectedBlogs: false });
  } catch (error) { next(error); }
});

router.post('/editorial/html-architecture/analyze', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = extractEditorialArchitecture({ html: req.body?.html, contentType: req.body?.contentType });
    const extractedAssets = extractEmbeddedEditorialAssets({ html: req.body?.html });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ architecture: result, extractedAssets, message: 'Estrutura e blocos CSS/JavaScript incorporados extraídos em memória. O HTML original e os textos editoriais não foram armazenados.' });
  } catch (error) {
    const known = ['html_template_required','html_template_too_large','html_template_too_many_elements','html_template_too_deep'];
    if (known.includes(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.post('/editorial/html-architecture', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  try {
    if (!await editorialArchitectureSchemaReady()) return res.status(503).json({ error: 'editorial_html_architecture_migration_pending' });
    const selected = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_selected_blog_required' });
    const blogId = selected.rows[0].blog_id;
    // Re-extract on the server; never trust a structure sent by the browser.
    const architecture = extractEditorialArchitecture({ html: req.body?.html, contentType: req.body?.contentType });
    const extractedAssets = extractEmbeddedEditorialAssets({ html: req.body?.html });
    const hasEmbeddedAssets = Boolean(extractedAssets.css || extractedAssets.js);
    const cssValidation = extractedAssets.css
      ? validateGlobalEditorialAssets({ css: extractedAssets.css, js: '', design_tokens: {} })
      : { valid: true, errors: [], assets: { css: '', js: '', design_tokens: {} } };
    const jsValidation = extractedAssets.js
      ? validateGlobalEditorialAssets({ css: '', js: extractedAssets.js, design_tokens: {} })
      : { valid: true, errors: [], assets: { css: '', js: '', design_tokens: {} } };
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-html-architecture'), hashtext($1))", [String(req.user.id) + ':' + String(blogId)]);
    await client.query('UPDATE editorial_html_architecture_versions SET is_active=FALSE WHERE user_id=$1 AND blog_id=$2 AND content_type=$3 AND is_active=TRUE', [req.user.id, blogId, architecture.content_type]);
    const saved = await client.query(
      `INSERT INTO editorial_html_architecture_versions
         (user_id,blog_id,version_no,content_type,structure,inventory,structure_sha256,is_active)
       SELECT $1,$2,COALESCE(MAX(version_no),0)+1,$3,$4::jsonb,$5::jsonb,$6,TRUE
       FROM editorial_html_architecture_versions WHERE user_id=$1 AND blog_id=$2
       RETURNING id,version_no,content_type,structure,inventory,structure_sha256,is_active,created_at`,
      [req.user.id, blogId, architecture.content_type, JSON.stringify(architecture.structure), JSON.stringify(architecture.inventory), architecture.structure_sha256]
    );
    let savedAssets = null;
    let assetSaveWarning = null;
    if (hasEmbeddedAssets) {
      const librarySchema = await client.query("SELECT to_regclass('public.editorial_asset_library_versions') IS NOT NULL AS ready");
      if (librarySchema.rows[0]?.ready) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-asset-library'), hashtext($1))", [String(req.user.id)]);
        const currentLibrary = await client.query(
          'SELECT css,js,design_tokens FROM editorial_asset_library_versions WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE LIMIT 1 FOR UPDATE',
          [req.user.id, blogId]
        );
        const previous = currentLibrary.rows[0] || { css: '', js: '', design_tokens: {} };
        const cssAccepted = Boolean(extractedAssets.css) && cssValidation.valid;
        const jsAccepted = Boolean(extractedAssets.js) && jsValidation.valid;
        if (cssAccepted || jsAccepted) {
          const nextCss = cssAccepted ? cssValidation.assets.css : previous.css || '';
          const nextJs = jsAccepted ? jsValidation.assets.js : previous.js || '';
          const tokens = previous.design_tokens || {};
          await client.query('UPDATE editorial_asset_library_versions SET is_active=FALSE WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE', [req.user.id, blogId]);
          const library = await client.query(
            `INSERT INTO editorial_asset_library_versions(user_id,blog_id,version_no,css,js,design_tokens,is_active)
             SELECT $1,$2,COALESCE(MAX(version_no),0)+1,$3,$4,$5::jsonb,TRUE
             FROM editorial_asset_library_versions WHERE user_id=$1 AND blog_id=$2
             RETURNING id,version_no,is_active,created_at`,
            [req.user.id, blogId, nextCss, nextJs, JSON.stringify(tokens)]
          );
          savedAssets = library.rows[0] || null;
        }
        const rejected = [];
        if (extractedAssets.css && !cssValidation.valid) rejected.push('CSS: ' + cssValidation.errors.join(', '));
        if (extractedAssets.js && !jsValidation.valid) rejected.push('JavaScript: ' + jsValidation.errors.join(', '));
        if (rejected.length) assetSaveWarning = 'Parte dos códigos extraídos ficou fora da biblioteca por segurança: ' + rejected.join('; ') + '. A arquitetura foi salva; revise o modelo importado.';
      } else {
        assetSaveWarning = 'Biblioteca global indisponível: migração de CSS/JavaScript pendente.';
      }
    }
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      ok: true,
      active: saved.rows[0],
      extractedAssetsSummary: { cssBlocks: extractedAssets.css_block_count, jsBlocks: extractedAssets.js_block_count, externalCss: extractedAssets.external_css_requires_manual_source, externalJs: extractedAssets.external_js_requires_manual_source, inlineStyleAttributes: extractedAssets.inline_style_attributes_detected },
      globalAssets: savedAssets ? { saved: true, version_no: savedAssets.version_no } : { saved: false, warning: assetSaveWarning },
      source_html_stored: false,
      source_text_stored: false,
      source_code_stored: false,
      message: 'Arquitetura salva. Blocos incorporados foram extraídos automaticamente; CSS/JavaScript só entram na biblioteca global quando passam na validação. Arquivos externos não são baixados automaticamente.'
    });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    const known = ['html_template_required','html_template_too_large','html_template_too_many_elements','html_template_too_deep'];
    if (known.includes(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  } finally { client?.release(); }
});

// Reusable CSS/JavaScript library scoped to the active Blogger. Source remains inert; no execution or Blogger write occurs here.
router.get('/editorial/asset-library', currentUser, async (req, res, next) => {
  try {
    const schema = await query("SELECT to_regclass('public.editorial_asset_library_versions') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) return res.status(503).json({ error: 'editorial_asset_library_migration_pending' });
    const selected = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_selected_blog_required' });
    const selectedBlogId = selected.rows[0].blog_id;
    const active = await query(
      `SELECT id,version_no,css,js,design_tokens,created_at
       FROM editorial_asset_library_versions
       WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE LIMIT 1`,
      [req.user.id, selectedBlogId]
    );
    const history = await query(
      `SELECT id,version_no,is_active,created_at
       FROM editorial_asset_library_versions WHERE user_id=$1 AND blog_id=$2
       ORDER BY version_no DESC LIMIT 20`,
      [req.user.id, selectedBlogId]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ active: active.rows[0] || null, versions: history.rows, sharedAcrossConnectedBlogs: false, executionEnabled: false });
  } catch (error) { next(error); }
});

router.post('/editorial/asset-library', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  try {
    const schema = await query("SELECT to_regclass('public.editorial_asset_library_versions') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) return res.status(503).json({ error: 'editorial_asset_library_migration_pending' });
    const selected = await query('SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_selected_blog_required' });
    const selectedBlogId = selected.rows[0].blog_id;
    const validation = validateGlobalEditorialAssets(req.body || {});
    if (!validation.valid) return res.status(422).json({ error: 'invalid_global_editorial_assets', details: validation.errors });
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-asset-library'), hashtext($1))", [String(req.user.id) + ':' + String(selectedBlogId)]);
    await client.query('UPDATE editorial_asset_library_versions SET is_active=FALSE WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE', [req.user.id, selectedBlogId]);
    const saved = await client.query(
      `INSERT INTO editorial_asset_library_versions(user_id,blog_id,version_no,css,js,design_tokens,is_active)
       SELECT $1,$2,COALESCE(MAX(version_no),0)+1,$3,$4,$5::jsonb,TRUE
       FROM editorial_asset_library_versions WHERE user_id=$1 AND blog_id=$2
       RETURNING id,version_no,css,js,design_tokens,is_active,created_at`,
      [req.user.id, selectedBlogId, validation.assets.css, validation.assets.js, JSON.stringify(validation.assets.design_tokens)]
    );
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ ok: true, active: saved.rows[0], sharedAcrossConnectedBlogs: false, executionEnabled: false, message: 'Nova versão salva somente para o Blogger selecionado. A versão anterior foi preservada no histórico; os códigos permanecem inertes.' });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client?.release(); }
});
