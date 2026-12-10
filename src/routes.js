import express from 'express';
import crypto from 'node:crypto';
import { ZipArchive } from 'archiver';
import { google } from 'googleapis';
import { createZipImportRouter } from './zip-import.js';
import { createCorrectionBatchesRouter } from './correction-batches.js';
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
import { extractHeroImageUrl } from './hero-image.js';
import { analyzeOnPageSeo } from './on-page-audit.js';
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
import { buildClaudeEditorialPackage, buildEditorialDraft, normalizeEditorialSources, validateClaudeEditorialResponse } from './claude-editorial.js';
import { assessEditorialCatalogReadiness } from './editorial-readiness.js';
import { validateGlobalEditorialAssets, renderEditorialDesignTokens, buildEditorialExportBundle } from './editorial-asset-library.js';
import { buildChatGptEditorialPrompt } from './chatgpt-editorial.js';
import { extractEditorialArchitecture } from './editorial-html-architecture.js';

export const router = express.Router();

const SESSION_MS = 14 * 24 * 60 * 60 * 1000;

async function userHasActiveSubscription(userId) {
  const result = await query(
    `SELECT 1 FROM user_subscriptions s
     JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
     WHERE s.user_id=$1
       AND (
         s.status='active'
         OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
         OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
       )
     LIMIT 1`,
    [userId]
  );
  return Boolean(result.rowCount);
}

function createOAuthState() {
  const issuedAt = Date.now().toString();
  const nonce = randomToken();
  const payload = `${issuedAt}.${nonce}`;
  const key = getTokenEncryptionKey();
  const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

const ANALYTICS_READONLY_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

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
  secure: process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true',
  sameSite: 'lax',
  path: '/'
};

async function currentUser(req, res, next) {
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

function requireCsrf(req, res, next) {
  const token = req.get('x-csrf-token') || req.body?._csrf;

  if (!token || !safeEqual(sha256(token), req.user.csrf_hash)) {
    return res.status(403).json({ error: 'csrf_invalid' });
  }

  next();
}

async function authForUser(userId) {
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
     JOIN LATERAL (
       SELECT event_type
       FROM audit_events
       WHERE user_id=b.user_id
         AND details->>'blogId'=b.id::text
         AND event_type IN ('feed_monitoring_enabled','feed_monitoring_disabled')
       ORDER BY created_at DESC, id DESC
       LIMIT 1
     ) setting ON setting.event_type='feed_monitoring_enabled'
     WHERE b.user_id=$1 AND ($2::bigint IS NULL OR b.id=$2)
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

export async function refreshBloggerCatalog(userId, bloggerBlogId = null, { allowInactive = false } = {}) {
  let selectedBlogId = bloggerBlogId;
  if (!selectedBlogId) {
    const active = await query(
      'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
      [userId]
    );
    if (!active.rowCount) return { error: 'active_blog_not_selected', total_blogs: 0, successful_blogs: 0, failed_blogs: 0 };
    selectedBlogId = String(active.rows[0].id);
  }
  const ownedActive = await query(
    `SELECT id,blogger_blog_id FROM blogs WHERE user_id=$1 AND id=$2${allowInactive ? '' : ' AND is_active=TRUE'}`,
    [userId, selectedBlogId]
  );
  if (!ownedActive.rowCount) return { error: 'active_blog_not_selected_or_not_owned', total_blogs: 0, successful_blogs: 0, failed_blogs: 0 };
  const result = await bloggerSync.syncBlog(userId, ownedActive.rows[0].blogger_blog_id, { allowInactive });
  if (!result.error && Number(result.failed_blogs || 0) === 0) {
    await runEnabledFeedChecks(userId, ownedActive.rows[0].id);
  }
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


/*
 * ============================================================
 * ROUTER DE LOTES DE CORREÇÕES
 * ============================================================
 *
 * Não publica nada no Blogger.
 *
 * Ele apenas organiza:
 *
 * - lotes;
 * - artigos selecionados;
 * - histórico;
 * - propostas associadas.
 * ============================================================
 */

router.use(createCorrectionBatchesRouter({
  currentUser,
  requireCsrf
}));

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
      prompt: 'consent',
      scope: ['openid', 'email', 'profile', BLOGGER_SCOPE],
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

      await client.query(
        `INSERT INTO user_subscriptions(user_id,plan_key,status,current_period_start,current_period_end)
         VALUES($1,'free','trialing',now(),now()+interval '14 days')
         ON CONFLICT(user_id) DO NOTHING`,
        [uid]
      );

      const prior = await client.query(
        'SELECT encrypted_refresh_token FROM oauth_tokens WHERE user_id=$1',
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
          (tokens.scope || '')
            .split(' ')
            .filter(Boolean)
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
      blogger: scopes.includes(BLOGGER_SCOPE),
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
      'SELECT id,name,url,ga4_property_id FROM blogs WHERE user_id=$1 AND is_active=TRUE ORDER BY name',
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
    const owned = await query('SELECT id FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE', [blogId, req.user.id]);
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    if (propertyId) {
      const auth = await authForUser(req.user.id);
      const properties = await listAccessibleGa4Properties(auth);
      if (!properties.some(property => property.id === propertyId)) {
        return res.status(400).json({ error: 'ga4_property_not_accessible' });
      }
    }
    const updated = await query(
      'UPDATE blogs SET ga4_property_id=$1 WHERE id=$2 AND user_id=$3 RETURNING id,ga4_property_id',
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
        'SELECT blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
        [blogId, req.user.id]
      );
      if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
      const result = await bloggerSync.syncBlog(req.user.id, owned.rows[0].blogger_blog_id);
      if (result.error) return res.status(result.error === 'subscription_not_active' ? 403 : 409).json({ error: result.error });
      const feedChecks = Number(result.failed_blogs || 0) === 0 ? await runEnabledFeedChecks(req.user.id, blogId) : { skipped: true, reason: 'partial_catalog_sync' };
      await audit(req.user.id, 'single_blog_synced', {
        blogId: String(blogId),
        successfulBlogs: result.successful_blogs,
        failedBlogs: result.failed_blogs
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ...result, feedChecks });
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
      // Keep the legacy endpoint name for existing clients, but never sync every
      // connected Blogger: only the customer's explicitly selected active blog.
      const active = await query(
        'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
        [req.user.id]
      );
      if (!active.rowCount) {
        return res.status(409).json({ error: 'active_blog_not_selected' });
      }
      const activeBlogId = String(active.rows[0].id);
      const result = await refreshBloggerCatalog(req.user.id, activeBlogId);
      if (result.error) return res.status(result.error === 'subscription_not_active' ? 403 : 409).json({ error: result.error });
      const feedChecks = Number(result.failed_blogs || 0) === 0
        ? await runEnabledFeedChecks(req.user.id, activeBlogId)
        : { skipped: true, reason: 'partial_catalog_sync' };
      await audit(req.user.id, 'active_blog_synced', {
        blogId: activeBlogId,
        totalBlogs: result.total_blogs,
        successfulBlogs: result.successful_blogs,
        failedBlogs: result.failed_blogs
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ...result, activeBlogId, feedChecks });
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
         FROM blogs WHERE user_id=$1 AND is_active=TRUE ORDER BY name ASC`,
        [req.user.id]
      ),
      query(
        `SELECT r.id, r.blog_id, b.name AS blog_name, r.status,
                r.started_at, r.finished_at, r.posts_seen,
                r.pages_seen, r.error_message
         FROM sync_runs r
         INNER JOIN blogs b ON b.id=r.blog_id AND b.user_id=r.user_id AND b.is_active=TRUE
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
      'SELECT ga4_property_id FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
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


async function loadGa4Pageviews(userId, blogId, type, { force = false } = {}) {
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
      'SELECT id,name,url,blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    if (!owned.rows[0].blogger_blog_id) {
      return res.status(409).json({ error: 'blogger_blog_id_missing' });
    }

    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
    const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
    if (!scopes.includes(BLOGGER_SCOPE)) {
      return res.status(403).json({ error: 'blogger_pageviews_scope_required' });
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


// ChatGPT prepares the external-news research prompt; it does not call a paid API.
router.post('/editorial/chatgpt-prompt', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = buildChatGptEditorialPrompt({
      topic: req.body?.topic,
      targetBlog: req.body?.targetBlog,
      targetBlogUrl: req.body?.targetBlogUrl,
      dateMode: req.body?.dateMode,
      date: req.body?.date,
      language: req.body?.language,
      category: req.body?.category,
      contentType: req.body?.researchContentType,
      market: req.body?.market,
      extraInstructions: req.body?.extraInstructions
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) {
    if (error.message === 'specific_date_required') {
      return res.status(400).json({ error: 'specific_date_required', message: 'Escolha uma data válida para a pesquisa.' });
    }
    next(error);
  }
});

// Editorial handoff: builds a Claude-ready brief from the authenticated user's nine-blog corpus.
router.post('/editorial/claude-package', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const topic = String(req.body?.topic || '').trim().slice(0, 500);
    const contentType = String(req.body?.contentType || 'article');
    const requestedBlogId = req.body?.blogId ? String(req.body.blogId) : '';
    if (!topic) return res.status(400).json({ error: 'topic_required' });
    if (!['article', 'page'].includes(contentType)) return res.status(400).json({ error: 'invalid_content_type' });

    const blogsResult = await query(
      'SELECT id,name,url,is_active,sync_status,last_successful_sync_at,last_sync_posts_count,last_sync_pages_count FROM blogs WHERE user_id=$1 ORDER BY name',
      [req.user.id]
    );
    if (!blogsResult.rowCount) return res.status(409).json({ error: 'no_connected_blogs' });
    const blogs = blogsResult.rows;
    const activeBlog = blogs.find(blog => blog.is_active === true);
    if (!activeBlog) return res.status(409).json({ error: 'active_blog_required', message: 'Escolha um Blogger ativo como destino.' });
    const targetBlog = requestedBlogId
      ? blogs.find(blog => String(blog.id) === requestedBlogId)
      : activeBlog;
    if (requestedBlogId && !targetBlog) return res.status(404).json({ error: 'blog_not_found' });
    if (targetBlog && !targetBlog.is_active) return res.status(409).json({ error: 'target_blog_not_active', message: 'O destino precisa ser o Blogger ativo da conta.' });
    let sources;
    try { sources = normalizeEditorialSources(req.body?.sources ?? []); }
    catch (error) { return res.status(400).json({ error: error.message || 'invalid_sources' }); }

    const readiness = assessEditorialCatalogReadiness(blogs);
    if (!readiness.ready) {
      return res.status(409).json({
        error: 'editorial_catalog_not_ready',
        message: readiness.connected_blogs !== readiness.expected_blogs
          ? 'Selecione um Blogger ativo antes de preparar o briefing editorial.'
          : 'O catálogo de um ou mais blogs está desatualizado. Sincronize o Blogger ativo antes de preparar o briefing.',
        catalog: readiness
      });
    }

    // Enforce the feed-monitoring gate on the server, not only in the browser UI.
    // Every connected Blogger in this tenant must be monitored and have a completed initial analysis.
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
       WHERE b.user_id=$1
       ORDER BY b.id`,
      [req.user.id]
    );
    const monitoredBlogs = monitorResult.rows;
    const monitoringReady = monitoredBlogs.length === readiness.expected_blogs &&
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
        message: 'Ative o Monitoramento automático do feed e conclua a análise inicial de todos os blogs conectados antes de preparar o pacote editorial.',
        monitoring: { expected_blogs: readiness.expected_blogs, monitored_blogs: monitoredBlogs.length, blogs_pending: pending }
      });
    }

    const corpusResult = await query(
      `SELECT p.id::text AS id,p.blog_id::text AS blog_id,b.name AS blog_name,b.url AS blog_url,
              p.title,p.url,p.content_html,p.updated_at,p.labels,'article'::text AS document_type
       FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
       WHERE p.user_id=$1 AND p.blog_id IN (SELECT id FROM blogs WHERE user_id=$1)
       UNION ALL
       SELECT pg.id::text AS id,pg.blog_id::text AS blog_id,b.name AS blog_name,b.url AS blog_url,
              pg.title,pg.url,pg.content_html,pg.updated_at,pg.labels,'page'::text AS document_type
       FROM pages pg JOIN blogs b ON b.id=pg.blog_id AND b.user_id=pg.user_id
       WHERE pg.user_id=$1 AND pg.blog_id IN (SELECT id FROM blogs WHERE user_id=$1)
       ORDER BY updated_at DESC NULLS LAST
       LIMIT 5000`,
      [req.user.id]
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
         WHERE user_id=$1 AND is_active=TRUE
           AND content_type IN ('both',$2)
         LIMIT 1`,
        [req.user.id, contentType]
      );
      architecture = activeArchitecture.rows[0] || null;
    }
    const pkg = buildClaudeEditorialPackage({ topic, contentType, targetBlog, blogs, brief, sources, architecture });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      package: pkg,
      catalog: { blogs: blogs.length, documents: corpus.length, blogs_needing_sync: readiness.blogs_needing_sync, sync: readiness.sync },
      editorial_warning: 'Todos os blogs conectados foram verificados. O Blogger ativo é apenas o destino da criação; revise os conteúdos relacionados de toda a sua conta antes de continuar.'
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
      const pinnedArchitecture = await query('SELECT a.id,a.version_no,a.content_type,a.structure,a.inventory FROM editorial_drafts d LEFT JOIN editorial_html_architecture_versions a ON a.id=d.html_architecture_version_id AND a.user_id=d.user_id WHERE d.id=$1 AND d.user_id=$2', [draftId, req.user.id]);
      if (!pinnedArchitecture.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
      architecture = pinnedArchitecture.rows[0]?.id ? pinnedArchitecture.rows[0] : null;
    } else {
      const activeArchitecture = await query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE user_id=$1 AND is_active=TRUE AND content_type IN (\'both\',$2) LIMIT 1', [req.user.id, result.content.content_type]);
      architecture = activeArchitecture.rows[0] || null;
    }
    const preview = buildEditorialDraft(result.content, { architecture });
    let library = null;
    if (draftId) {
      const pinned = await query(
        `SELECT a.id,a.version_no,a.css,a.design_tokens
         FROM editorial_drafts d
         LEFT JOIN editorial_asset_library_versions a
           ON a.id=d.asset_library_version_id AND a.user_id=d.user_id
         WHERE d.id=$1 AND d.user_id=$2`,
        [draftId, req.user.id]
      );
      if (!pinned.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
      library = pinned.rows[0];
    } else {
      const active = await query(
        `SELECT id,version_no,css,design_tokens FROM editorial_asset_library_versions
         WHERE user_id=$1 AND is_active=TRUE LIMIT 1`,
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
        renderedHtml: preview.renderedHtml,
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
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='editorial_drafts' AND column_name='html_architecture_version_id') AS architecture_ready`);
  if (result.rows[0]?.ready === true && result.rows[0]?.versions_ready === true && result.rows[0]?.assets_ready === true && result.rows[0]?.library_ready === true && result.rows[0]?.architecture_ready === true) return true;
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
    if (customCss.length > 50000) return res.status(400).json({ error: 'editorial_css_too_large' });
    if (customJs.length > 30000) return res.status(400).json({ error: 'editorial_js_too_large' });

    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    const selected = await client.query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE FOR SHARE',
      [blogId, req.user.id]
    );
    if (!selected.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(404).json({ error: 'blog_not_found' });
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-draft-quota'), hashtext($1))", [String(req.user.id)]);
    const entitlement = await client.query(
      `SELECT p.max_monthly_drafts
       FROM user_subscriptions s JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
       WHERE s.user_id=$1
         AND (
           s.status='active'
           OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
           OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
         )
       LIMIT 1`,
      [req.user.id]
    );
    if (!entitlement.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(403).json({ error: 'subscription_not_active' });
    }
    const monthlyDrafts = await client.query(
      `SELECT COUNT(*)::int AS total FROM editorial_drafts
       WHERE user_id=$1 AND created_at>=date_trunc('month',now())`,
      [req.user.id]
    );
    const draftLimit = Number(entitlement.rows[0].max_monthly_drafts);
    if (Number(monthlyDrafts.rows[0]?.total || 0) >= draftLimit) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(429).json({ error: 'monthly_draft_quota_exceeded', limit: draftLimit });
    }
    const requestedLibraryVersionId = req.body?.assetLibraryVersionId == null ? null : parsePositiveBigIntId(req.body.assetLibraryVersionId);
    if (req.body?.assetLibraryVersionId != null && !requestedLibraryVersionId) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(400).json({ error: 'invalid_asset_library_version_id' });
    }
    const selectedLibrary = requestedLibraryVersionId
      ? await client.query('SELECT id,version_no FROM editorial_asset_library_versions WHERE user_id=$1 AND id=$2', [req.user.id, requestedLibraryVersionId])
      : req.body?.assetLibraryVersionSelected === true
        ? { rows: [], rowCount: 0 }
        : await client.query('SELECT id,version_no FROM editorial_asset_library_versions WHERE user_id=$1 AND is_active=TRUE LIMIT 1', [req.user.id]);
    if (requestedLibraryVersionId && !selectedLibrary.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'asset_library_version_not_available' });
    }
    const libraryVersionId = selectedLibrary.rows[0]?.id || null;
    const libraryVersionNo = selectedLibrary.rows[0]?.version_no || null;
    const requestedArchitectureVersionId = req.body?.htmlArchitectureVersionId == null ? null : parsePositiveBigIntId(req.body.htmlArchitectureVersionId);
    if (req.body?.htmlArchitectureVersionId != null && !requestedArchitectureVersionId) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(400).json({ error: 'invalid_html_architecture_version_id' }); }
    const selectedArchitecture = requestedArchitectureVersionId ? await client.query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE user_id=$1 AND id=$2 AND content_type IN (\'both\',$3)', [req.user.id, requestedArchitectureVersionId, validation.content.content_type]) : { rows: [], rowCount: 0 };
    if (requestedArchitectureVersionId && !selectedArchitecture.rowCount) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(409).json({ error: 'html_architecture_version_not_available' }); }
    const architecture = selectedArchitecture.rows[0] || null;
    draft = buildEditorialDraft(validation.content, { architecture });
    const architectureVersionId = architecture?.id || null;
    const architectureVersionNo = architecture?.version_no || null;
    const saved = await client.query(
      `INSERT INTO editorial_drafts(
         user_id,blog_id,content_type,title,slug_suggestion,meta_description,excerpt,
         content_json,rendered_html,sources,internal_link_suggestions,editorial_notes,custom_css,custom_js,asset_library_version_id,html_architecture_version_id
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15,$16)
       RETURNING id,blog_id,content_type,title,status,asset_library_version_id,html_architecture_version_id,created_at,updated_at`,
      [req.user.id, blogId, draft.contentType, draft.title, draft.slugSuggestion,
       draft.metaDescription, draft.excerpt, JSON.stringify(draft.content), draft.renderedHtml,
       JSON.stringify(draft.sources), JSON.stringify(draft.internalLinkSuggestions),
       JSON.stringify(draft.editorialNotes), customCss, customJs, libraryVersionId, architectureVersionId]
    );
    const initialSnapshot = {
      content_type: draft.contentType, title: draft.title, slug_suggestion: draft.slugSuggestion,
      meta_description: draft.metaDescription, excerpt: draft.excerpt,
      content_json: draft.content, rendered_html: draft.renderedHtml,
      custom_css: customCss, custom_js: customJs,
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
    if (customCss.length > 50000) return res.status(400).json({ error: 'editorial_css_too_large' });
    if (customJs.length > 30000) return res.status(400).json({ error: 'editorial_js_too_large' });

    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    const owned = await client.query(
      "SELECT id,asset_library_version_id,html_architecture_version_id FROM editorial_drafts WHERE id=$1 AND user_id=$2 AND status='draft' FOR UPDATE",
      [id, req.user.id]
    );
    if (!owned.rowCount) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(404).json({ error: 'editorial_draft_not_found' });
    }
    let architecture = null;
    if (owned.rows[0].html_architecture_version_id) {
      const pinnedArchitecture = await client.query('SELECT id,version_no,content_type,structure,inventory FROM editorial_html_architecture_versions WHERE id=$1 AND user_id=$2 AND content_type IN (\'both\',$3)', [owned.rows[0].html_architecture_version_id, req.user.id, validation.content.content_type]);
      if (!pinnedArchitecture.rowCount) { await client.query('ROLLBACK'); transactionOpen = false; return res.status(409).json({ error: 'pinned_html_architecture_scope_mismatch' }); }
      architecture = pinnedArchitecture.rows[0];
    }
    draft = buildEditorialDraft(validation.content, { architecture });
    const updated = await client.query(
      `UPDATE editorial_drafts SET
         content_type=$1,title=$2,slug_suggestion=$3,meta_description=$4,excerpt=$5,
         content_json=$6::jsonb,rendered_html=$7,sources=$8::jsonb,
         internal_link_suggestions=$9::jsonb,editorial_notes=$10::jsonb,
         custom_css=$11,custom_js=$12,updated_at=now()
       WHERE id=$13 AND user_id=$14 AND status='draft'
       RETURNING id,blog_id,content_type,title,status,created_at,updated_at`,
      [draft.contentType,draft.title,draft.slugSuggestion,draft.metaDescription,draft.excerpt,
       JSON.stringify(draft.content),draft.renderedHtml,JSON.stringify(draft.sources),
       JSON.stringify(draft.internalLinkSuggestions),JSON.stringify(draft.editorialNotes),
       customCss,customJs,id,req.user.id]
    );
    const snapshot = {
      content_type:draft.contentType,title:draft.title,slug_suggestion:draft.slugSuggestion,
      meta_description:draft.metaDescription,excerpt:draft.excerpt,content_json:draft.content,
      rendered_html:draft.renderedHtml,custom_css:customCss,custom_js:customJs,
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
       FROM editorial_drafts d JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id AND b.is_active=TRUE
       WHERE d.user_id=$1 AND d.status='draft'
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
       WHERE v.draft_id=$1 AND v.user_id=$2 AND EXISTS (SELECT 1 FROM editorial_drafts d JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id AND b.is_active=TRUE WHERE d.id=v.draft_id)
       ORDER BY v.version_no DESC LIMIT 50`,
      [id, req.user.id]
    );
    if (!result.rowCount) {
      const owned = await query('SELECT id FROM editorial_drafts WHERE id=$1 AND user_id=$2', [id, req.user.id]);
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
              d.sources,d.internal_link_suggestions,d.editorial_notes,d.custom_css,d.custom_js,d.asset_library_version_id,d.html_architecture_version_id,d.status,d.created_at,d.updated_at
       FROM editorial_drafts d JOIN blogs b ON b.id=d.blog_id AND b.user_id=d.user_id AND b.is_active=TRUE
       WHERE d.id=$1 AND d.user_id=$2`,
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
      `SELECT d.id,d.content_type,d.title,d.slug_suggestion,d.rendered_html,
              d.custom_css,d.custom_js,d.asset_library_version_id
       FROM editorial_drafts d
       WHERE d.id=$1 AND d.user_id=$2`,
      [id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'editorial_draft_not_found' });
    const draft = result.rows[0];
    let assets = null;
    if (draft.asset_library_version_id) {
      const pinned = await query(
        `SELECT id,version_no,css,js,design_tokens
         FROM editorial_asset_library_versions
         WHERE id=$1 AND user_id=$2`,
        [draft.asset_library_version_id, req.user.id]
      );
      if (!pinned.rowCount) return res.status(409).json({ error: 'pinned_asset_library_version_unavailable' });
      assets = pinned.rows[0];
    }
    const bundle = buildEditorialExportBundle({ draft, assets });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, bundle });
  } catch (error) {
    if (String(error.message || '').startsWith('invalid_pinned_global_assets:') ||
        String(error.message || '').startsWith('invalid_legacy_draft_assets:')) {
      return res.status(409).json({ error: 'editorial_export_assets_invalid', message: error.message });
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
      'SELECT id,name FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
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




// Read-only aggregation endpoint for the Central de Correções.
router.get('/integrations/corrections/blogs', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      'SELECT id,name,url FROM blogs WHERE user_id=$1 AND is_active=TRUE ORDER BY name',
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ blogs: result.rows });
  } catch (error) { next(error); }
});

router.get('/integrations/corrections/overview', currentUser, async (req, res, next) => {
  try {
    const blogId = String(req.query.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
    const owned = await query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    const safeRows = async (sql, params) => {
      try { return (await query(sql, params)).rows; }
      catch (error) {
        if (error.code === '42P01') return [];
        throw error;
      }
    };
    const params = [req.user.id, blogId];
    const [onPageRuns, recoveryRuns, inspections, pageSpeedReports] = await Promise.all([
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
      )
    ]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blog: owned.rows[0],
      sources: {
        onPage: onPageRuns[0] || null,
        recovery: recoveryRuns[0] || null,
        inspections,
        pageSpeedReports
      },
      generatedAt: new Date().toISOString(),
      readOnly: true
    });
  } catch (error) { next(error); }
});

// Convert selected correction findings into a review batch for exact, owned articles.
// Pages and URLs absent from the synchronized posts catalog are returned as unsupported.
// This route stores originals only; it never generates corrected HTML or writes to Blogger.
router.post('/integrations/corrections/prepare-batch', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  try {
    const blogId = String(req.body?.blogId || '');
    const urls = Array.isArray(req.body?.urls) ? [...new Set(req.body.urls
      .filter(value => typeof value === 'string')
      .map(value => value.trim())
      .filter(Boolean))] : [];
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
    if (!urls.length || urls.length > 100 || urls.some(url => url.length > 2048)) {
      return res.status(400).json({ error: 'invalid_urls', message: 'Selecione de 1 a 100 URLs válidas.' });
    }
    const owned = await query(
      'SELECT id,name FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const matched = await query(
      `SELECT id,url,content_html FROM posts
       WHERE user_id=$1 AND blog_id=$2 AND url=ANY($3::text[])
       ORDER BY id`,
      [req.user.id, blogId, urls]
    );
    const matchedUrls = new Set(matched.rows.map(row => row.url));
    const unsupportedUrls = urls.filter(url => !matchedUrls.has(url));
    if (!matched.rowCount) {
      return res.status(422).json({
        error: 'no_supported_articles',
        message: 'Nenhuma URL selecionada corresponde exatamente a um artigo sincronizado. Páginas e URLs não catalogadas permanecem fora deste fluxo.',
        unsupportedUrls
      });
    }
    client = await pool.connect();
    await client.query('BEGIN');
    const created = await client.query(
      `INSERT INTO correction_batches
       (user_id,blog_id,name,status,total_items,pending_items,approved_items,published_items,rejected_items)
       VALUES ($1,$2,$3,'pending',0,0,0,0,0) RETURNING id,name,created_at`,
      [req.user.id, blogId, `Revisão da Central de Correções — ${new Date().toLocaleDateString('pt-BR')}`]
    );
    const batch = created.rows[0];
    let added = 0;
    for (const post of matched.rows) {
      const inserted = await client.query(
        `INSERT INTO correction_batch_items (batch_id,post_id,status,original_html)
         VALUES ($1,$2,'pending',$3)
         ON CONFLICT (batch_id,post_id) DO NOTHING
         RETURNING id`,
        [batch.id, post.id, post.content_html || '']
      );
      if (inserted.rowCount) added++;
    }
    await client.query(
      `UPDATE correction_batches SET total_items=$2,pending_items=$2,updated_at=NOW() WHERE id=$1`,
      [batch.id, added]
    );
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      ok: true,
      batch,
      added,
      unsupportedUrls,
      message: 'Lote de revisão criado com HTML original preservado. Nenhuma correção foi gerada ou publicada.'
    });
  } catch (error) {
    try { await client?.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client?.release();
  }
});

// Read-only on-page SEO audit for every synchronized article and page in one blog.
router.post('/audit/on-page', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const blogId = String(req.body?.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) {
      return res.status(400).json({ error: 'valid_blog_id_required' });
    }
    const owned = await query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });

    const [articles, pages] = await Promise.all([
      query(
        `SELECT id, title, url, content_html, content_text, 'article' AS content_type
         FROM posts WHERE user_id=$1 AND blog_id=$2
         ORDER BY id`,
        [req.user.id, blogId]
      ),
      query(
        `SELECT id, title, url, content_html, content_text, 'page' AS content_type
         FROM pages WHERE user_id=$1 AND blog_id=$2
         ORDER BY id`,
        [req.user.id, blogId]
      )
    ]);
    const report = analyzeOnPageSeo([...articles.rows, ...pages.rows], owned.rows[0].url);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blog: { id: owned.rows[0].id, name: owned.rows[0].name, url: owned.rows[0].url },
      generatedAt: new Date().toISOString(),
      readOnly: true,
      ...report
    });
  } catch (error) {
    next(error);
  }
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
      `UPDATE pages p SET labels=$1
       FROM blogs b
       WHERE p.blog_id=b.id AND b.user_id=p.user_id AND b.is_active=TRUE
         AND p.id=$2 AND p.user_id=$3
       RETURNING p.id, p.labels`,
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

// Read-only inventory of Blogger-native settings exposed by Blogger API v3.
router.get('/integrations/blogger/settings', currentUser, async (req, res, next) => {
  try {
    const blogId = parsePositiveBigIntId(req.query.blogId);
    if (!blogId) return res.status(400).json({ error: 'invalid_blog_id' });

    const owned = await query(
      'SELECT id,blogger_blog_id,name,url FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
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
    const entitlement = await query(
      `SELECT p.plan_key,p.display_name,p.max_blogs,s.status,s.current_period_end
       FROM user_subscriptions s
       JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
       WHERE s.user_id=$1
         AND (
           s.status='active'
           OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
           OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
         )
       LIMIT 1`,
      [req.user.id]
    );
    if (!entitlement.rowCount) return res.status(403).json({ error: 'subscription_not_active' });
    const plan = entitlement.rows[0];
    const auth = await authForUser(req.user.id);
    const discovered = await listBlogs(auth);
    const existing = await query('SELECT blogger_blog_id FROM blogs WHERE user_id=$1', [req.user.id]);
    const existingIds = new Set(existing.rows.map(row => String(row.blogger_blog_id)));
    let remaining = Math.max(0, Number(plan.max_blogs) - existingIds.size);
    let skippedNewBlogs = 0;
    const saved = [];

    for (const blog of discovered) {
      const blogKey = String(blog.blogger_blog_id);
      const alreadyConnected = existingIds.has(blogKey);
      if (!alreadyConnected && remaining <= 0) {
        skippedNewBlogs++;
        continue;
      }
      const result = await query(
        `INSERT INTO blogs(user_id,blogger_blog_id,name,url)
         VALUES($1,$2,$3,$4)
         ON CONFLICT(user_id,blogger_blog_id)
         DO UPDATE SET name=EXCLUDED.name,url=EXCLUDED.url
         RETURNING id,blogger_blog_id,name,url`,
        [req.user.id, blog.blogger_blog_id, blog.name, blog.url]
      );
      saved.push(result.rows[0]);
      if (!alreadyConnected) {
        existingIds.add(blogKey);
        remaining--;
      }
    }

    const active = await query(
      'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      blogs: saved.map(blog => ({ ...blog, is_active: String(active.rows[0]?.id || '') === String(blog.id) })),
      activeBlogId: active.rows[0]?.id ? String(active.rows[0].id) : null,
      requiresBlogSelection: !active.rowCount,
      plan: { key: plan.plan_key, name: plan.display_name, maxBlogs: Number(plan.max_blogs), status: plan.status },
      skippedNewBlogs,
      limitReached: skippedNewBlogs > 0
    });
  } catch (error) { next(error); }
});

router.put('/blogs/active', currentUser, requireCsrf, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const blogId = String(req.body?.blogId || '');
    if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
    await client.query('BEGIN');
    // Serialize concurrent Blogger switches for the same customer.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('active-blog-selection'), hashtext($1))",
      [String(req.user.id)]
    );
    const owned = await client.query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [blogId, req.user.id]
    );
    if (!owned.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'blog_not_found' });
    }
    await client.query('UPDATE blogs SET is_active=FALSE WHERE user_id=$1 AND is_active=TRUE', [req.user.id]);
    await client.query('UPDATE blogs SET is_active=TRUE WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
    await client.query('COMMIT');
    await audit(req.user.id, 'active_blogger_changed', { blogId });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ activeBlog: { ...owned.rows[0], id: String(owned.rows[0].id) } });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

router.get('/blogs/active', currentUser, async (req, res, next) => {
  try {
    const active = await query(
      'SELECT id,name,url,blogger_blog_id,synced_at,last_successful_sync_at,sync_status FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ activeBlog: active.rows[0] || null, requiresSelection: !active.rowCount });
  } catch (error) { next(error); }
});

router.post('/blogs/active/sync', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const active = await query(
      'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
      [req.user.id]
    );
    if (!active.rowCount) return res.status(409).json({ error: 'active_blog_not_selected' });
    const sync = await refreshBloggerCatalog(req.user.id, String(active.rows[0].id));
    if (sync.error) return res.status(409).json({ error: sync.error, sync });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ sync, activeBlogId: String(active.rows[0].id) });
  } catch (error) { next(error); }
});

router.get('/billing/entitlement', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT s.plan_key,p.display_name,p.max_blogs,p.max_mcp_credentials,p.max_monthly_mcp_requests,
              p.max_monthly_pagespeed_runs,p.max_monthly_drafts,
              s.status,s.current_period_start,s.current_period_end,s.cancel_at_period_end
       FROM user_subscriptions s
       JOIN plans p ON p.plan_key=s.plan_key
       WHERE s.user_id=$1 AND p.active=TRUE LIMIT 1`,
      [req.user.id]
    );
    if (!result.rowCount) return res.status(403).json({ error: 'subscription_not_active' });
    const usage = await query(
      `SELECT metric,quantity,period_start FROM usage_records
       WHERE user_id=$1 AND period_start=date_trunc('month',now())::date`,
      [req.user.id]
    );
    const drafts = await query(
      `SELECT COUNT(*)::int AS total FROM editorial_drafts
       WHERE user_id=$1 AND created_at>=date_trunc('month',now())`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      subscription: result.rows[0],
      monthlyUsage: usage.rows,
      monthlyDrafts: Number(drafts.rows[0]?.total || 0),
      paymentProviderConnected: false
    });
  } catch (error) { next(error); }
});

// Per-customer editorial MCP credentials. Plaintext is returned once and never stored.
router.get('/editorial/mcp/credentials', currentUser, async (req, res, next) => {
  try {
    const ready = await query("SELECT to_regclass('public.editorial_mcp_credentials') IS NOT NULL AS ready");
    if (!ready.rows[0]?.ready) return res.status(503).json({ error: 'editorial_mcp_credentials_migration_pending' });
    const result = await query(
      `SELECT id,name,scopes,created_at,last_used_at,expires_at,revoked_at
       FROM editorial_mcp_credentials WHERE user_id=$1
       ORDER BY created_at DESC LIMIT 50`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ credentials: result.rows });
  } catch (error) { next(error); }
});

router.post('/editorial/mcp/credentials', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  try {
    const ready = await query("SELECT to_regclass('public.editorial_mcp_credentials') IS NOT NULL AS ready");
    if (!ready.rows[0]?.ready) return res.status(503).json({ error: 'editorial_mcp_credentials_migration_pending' });
    const name = String(req.body?.name || 'ChatGPT Editorial').trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'credential_name_required' });
    const expiryDays = Number(req.body?.expiresInDays ?? 90);
    if (![30, 90, 180, 365].includes(expiryDays)) return res.status(400).json({ error: 'invalid_credential_expiry' });
    const token = crypto.randomBytes(32).toString('base64url');
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-mcp-credentials'), hashtext($1))", [String(req.user.id)]);
    const entitlement = await client.query(
      `SELECT p.max_mcp_credentials
       FROM user_subscriptions s JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
       WHERE s.user_id=$1 AND (
         s.status='active'
         OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
         OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
       )
       LIMIT 1`,
      [req.user.id]
    );
    if (!entitlement.rowCount) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'subscription_not_active' });
    }
    const limit = Number(entitlement.rows[0].max_mcp_credentials);
    const active = await client.query(
      `SELECT COUNT(*)::int AS total FROM editorial_mcp_credentials
       WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now()`,
      [req.user.id]
    );
    if (Number(active.rows[0]?.total || 0) >= limit) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'editorial_mcp_credential_limit_reached', limit });
    }
    const saved = await client.query(
      `INSERT INTO editorial_mcp_credentials(user_id,name,token_hash,scopes,expires_at)
       VALUES($1,$2,$3,ARRAY['editorial:read']::text[],now()+($4::int * interval '1 day'))
       RETURNING id,name,scopes,created_at,expires_at`,
      [req.user.id, name, sha256(token), expiryDays]
    );
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      credential: saved.rows[0],
      token,
      warning: 'Copie o token agora. Ele não poderá ser exibido novamente; revogue-o se for perdido ou exposto.'
    });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client?.release(); }
});

router.delete('/editorial/mcp/credentials/:id', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_credential_id' });
    const result = await query(
      `UPDATE editorial_mcp_credentials SET revoked_at=COALESCE(revoked_at,now())
       WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL
       RETURNING id,revoked_at`,
      [id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'editorial_mcp_credential_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, credential: result.rows[0] });
  } catch (error) { next(error); }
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
      'SELECT id,name FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [req.params.blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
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
  } catch (e) { next(e); }
});

router.post('/blogs/:blogId/feed-monitor', currentUser, requireCsrf, async (req, res, next) => {
  try {
    if (!/^[1-9]\d*$/.test(String(req.params.blogId || ''))) {
      return res.status(400).json({ error: 'invalid_blog_id' });
    }
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled_boolean_required' });
    if (enabled && !await userHasActiveSubscription(req.user.id)) {
      return res.status(403).json({ error: 'subscription_not_active' });
    }
    const owned = await query(
      'SELECT id FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [req.params.blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(409).json({ error: 'blog_not_active', message: 'Selecione este Blogger como ativo antes de alterar o monitoramento.' });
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
  } catch (e) { next(e); }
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
        `SELECT blogger_blog_id, name, url
         FROM blogs
         WHERE id=$1 AND user_id=$2 AND is_active=TRUE`,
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


router.post(
  '/blogs/:blogId/sync',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const owned = await query(
        `SELECT id,blogger_blog_id
         FROM blogs
         WHERE id=$1 AND user_id=$2 AND is_active=TRUE`,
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

      const posts = await listPosts(
        auth,
        owned.rows[0].blogger_blog_id
      );

      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        for (const p of posts) {
          await client.query(
            `INSERT INTO posts(
              user_id,
              blog_id,
              blogger_post_id,
              title,
              url,
              content_html,
              content_text,
              labels,
              updated_at
            )
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
            ON CONFLICT(
              user_id,
              blog_id,
              blogger_post_id
            )
            DO UPDATE SET
              title=EXCLUDED.title,
              url=EXCLUDED.url,
              content_html=EXCLUDED.content_html,
              content_text=EXCLUDED.content_text,
              labels=EXCLUDED.labels,
              updated_at=EXCLUDED.updated_at`,
            [
              req.user.id,
              owned.rows[0].id,
              p.blogger_post_id,
              p.title,
              p.url,
              p.content_html,
              stripHtml(p.content_html),
              p.labels,
              p.updated_at
            ]
          );
        }

        await client.query(
          `UPDATE blogs
           SET synced_at=now()
           WHERE id=$1 AND user_id=$2`,
          [
            owned.rows[0].id,
            req.user.id
          ]
        );

        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }

      const feedChecks = await runEnabledFeedChecks(req.user.id, owned.rows[0].id);

      await audit(req.user.id, 'blog_synced', {
        blogId: owned.rows[0].id,
        posts: posts.length
      });

      res.json({
        synced: posts.length
      });
    } catch (e) {
      next(e);
    }
  }
);


// Read-only, tenant-scoped cross-blog analysis. No Blogger content is modified.
router.post(
  '/analysis/cross-blog',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const blogsResult = await query(
        `SELECT id, name, url, sync_status, synced_at
         FROM blogs WHERE user_id=$1 AND is_active=TRUE ORDER BY id`,
        [req.user.id]
      );
      if (!blogsResult.rowCount) {
        return res.status(409).json({ error: 'catalog_empty', message: 'Nenhum blog foi sincronizado ainda.' });
      }
      const incomplete = blogsResult.rows.filter(blog => blog.sync_status !== 'success' || !blog.synced_at);
      if (incomplete.length) {
        return res.status(409).json({
          error: 'catalog_sync_incomplete',
          message: 'A análise desta tela considera somente o Blogger ativo.',
          blogs: incomplete.map(blog => ({ id: blog.id, name: blog.name, sync_status: blog.sync_status }))
        });
      }
      const postsResult = await query(
        `SELECT p.id, p.blog_id, b.name AS blog_name, b.url AS blog_url,
                p.title, p.url, p.content_html, p.content_text
         FROM posts p
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
         WHERE p.user_id=$1 AND b.is_active=TRUE AND p.availability_status='available'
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


router.post(
  '/blogs/:blogId/analyze',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    try {
      const r = await query(
        `SELECT
          p.id,
          p.title,
          p.url,
          p.content_html,
          p.content_text
         FROM posts p
         JOIN blogs b ON b.id=p.blog_id AND b.is_active=TRUE
         WHERE p.blog_id=$1
           AND p.user_id=$2
           AND b.user_id=$2`,
        [
          req.params.blogId,
          req.user.id
        ]
      );

      if (!r.rowCount) {
        const exists = await query(
          `SELECT 1
           FROM blogs
           WHERE id=$1 AND user_id=$2 AND is_active=TRUE`,
          [
            req.params.blogId,
            req.user.id
          ]
        );

        if (!exists.rowCount) {
          return res.status(404).json({
            error: 'blog_not_found'
          });
        }
      }

      const findings = analyzePosts(r.rows);

      const problemsByPost = new Map(
        r.rows.map(p => [String(p.id), []])
      );

      for (const f of findings) {
        for (const p of f.posts || []) {
          const target =
            problemsByPost.get(String(p.id));

          if (target) {
            target.push({
              type: f.classification === 'sinal_fraco'
                ? 'sinal_fraco'
                : 'possivel_conflito',
              risk: f.risk,
              score: f.score,
              relatedArticle:
                (f.posts || []).filter(
                  x => String(x.id) !== String(p.id)
                )[0] || null,
              sharedTerms: f.shared_terms || [],
              recommendation: f.recommendation
            });
          }
        }
      }

      const articles = r.rows.map(p => ({
        id: p.id,
        title: p.title,
        url: p.url,
        content_html: p.content_html || '',
        problems:
          problemsByPost.get(String(p.id)) || []
      }));

      await query(
        `INSERT INTO analysis_runs(
          user_id,
          blog_id,
          result
        )
        VALUES($1,$2,$3)`,
        [
          req.user.id,
          req.params.blogId,
          JSON.stringify({
            findings,
            articles
          })
        ]
      );

      await audit(req.user.id, 'analysis_run', {
        blogId: req.params.blogId,
        findings: findings.length
      });

      res.json({
        posts: r.rowCount,
        findings,
        articles,
        note:
          'Similaridade textual é um indício, não prova de canibalização. Valide intenção de busca e dados do Search Console.'
      });
    } catch (e) {
      next(e);
    }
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
         WHERE id=$1 AND user_id=$2 AND is_active=TRUE`,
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
        `SELECT p.id,p.content_html
         FROM posts p
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id AND b.is_active=TRUE
         WHERE p.id=$1 AND p.user_id=$2`,
        [
          req.params.postId,
          req.user.id
        ]
      );

      if (!r.rowCount) {
        return res.status(404).json({
          error: 'post_not_found'
        });
      }

      const previousHtml =
        r.rows[0].content_html || '';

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
          `SELECT pb.id,pb.previous_html,pb.proposed_html
           FROM post_backups pb
           JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
           JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id AND b.is_active=TRUE
           WHERE pb.user_id=$1
           ORDER BY pb.id ASC
           LIMIT 500
           FOR UPDATE OF pb`,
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
         JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id AND b.is_active=TRUE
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
 * APROVAÇÃO MANUAL DE PROPOSTA
 * ============================================================
 *
 * IMPORTANTE:
 * Esta é a única parte que efetivamente envia uma alteração
 * ao Blogger.
 *
 * Continua exigindo:
 * - usuário autenticado;
 * - CSRF;
 * - proposta pendente;
 * - confirmação explícita através da ação de aprovação.
 * ============================================================
 */

router.post(
  '/proposals/:id/approve',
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
        `SELECT pb.*, p.blogger_post_id,
                p.updated_at AS local_updated_at,
                b.blogger_blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         JOIN blogs b ON b.id=p.blog_id AND b.is_active=TRUE
         WHERE pb.id=$1 AND pb.user_id=$2
           AND p.user_id=$2 AND b.user_id=$2
         FOR UPDATE OF pb, p`,
        [proposalId, req.user.id]
      );

      if (!selected.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'proposal_not_found' });
      }

      row = selected.rows[0];
      if (row.status !== 'pending') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'proposal_not_pending', status: row.status });
      }
      const backupIntegrity = verifyProposalBackupIntegrity(row);
      if (!backupIntegrity.valid) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: backupIntegrity.reason === 'integrity_mismatch' ? 'proposal_backup_integrity_mismatch' : 'proposal_backup_integrity_unverified',
          message: 'O backup original ou corrigido não possui integridade SHA-256 confirmada. Nenhuma alteração foi enviada ao Blogger.'
        });
      }

      claimed = await transitionProposalStatus(client, {
        id: row.id,
        userId: req.user.id,
        expectedStatus: 'pending',
        nextStatus: 'applying'
      });
      if (!claimed) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'proposal_not_pending' });
      }
      await client.query('COMMIT');

      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);

      const remoteComparison = compareProposalRemoteHtml(live?.content, row.previous_html);
      const timestampChanged = row.local_updated_at && live?.updated &&
        new Date(live.updated).getTime() !== new Date(row.local_updated_at).getTime();
      if (!remoteComparison.matches || timestampChanged) {
        await transitionProposalStatus(pool, {
          id: row.id,
          userId: req.user.id,
          expectedStatus: 'applying',
          nextStatus: 'pending'
        });
        claimed = false;
        await audit(req.user.id, 'proposal_apply_blocked_remote_mismatch', {
          proposalId: String(row.id), postId: String(row.post_id),
          reason: remoteComparison.reason || 'remote_updated_timestamp_changed',
          remoteHash: remoteComparison.remoteHash,
          expectedHash: remoteComparison.expectedHash
        });
        return res.status(remoteComparison.reason === 'content_unavailable' ? 502 : 409).json({
          error: remoteComparison.reason === 'content_unavailable' ? 'blogger_content_unavailable' : 'blogger_content_changed',
          message: 'O conteúdo atual no Blogger não corresponde exatamente à versão original salva nesta proposta. Nenhuma alteração foi enviada. Sincronize novamente e gere uma nova proposta.'
        });
      }

      remoteWriteStarted = true;
      const appliedResult = await updatePost(auth, row.blogger_blog_id, row.blogger_post_id, row.proposed_html);
      const appliedUpdatedAt = appliedResult?.data?.updated || appliedResult?.updated || null;

      await client.query('BEGIN');
      await client.query(
        `UPDATE posts SET content_html=$1, content_text=$2,
                          updated_at=COALESCE($3, updated_at)
         WHERE id=$4 AND user_id=$5`,
        [row.proposed_html, stripHtml(row.proposed_html), appliedUpdatedAt, row.post_id, req.user.id]
      );
      const completed = await transitionProposalStatus(client, {
        id: row.id,
        userId: req.user.id,
        expectedStatus: 'applying',
        nextStatus: 'applied'
      });
      if (!completed) throw new Error('proposal_state_transition_lost_after_remote_apply');
      await client.query(
        `UPDATE post_backups SET applied_at=now()
         WHERE id=$1 AND user_id=$2`,
        [row.id, req.user.id]
      );
      // Synchronize any linked correction batch only after the Blogger update and proposal state are confirmed.
      await client.query(
        `WITH affected AS (
           UPDATE correction_batch_items
           SET status='published', updated_at=now()
           WHERE proposal_id=$1
           RETURNING batch_id
         )
         UPDATE correction_batches cb
         SET total_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=cb.id),
             pending_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=cb.id AND status='pending'),
             approved_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=cb.id AND status='approved'),
             published_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=cb.id AND status='published'),
             rejected_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=cb.id AND status='rejected'),
             updated_at=now()
         WHERE cb.id IN (SELECT batch_id FROM affected)`,
        [row.id]
      );
      await client.query(
        `INSERT INTO audit_events(user_id,event_type,details)
         VALUES($1,'proposal_applied',$2)`,
        [req.user.id, JSON.stringify({ proposalId: row.id, postId: row.post_id })]
      );
      await client.query('COMMIT');
      claimed = false;
      return res.json({ ok: true, backupId: row.id });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch {}
      if (claimed && !remoteWriteStarted && row?.id) {
        try {
          await transitionProposalStatus(pool, {
            id: row.id,
            userId: req.user.id,
            expectedStatus: 'applying',
            nextStatus: 'pending'
          });
        } catch (releaseError) {
          console.error('[proposal-claim-release]', releaseError.message);
        }
      }
      next(error);
    } finally {
      client?.release();
    }
  }
);


/*
 * ============================================================
 * RESTAURAÇÃO DE BACKUP
 * ============================================================
 */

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
         JOIN blogs b ON b.id=p.blog_id AND b.is_active=TRUE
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
    const [active, versions] = await Promise.all([
      query(`SELECT id,version_no,content_type,structure,inventory,structure_sha256,created_at
             FROM editorial_html_architecture_versions WHERE user_id=$1 AND is_active=TRUE LIMIT 1`, [req.user.id]),
      query(`SELECT id,version_no,content_type,is_active,created_at
             FROM editorial_html_architecture_versions WHERE user_id=$1
             ORDER BY version_no DESC LIMIT 20`, [req.user.id])
    ]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ active: active.rows[0] || null, versions: versions.rows, source_html_stored: false, sharedAcrossConnectedBlogs: true });
  } catch (error) { next(error); }
});

router.post('/editorial/html-architecture/analyze', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = extractEditorialArchitecture({ html: req.body?.html, contentType: req.body?.contentType });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ architecture: result, message: 'Estrutura extraída em memória. O HTML original e os textos editoriais não foram armazenados.' });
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
    // Re-extract on the server; never trust a structure sent by the browser.
    const architecture = extractEditorialArchitecture({ html: req.body?.html, contentType: req.body?.contentType });
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-html-architecture'), hashtext($1))", [String(req.user.id)]);
    await client.query('UPDATE editorial_html_architecture_versions SET is_active=FALSE WHERE user_id=$1 AND is_active=TRUE', [req.user.id]);
    const saved = await client.query(
      `INSERT INTO editorial_html_architecture_versions
         (user_id,version_no,content_type,structure,inventory,structure_sha256,is_active)
       SELECT $1,COALESCE(MAX(version_no),0)+1,$2,$3::jsonb,$4::jsonb,$5,TRUE
       FROM editorial_html_architecture_versions WHERE user_id=$1
       RETURNING id,version_no,content_type,structure,inventory,structure_sha256,is_active,created_at`,
      [req.user.id, architecture.content_type, JSON.stringify(architecture.structure), JSON.stringify(architecture.inventory), architecture.structure_sha256]
    );
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ ok: true, active: saved.rows[0], source_html_stored: false, source_text_stored: false, message: 'Arquitetura salva em nova versão. O HTML original e os textos do modelo não foram armazenados.' });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    const known = ['html_template_required','html_template_too_large','html_template_too_many_elements','html_template_too_deep'];
    if (known.includes(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  } finally { client?.release(); }
});

// Shared account-wide CSS/JavaScript library. Source remains inert; no execution or Blogger write occurs here.
router.get('/editorial/asset-library', currentUser, async (req, res, next) => {
  try {
    const schema = await query("SELECT to_regclass('public.editorial_asset_library_versions') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) return res.status(503).json({ error: 'editorial_asset_library_migration_pending' });
    const active = await query(
      `SELECT id,version_no,css,js,design_tokens,created_at
       FROM editorial_asset_library_versions
       WHERE user_id=$1 AND is_active=TRUE LIMIT 1`,
      [req.user.id]
    );
    const history = await query(
      `SELECT id,version_no,is_active,created_at
       FROM editorial_asset_library_versions WHERE user_id=$1
       ORDER BY version_no DESC LIMIT 20`,
      [req.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ active: active.rows[0] || null, versions: history.rows, sharedAcrossConnectedBlogs: true, executionEnabled: false });
  } catch (error) { next(error); }
});

router.post('/editorial/asset-library', currentUser, requireCsrf, async (req, res, next) => {
  let client;
  try {
    const schema = await query("SELECT to_regclass('public.editorial_asset_library_versions') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) return res.status(503).json({ error: 'editorial_asset_library_migration_pending' });
    const validation = validateGlobalEditorialAssets(req.body || {});
    if (!validation.valid) return res.status(422).json({ error: 'invalid_global_editorial_assets', details: validation.errors });
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-asset-library'), hashtext($1))", [String(req.user.id)]);
    await client.query('UPDATE editorial_asset_library_versions SET is_active=FALSE WHERE user_id=$1 AND is_active=TRUE', [req.user.id]);
    const saved = await client.query(
      `INSERT INTO editorial_asset_library_versions(user_id,version_no,css,js,design_tokens,is_active)
       SELECT $1,COALESCE(MAX(version_no),0)+1,$2,$3,$4::jsonb,TRUE
       FROM editorial_asset_library_versions WHERE user_id=$1
       RETURNING id,version_no,css,js,design_tokens,is_active,created_at`,
      [req.user.id, validation.assets.css, validation.assets.js, JSON.stringify(validation.assets.design_tokens)]
    );
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ ok: true, active: saved.rows[0], sharedAcrossConnectedBlogs: true, executionEnabled: false, message: 'Nova versão global salva. A versão anterior foi preservada no histórico; os códigos permanecem inertes.' });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client?.release(); }
});
