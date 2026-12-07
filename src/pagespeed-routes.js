import express from 'express';
import { normalizePageSpeedUrl, requestPageSpeedReport } from './pagespeed.js';
import { buildPageSpeedRemediationPlan } from './pagespeed-remediation.js';

const PILOT_HOSTS = new Set(['statesidemoney.com', 'smarttravelfinance.com']);
const recentRuns = new Map();

function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}

function allowedBlog(blog) {
  return Boolean(blog && PILOT_HOSTS.has(hostOf(blog.url)));
}

function rateLimit(userId) {
  const now = Date.now();
  const previous = recentRuns.get(String(userId)) || [];
  const recent = previous.filter(time => now - time < 60_000);
  if (recent.length >= 2) return false;
  recent.push(now);
  recentRuns.set(String(userId), recent);
  if (recentRuns.size > 5000) recentRuns.clear();
  return true;
}

export function createPageSpeedRouter({ currentUser, requireCsrf, query, audit }) {
  const router = express.Router();

  router.get('/integrations/pagespeed/blogs', currentUser, async (req, res, next) => {
    try {
      const result = await query(
        `SELECT b.id,b.name,b.url FROM blogs b
         WHERE b.user_id=$1 ORDER BY b.name`,
        [req.user.id]
      );
      const blogs = result.rows.filter(allowedBlog);
      const blogId = String(req.query.blogId || '');
      const selected = blogId ? blogs.find(blog => String(blog.id) === blogId) : blogs[0];
      if (!selected) {
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ blogs, selectedBlog: null, urls: [] });
      }
      const catalog = await query(
        `SELECT url,title,'article' AS content_type FROM posts
         WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL
         SELECT url,title,'page' AS content_type FROM pages
         WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         ORDER BY title LIMIT 500`,
        [req.user.id, selected.id]
      );
      const urls = catalog.rows.filter(row => normalizePageSpeedUrl(row.url))
        .map(row => ({ url: normalizePageSpeedUrl(row.url), title: String(row.title || row.url), contentType: row.content_type }));
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ blogs, selectedBlog: selected, urls });
    } catch (error) { next(error); }
  });

  router.post('/integrations/pagespeed/run', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      const url = normalizePageSpeedUrl(req.body?.url);
      const strategy = String(req.body?.strategy || 'mobile');
      if (!/^[1-9]\d*$/.test(blogId) || !url || !['mobile', 'desktop'].includes(strategy)) {
        return res.status(400).json({ error: 'pagespeed_invalid_request' });
      }
      const blogResult = await query(
        'SELECT id,name,url FROM blogs WHERE id=$1 AND user_id=$2',
        [blogId, req.user.id]
      );
      const blog = blogResult.rows[0];
      if (!allowedBlog(blog)) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const catalog = await query(
        `SELECT url FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL
         SELECT url FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'`,
        [req.user.id, blogId]
      );
      const catalogUrls = new Set(catalog.rows.map(row => normalizePageSpeedUrl(row.url)).filter(Boolean));
      if (!catalogUrls.has(url)) return res.status(404).json({ error: 'pagespeed_url_not_in_catalog' });
      if (!rateLimit(req.user.id)) return res.status(429).json({ error: 'pagespeed_rate_limited' });

      const report = await requestPageSpeedReport(url, strategy, {
        apiKey: process.env.GOOGLE_PAGESPEED_API_KEY || ''
      });
      report.remediationPlan = buildPageSpeedRemediationPlan(report);
      const saved = await query(
        `INSERT INTO pagespeed_reports(user_id,blog_id,url,strategy,report)
         VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,created_at`,
        [req.user.id, blogId, url, strategy, JSON.stringify(report)]
      );
      await audit(req.user.id, 'pagespeed_read_only_audit', {
        blogId, reportId: saved.rows[0].id, strategy, url
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ id: saved.rows[0].id, createdAt: saved.rows[0].created_at, url, strategy, report });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_schema_migration_pending' });
      if (error.message === 'pagespeed_quota_exceeded') return res.status(429).json({ error: error.message });
      if (['pagespeed_request_rejected','pagespeed_timeout','pagespeed_upstream_failed'].includes(error.message)) {
        return res.status(502).json({ error: error.message });
      }
      if (error.message === 'pagespeed_url_not_allowed') return res.status(400).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/integrations/pagespeed/latest', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const owned = await query('SELECT id,url FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
      if (!allowedBlog(owned.rows[0])) return res.status(404).json({ error: 'pilot_blog_not_found' });
      const saved = await query(
        `SELECT id,url,strategy,report,created_at FROM pagespeed_reports
         WHERE user_id=$1 AND blog_id=$2 ORDER BY created_at DESC LIMIT 20`,
        [req.user.id, blogId]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ reports: saved.rows });
    } catch (error) { next(error); }
  });

  return router;
}
