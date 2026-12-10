import express from 'express';
import { analyzeOnPageSeo } from './on-page-audit.js';
import { safeEqual } from './security.js';
import { buildRemediationPlan } from './indexing-remediation.js';
import { buildSeoIntelligence } from './seo-intelligence.js';

const PILOT_HOSTS = new Set(['statesidemoney.com', 'smarttravelfinance.com']);

function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}

function summarizeIndexing(rows) {
  const summary = { totalInspected: rows.length, indexed: 0, notIndexed: 0, errors: 0, lastGoogleCrawl: null };
  for (const row of rows) {
    const state = String(row.coverage_state || row.indexing_state || '').toLowerCase();
    if (row.inspection_error) summary.errors++;
    else if (state.includes('indexed') && !state.includes('not indexed')) summary.indexed++;
    else if (state) summary.notIndexed++;
    if (row.last_crawl_time && (!summary.lastGoogleCrawl || new Date(row.last_crawl_time) > new Date(summary.lastGoogleCrawl))) {
      summary.lastGoogleCrawl = row.last_crawl_time;
    }
  }
  return summary;
}


export function isRecoveryCronAuthorized(provided, expected) {
  return Boolean(expected && provided && safeEqual(provided, expected));
}

let recoveryCronRunning = false;

async function createReadOnlyReport({ query, audit, userId, blog, executionMode = 'manual' }) {
  const [catalog, inspections, settingsResult] = await Promise.all([
    query(
      `SELECT p.title,p.url,p.content_html,p.content_text,'article' AS content_type
       FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id AND b.is_active=TRUE
       WHERE p.user_id=$1 AND p.blog_id=$2 AND p.availability_status='available'
       UNION ALL
       SELECT pg.title,pg.url,pg.content_html,pg.content_text,'page' AS content_type
       FROM pages pg JOIN blogs b ON b.id=pg.blog_id AND b.user_id=pg.user_id AND b.is_active=TRUE
       WHERE pg.user_id=$1 AND pg.blog_id=$2 AND pg.availability_status='available'`,
      [userId, blog.id]
    ),
    query(
      `SELECT i.url,i.coverage_state,i.indexing_state,i.robots_txt_state,i.page_fetch_state,
              i.google_canonical,i.user_canonical,i.last_crawl_time,i.inspection_error
       FROM search_console_inspections i
       JOIN blogs b ON b.id=i.blog_id AND b.user_id=i.user_id AND b.is_active=TRUE
       WHERE i.user_id=$1 AND i.blog_id=$2`,
      [userId, blog.id]
    ),
    query(
      `SELECT s.adsense_monitoring_enabled FROM indexing_recovery_settings s
       JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id AND b.is_active=TRUE
       WHERE s.user_id=$1 AND s.blog_id=$2`,
      [userId, blog.id]
    )
  ]);
  const onPage = analyzeOnPageSeo(catalog.rows, blog.url);
  const remediationPlan = buildRemediationPlan({ onPageReport: onPage, inspections: inspections.rows });
  const seoIntelligence = buildSeoIntelligence({ onPageReport: onPage, inspections: inspections.rows });
  const pagePaths = new Set(catalog.rows.filter(row => row.content_type === 'page')
    .map(row => { try { return new URL(row.url).pathname.toLowerCase(); } catch { return ''; } }));
  const essential = [
    { key: 'about', paths: ['/p/about.html','/p/about-us.html','/about'] },
    { key: 'contact', paths: ['/p/contact.html','/p/contact-us.html','/contact'] },
    { key: 'privacy', paths: ['/p/privacy-policy.html','/privacy-policy'] }
  ].map(item => ({ item: item.key, present: item.paths.some(path => pagePaths.has(path)) }));
  const adsenseEnabled = settingsResult.rows[0]?.adsense_monitoring_enabled !== false;
  const report = {
    generatedAt: new Date().toISOString(),
    executionMode,
    blog: { id: blog.id, name: blog.name, url: blog.url },
    scope: 'read_only',
    indexing: summarizeIndexing(inspections.rows),
    content: { checked: onPage.checked, articles: onPage.articles, pages: onPage.pages, issueCount: onPage.issueCount },
    remediationPlan,
    seoIntelligence,
    adsenseReadiness: adsenseEnabled ? {
      status: 'preliminary_review_only',
      essentialPages: essential,
      missingEssentialPages: essential.filter(item => !item.present).map(item => item.item),
      note: 'Auditoria preliminar. Não consulta a Central de Políticas nem confirma aprovação do AdSense. A presença das páginas é verificada pelo catálogo sincronizado.'
    } : { status: 'monitoring_disabled' },
    protections: {
      adsenseSafeMode: true,
      publishedContentChanged: false,
      adsOrPlacementChanged: false,
      urlsOrRedirectsChanged: false,
      automaticPublishingAllowed: false
    },
    nextSteps: [
      'Atualizar o catálogo Blogger antes de interpretar a auditoria como completa.',
      'Executar inspeção atualizada no Search Console para obter estados recentes.',
      'Revisar manualmente avisos e políticas diretamente na conta AdSense.'
    ]
  };
  const saved = await query(
    `INSERT INTO indexing_recovery_runs(user_id,blog_id,report)
     SELECT $1,$2,$3::jsonb
     WHERE EXISTS (SELECT 1 FROM blogs WHERE id=$2 AND user_id=$1 AND is_active=TRUE)
     RETURNING id,created_at`,
    [userId, blog.id, JSON.stringify(report)]
  );
  if (!saved.rowCount) throw new Error('active_blogger_changed_during_recovery');
  await query(
    `UPDATE indexing_recovery_settings s
     SET last_run_at=now(),updated_at=now()
     FROM blogs b
     WHERE s.user_id=$1 AND s.blog_id=$2
       AND b.id=s.blog_id AND b.user_id=s.user_id AND b.is_active=TRUE`,
    [userId, blog.id]
  );
  await audit(userId, 'indexing_recovery_read_only_run', {
    blogId: String(blog.id), runId: saved.rows[0].id, checked: onPage.checked,
    indexingInspections: inspections.rowCount, executionMode
  });
  return { runId: saved.rows[0].id, createdAt: saved.rows[0].created_at, report };
}

export function createIndexingRecoveryRouter({ currentUser, requireCsrf, query, audit }) {
  const router = express.Router();

  async function ownedBlog(userId, blogId) {
    const result = await query(
      'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
      [blogId, userId]
    );
    const blog = result.rows[0];
    if (!blog || !PILOT_HOSTS.has(hostOf(blog.url))) return null;
    return blog;
  }


  router.post('/integrations/recovery/cron', async (req, res, next) => {
    const expected = process.env.INDEXING_RECOVERY_CRON_TOKEN || '';
    const authorization = String(req.get('authorization') || '');
    const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!expected) return res.status(503).json({ error: 'recovery_scheduler_not_configured' });
    if (!isRecoveryCronAuthorized(provided, expected)) return res.status(401).json({ error: 'unauthorized' });
    if (recoveryCronRunning) return res.status(409).json({ error: 'recovery_scheduler_already_running' });

    recoveryCronRunning = true;
    try {
      // Atomically claim due settings rows. Concurrent scheduler instances may
      // select the same candidate, but only one can advance last_run_at past
      // the due predicate and receive it from RETURNING.
      const due = await query(
        `WITH due AS MATERIALIZED (
           SELECT s.user_id,s.blog_id,s.interval_hours,b.name,b.url
           FROM indexing_recovery_settings s
           JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id AND b.is_active=TRUE
           JOIN user_subscriptions sub ON sub.user_id=s.user_id
           JOIN plans p ON p.plan_key=sub.plan_key AND p.active=TRUE
           WHERE s.automatic_recovery_enabled=TRUE
             AND (
               sub.status='active'
               OR (sub.status='trialing' AND (sub.current_period_end IS NULL OR sub.current_period_end>now()))
               OR (sub.status IN ('past_due','canceled') AND sub.current_period_end>now())
             )
             AND (s.last_run_at IS NULL OR s.last_run_at <= now() - (s.interval_hours * interval '1 hour'))
           ORDER BY s.last_run_at NULLS FIRST,s.user_id,s.blog_id
           LIMIT 50
         )
         UPDATE indexing_recovery_settings s
         SET last_run_at=now(),updated_at=now()
         FROM due d
         WHERE s.user_id=d.user_id AND s.blog_id=d.blog_id
           AND (s.last_run_at IS NULL OR s.last_run_at <= now() - (d.interval_hours * interval '1 hour'))
         RETURNING d.user_id,d.blog_id,d.interval_hours,d.name,d.url`
      );
      const results = [];
      for (const row of due.rows) {
        const blog = { id: row.blog_id, name: row.name, url: row.url };
        if (!PILOT_HOSTS.has(hostOf(blog.url))) continue;
        try {
          const result = await createReadOnlyReport({ query, audit, userId: row.user_id, blog, executionMode: 'scheduled' });
          results.push({ blogId: String(row.blog_id), runId: result.runId, status: 'completed' });
        } catch (error) {
          console.error('[indexing-recovery-cron] run failed', JSON.stringify({ blogId: String(row.blog_id), error: error?.message || 'unknown' }));
          results.push({ blogId: String(row.blog_id), status: 'failed' });
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, considered: due.rowCount, completed: results.filter(item => item.status === 'completed').length, failed: results.filter(item => item.status === 'failed').length, results });
    } catch (error) { next(error); }
    finally { recoveryCronRunning = false; }
  });

  const schedulerConfigured = Boolean(process.env.INDEXING_RECOVERY_CRON_TOKEN) && process.env.INDEXING_RECOVERY_SCHEDULER_ENABLED === 'true';

  router.get('/integrations/recovery/settings', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const saved = await query(
        `SELECT automatic_recovery_enabled,adsense_monitoring_enabled,adsense_safe_mode,
                interval_hours,last_run_at,updated_at
         FROM indexing_recovery_settings WHERE user_id=$1 AND blog_id=$2`,
        [req.user.id, blogId]
      );
      const settings = saved.rows[0] || {
        automatic_recovery_enabled: false,
        adsense_monitoring_enabled: true,
        adsense_safe_mode: true,
        interval_hours: 24,
        last_run_at: null
      };
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ blog, settings, scheduler: { configured: schedulerConfigured, endpointConfigured: Boolean(process.env.INDEXING_RECOVERY_CRON_TOKEN), note: schedulerConfigured ? 'Monitoramento periódico habilitado. Os relatórios usam o catálogo sincronizado e inspeções já salvas; não solicitam indexação ao Google.' : 'O agendador só ficará ativo após configurar o segredo no Render e no GitHub Actions e habilitar INDEXING_RECOVERY_SCHEDULER_ENABLED.' } });
    } catch (error) { next(error); }
  });

  router.post('/integrations/recovery/settings', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const { automaticRecoveryEnabled, adsenseMonitoringEnabled, intervalHours } = req.body || {};
      if (typeof automaticRecoveryEnabled !== 'boolean' || typeof adsenseMonitoringEnabled !== 'boolean') {
        return res.status(400).json({ error: 'boolean_settings_required' });
      }
      const interval = Number(intervalHours || 24);
      if (![24,48,72].includes(interval)) return res.status(400).json({ error: 'invalid_interval_hours' });
      const saved = await query(
        `INSERT INTO indexing_recovery_settings
          (user_id,blog_id,automatic_recovery_enabled,adsense_monitoring_enabled,adsense_safe_mode,interval_hours,updated_at)
         VALUES($1,$2,$3,$4,TRUE,$5,now())
         ON CONFLICT(user_id,blog_id) DO UPDATE SET
          automatic_recovery_enabled=EXCLUDED.automatic_recovery_enabled,
          adsense_monitoring_enabled=EXCLUDED.adsense_monitoring_enabled,
          adsense_safe_mode=TRUE,interval_hours=EXCLUDED.interval_hours,updated_at=now()
         RETURNING automatic_recovery_enabled,adsense_monitoring_enabled,adsense_safe_mode,interval_hours,last_run_at,updated_at`,
        [req.user.id, blogId, automaticRecoveryEnabled, adsenseMonitoringEnabled, interval]
      );
      await audit(req.user.id, 'indexing_recovery_settings_updated', {
        blogId, automaticRecoveryEnabled, adsenseMonitoringEnabled, adsenseSafeMode: true, intervalHours: interval
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ blog, settings: saved.rows[0], scheduler: { configured: schedulerConfigured, endpointConfigured: Boolean(process.env.INDEXING_RECOVERY_CRON_TOKEN) } });
    } catch (error) { next(error); }
  });

  router.post('/integrations/recovery/run', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const result = await createReadOnlyReport({ query, audit, userId: req.user.id, blog, executionMode: 'manual' });
      res.setHeader('Cache-Control', 'no-store');
      return res.json(result);
    } catch (error) { next(error); }
  });

  router.get('/integrations/recovery/latest', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const saved = await query(
        'SELECT id,report,created_at FROM indexing_recovery_runs WHERE user_id=$1 AND blog_id=$2 ORDER BY id DESC LIMIT 1',
        [req.user.id, blogId]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ blog, run: saved.rows[0] || null });
    } catch (error) { next(error); }
  });

  return router;
}
