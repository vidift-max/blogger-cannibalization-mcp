import express from 'express';
import cookieParser from 'cookie-parser';
import { pool } from './db.js';
import { getTokenEncryptionKey, sha256, safeEqual, stripHtml } from './security.js';
import { inspectEncryptedSecret } from './oauth-diagnostics.js';
import { router, currentUser, requireCsrf, authForUser } from './routes.js';
import { handleEditorialMcp, handleReadOnlyEditorialFeed, getEditorialMcpConfig } from './editorial-mcp.js';
import { refreshBloggerCatalog } from './routes.js';
import { getPost, updatePost, getPage, updatePage, listBlogs } from './blogger.js';
import { processDueAutoApplyJobs } from './auto-apply-processor.js';

import { migrationControlRouter } from './migration-control.js';
import { dataExportRouter, closeLegacyExportPool } from './data-export.js';
import { editorialMediaRouter } from './editorial-media-routes.js';
import { createEditorialMcpOAuthRouter } from './editorial-mcp-oauth-routes.js';
import { createEditorialMcpBearerAuth } from './editorial-mcp-oauth-resource-auth.js';
import { createEditorialMcpTokenStore } from './editorial-mcp-oauth-tokens.js';
import { handleOAuthEditorialMcp } from './editorial-mcp-oauth-server.js';
import { buildEditorialMcpMetadata } from './editorial-mcp-oauth-metadata.js';
import { query as dbQuery } from './db.js';
import { createBloggerPublicSnapshotRouter } from './blogger-public-snapshot-routes.js';
import { createBloggerBackupCoverageRouter } from './blogger-backup-coverage-routes.js';
import { createPostgresRateLimiter } from './request-rate-limiter.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '3mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});
const buckets = new Map();
app.use('/mcp', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const key = `mcp:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) buckets.clear();
  if (count > 60) return res.status(429).json({ error: 'mcp_rate_limit_exceeded' });
  next();
});
app.use('/mcp', createPostgresRateLimiter({
  pool, scope: 'mcp:ip', limit: 60, identity: req => req.ip,
  errorCode: 'mcp_rate_limit_exceeded',
  skip: req => req.path === '/health' || req.originalUrl?.split('?')[0] === '/mcp/health'
}));
app.use('/api', (req, res, next) => {
  const key = `${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) buckets.clear();
  if (count > 120) return res.status(429).json({ error: 'rate_limit_exceeded' });
  next();
});
app.use('/oauth', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const key = `oauth:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) buckets.clear();
  if (count > 30) return res.status(429).json({ error: 'oauth_rate_limit_exceeded' });
  next();
});
app.use('/oauth', createPostgresRateLimiter({
  pool, scope: 'oauth:ip', limit: 30, identity: req => req.ip,
  errorCode: 'oauth_rate_limit_exceeded'
}));
app.use(createEditorialMcpOAuthRouter({ authenticateUser: currentUser, requireCsrf, rateLimitPool: pool }));
app.use(express.static('public'));
// Render liveness check: this endpoint must not depend on external services.
// Database availability is reported separately by /readyz.
app.get('/healthz', (_req, res) => res.status(200).json({ ok: true }));
app.get('/readyz', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, database: true }); }
  catch { res.status(503).json({ ok: false, database: false }); }
});
const editorialMcpResourceUrl = String(process.env.EDITORIAL_MCP_RESOURCE_URL || '').trim();
if (editorialMcpResourceUrl) {
  try {
    const metadata = buildEditorialMcpMetadata(editorialMcpResourceUrl);
    app.get('/.well-known/oauth-authorization-server', (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(metadata.authorizationServer);
    });
    app.get(metadata.protectedResourcePath, (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(metadata.protectedResource);
    });
  } catch (error) {
    console.error('[editorial-mcp-metadata]', error?.message || 'metadata_invalid');
  }
}
app.get('/mcp/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.json({
    online: true,
    protocol: 'streamable-http',
    ...getEditorialMcpConfig()
  });
});
app.all('/feed/editorial', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const key = `editorial-feed:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) buckets.clear();
  if (count > 10) return res.status(429).json({ error: 'feed_rate_limit_exceeded' });
  next();
}, handleReadOnlyEditorialFeed);
const editorialMcpTokenStore = createEditorialMcpTokenStore({ query: dbQuery });
const editorialMcpBearerAuth = editorialMcpResourceUrl
  ? createEditorialMcpBearerAuth({
      resourceUrl: editorialMcpResourceUrl,
      validateAccessToken: args => editorialMcpTokenStore.validateAccessToken(args)
    })
  : (_req, res) => {
      res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(503).json({ error: 'editorial_mcp_resource_not_configured' });
    };
const editorialMcpUserRateLimit = createPostgresRateLimiter({
  pool, scope: 'mcp:user', limit: 120,
  identity: req => req.editorialMcpAuth?.userId,
  errorCode: 'mcp_user_rate_limit_exceeded'
});
const editorialMcpClientRateLimit = createPostgresRateLimiter({
  pool, scope: 'mcp:client', limit: 300,
  identity: req => req.editorialMcpAuth?.clientId,
  errorCode: 'mcp_client_rate_limit_exceeded'
});
const editorialMcpGrantRateLimit = createPostgresRateLimiter({
  pool, scope: 'mcp:grant', limit: 60,
  identity: req => {
    const auth = req.editorialMcpAuth;
    return auth ? [auth.userId, auth.clientId, auth.blogId].join(':') : null;
  },
  errorCode: 'mcp_grant_rate_limit_exceeded'
});
app.post('/mcp', editorialMcpBearerAuth, editorialMcpUserRateLimit,
  editorialMcpClientRateLimit, editorialMcpGrantRateLimit, handleOAuthEditorialMcp);
app.use('/internal/migrations', migrationControlRouter);
app.use('/internal/data-export', dataExportRouter);
app.use('/internal/editorial-sync', (req, res, next) => {
  const key = `editorial-sync:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) buckets.clear();
  if (count > 5) return res.status(429).json({ error: 'editorial_sync_rate_limit_exceeded' });
  next();
});
app.post('/internal/editorial-sync', async (req, res) => {
  const expectedToken = String(process.env.EDITORIAL_SYNC_TOKEN || '');
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer ([A-Za-z0-9._~-]{32,})$/);
  if (!expectedToken || !match || !safeEqual(sha256(match[1]), sha256(expectedToken))) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    // The scheduler operates only on accounts with feed monitoring enabled
    // and a persisted, owned single-Blogger selection.
    // Process a bounded number of tenants per invocation. A per-user audit
    // timestamp provides a fair rotating queue: failures are also recorded so
    // one unhealthy account cannot starve every account behind it.
    const eligible = await dbQuery(
      `SELECT b.user_id, b.id AS blog_id,
              b.blogger_blog_id AS selected_blogger_blog_id,
              attempts.last_attempt_at
       FROM editorial_selected_blogs s
       JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
       JOIN oauth_tokens ot ON ot.user_id=b.user_id AND ot.encrypted_refresh_token IS NOT NULL
       JOIN LATERAL (
         SELECT event_type
         FROM audit_events
         WHERE user_id=b.user_id
           AND details->>'blogId'=b.id::text
           AND event_type IN ('feed_monitoring_enabled','feed_monitoring_disabled')
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       ) setting ON setting.event_type='feed_monitoring_enabled'
       LEFT JOIN LATERAL (
         SELECT MAX(created_at) AS last_attempt_at
         FROM audit_events
         WHERE user_id=b.user_id
           AND event_type='scheduled_editorial_sync_attempted'
           AND details->>'blogId'=b.id::text
       ) attempts ON TRUE
       ORDER BY attempts.last_attempt_at ASC NULLS FIRST, b.user_id ASC
       LIMIT 5`
    );
    const results = [];
    for (const row of eligible.rows) {
      // Record the attempt before calling Blogger so failures also advance the
      // round-robin cursor on the next cron invocation.
      await dbQuery(
        `INSERT INTO audit_events(user_id,event_type,details)
         VALUES($1,'scheduled_editorial_sync_attempted',$2::jsonb)`,
        [row.user_id, JSON.stringify({ blogId: String(row.blog_id) })]
      );
      try {
        const result = await refreshBloggerCatalog(String(row.user_id), String(row.selected_blogger_blog_id));
        results.push({ ok: !result?.skipped });
      } catch (error) {
        console.error('[scheduled-editorial-sync-user]', error?.message || 'sync_failed');
        results.push({ ok: false });
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: results.every(item => item.ok),
      eligible_accounts_processed: eligible.rowCount,
      max_accounts_per_run: 5,
      successful_accounts: results.filter(item => item.ok).length,
      failed_accounts: results.filter(item => !item.ok).length
    });
  } catch (error) {
    if (error?.code === '42P01') {
      return res.status(503).json({ error: 'selected_blog_schema_pending' });
    }
    console.error('[scheduled-editorial-sync]', error?.message || 'sync_failed');
    return res.status(500).json({ error: 'editorial_sync_failed' });
  }
});

app.post('/internal/auto-apply-due', async (req, res) => {
  const expectedToken = String(process.env.EDITORIAL_SYNC_TOKEN || '');
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer ([A-Za-z0-9._~-]{32,})$/);
  if (!expectedToken || !match || !safeEqual(sha256(match[1]), sha256(expectedToken))) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'unauthorized' });
  }
  const rateKey = `auto-apply-due:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const attempts = (buckets.get(rateKey) || 0) + 1;
  buckets.set(rateKey, attempts);
  if (attempts > 3) return res.status(429).json({ error: 'auto_apply_processor_rate_limited' });
  try {
    const result = await processDueAutoApplyJobs({
      pool, query: dbQuery, authForUser, getPost, updatePost, getPage, updatePage, stripHtml
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, ...result });
  } catch (error) {
    console.error('[auto-apply-processor]', error?.message || 'processor_failed');
    return res.status(500).json({ error: 'auto_apply_processor_failed' });
  }
});

app.post('/internal/oauth-diagnostics', async (req, res) => {
  // Dedicated internal caller authentication; the route returns metadata only.
  // Keep this separate from the intentionally disabled legacy global MCP auth.
  const expectedToken = String(process.env.OAUTH_DIAGNOSTICS_TOKEN || '');
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer ([A-Za-z0-9._~-]{32,})$/);
  if (!expectedToken || !match || !safeEqual(sha256(match[1]), sha256(expectedToken))) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'unauthorized' });
  }
  const userId = String(process.env.MIGRATION_ALLOWED_USER_ID || '');
  if (!/^[1-9]\d*$/.test(userId)) {
    return res.status(503).json({ error: 'oauth_diagnostics_user_not_configured' });
  }

  const rateKey = `oauth-diagnostics:${req.ip}:${Math.floor(Date.now() / 60000)}`;
  const attempts = (buckets.get(rateKey) || 0) + 1;
  buckets.set(rateKey, attempts);
  if (attempts > 2) return res.status(429).json({ error: 'oauth_diagnostics_rate_limit_exceeded' });

  try {
    const result = await pool.query(
      `SELECT encrypted_access_token, encrypted_refresh_token, updated_at
       FROM oauth_tokens WHERE user_id=$1 LIMIT 1`,
      [userId]
    );
    let encryptionKeyValid = false;
    try { getTokenEncryptionKey(); encryptionKeyValid = true; } catch {}
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (!result.rowCount) {
      return res.status(404).json({
        rowFound: false,
        encryptionKeyValid
      });
    }
    const row = result.rows[0];
    return res.json({
      rowFound: true,
      encryptionKeyValid,
      accessToken: inspectEncryptedSecret(row.encrypted_access_token),
      refreshToken: inspectEncryptedSecret(row.encrypted_refresh_token),
      updatedAt: row.updated_at
    });
  } catch (error) {
    console.error('[oauth-diagnostics]', error?.code || 'diagnostic_failed');
    return res.status(500).json({ error: 'oauth_diagnostic_failed' });
  }
});

app.use('/api/editorial/media', editorialMediaRouter);
app.use('/api', createBloggerPublicSnapshotRouter({ currentUser }));
app.use('/api', createBloggerBackupCoverageRouter({ currentUser, query: dbQuery, authForUser, listBlogs }));
app.use('/api', router);
app.use((err, _req, res, _next) => {
  console.error('[request]', err.message);
  res.status(500).json({ error: 'internal_error', message: 'Ocorreu um erro interno. Consulte os logs do serviço.' });
});
const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => console.log(`Blogger Cannibalization AI listening on ${port}`));
const shutdown = async () => { await closeLegacyExportPool(); await pool.end(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
