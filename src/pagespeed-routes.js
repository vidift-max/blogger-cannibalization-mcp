import express from 'express';
import { normalizePageSpeedUrl, requestPageSpeedReport } from './pagespeed.js';
import { buildPageSpeedRemediationPlan } from './pagespeed-remediation.js';
import { buildPageSpeedBatchItems, isPageSpeedUrlForBlog, aggregatePageSpeedReports } from './pagespeed-batches.js';

const recentRuns = new Map();


function allowedBlog(blog) {
  try {
    const url = new URL(String(blog?.url || ''));
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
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
function publicBatch(row) {
  return {
    id: row.id, blogId: row.blog_id, status: row.status,
    total: Number(row.total_items), completed: Number(row.completed_items),
    failed: Number(row.failed_items),
    pending: Number(row.pending_items || 0), running: Number(row.running_items || 0),
    createdAt: row.created_at, updatedAt: row.updated_at, finishedAt: row.finished_at
  };
}
const BATCH_SELECT = `SELECT b.*,
  (SELECT count(*) FROM pagespeed_batch_items i WHERE i.batch_id=b.id AND i.status='pending') AS pending_items,
  (SELECT count(*) FROM pagespeed_batch_items i WHERE i.batch_id=b.id AND i.status='running') AS running_items
  FROM pagespeed_batches b
  JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.blog_id
  WHERE b.id=$1 AND b.user_id=$2`;

export function createPageSpeedRouter({ currentUser, requireCsrf, query, audit }) {
  const router = express.Router();

  router.get('/integrations/pagespeed/blogs', currentUser, async (req, res, next) => {
    try {
      const result = await query(
        `SELECT b.id,b.name,b.url FROM blogs b
         JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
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
        `SELECT id,url,title,'article' AS content_type FROM posts
         WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL
         SELECT id,url,title,'page' AS content_type FROM pages
         WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         ORDER BY title`,
        [req.user.id, selected.id]
      );
      const urls = catalog.rows.filter(row => isPageSpeedUrlForBlog(row.url, selected.url) && normalizePageSpeedUrl(row.url))
        .map(row => ({ id: String(row.id), url: normalizePageSpeedUrl(row.url), title: String(row.title || row.url), contentType: row.content_type }));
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
      const blogResult = await query(`SELECT b.id,b.name,b.url FROM blogs b
        JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
        WHERE b.id=$1 AND b.user_id=$2`, [blogId, req.user.id]);
      const blog = blogResult.rows[0];
      if (!allowedBlog(blog)) return res.status(404).json({ error: 'selected_blog_not_found' });
      const catalog = await query(
        `SELECT url FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL SELECT url FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'`,
        [req.user.id, blogId]
      );
      const catalogUrls = new Set(catalog.rows.filter(row => isPageSpeedUrlForBlog(row.url, blog.url)).map(row => normalizePageSpeedUrl(row.url)).filter(Boolean));
      if (!catalogUrls.has(url)) return res.status(404).json({ error: 'pagespeed_url_not_in_catalog' });
      if (!rateLimit(req.user.id)) return res.status(429).json({ error: 'pagespeed_rate_limited' });
      const report = await requestPageSpeedReport(url, strategy, { apiKey: process.env.GOOGLE_PAGESPEED_API_KEY || '' });
      report.remediationPlan = buildPageSpeedRemediationPlan(report);
      const saved = await query(
        `INSERT INTO pagespeed_reports(user_id,blog_id,url,strategy,report)
         VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,created_at`,
        [req.user.id, blogId, url, strategy, JSON.stringify(report)]
      );
      await audit(req.user.id, 'pagespeed_read_only_audit', { blogId, reportId: saved.rows[0].id, strategy, url });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ id: saved.rows[0].id, createdAt: saved.rows[0].created_at, url, strategy, report });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_schema_migration_pending' });
      if (error.message === 'pagespeed_quota_exceeded') return res.status(429).json({ error: error.message });
      if (['pagespeed_request_rejected','pagespeed_timeout','pagespeed_upstream_failed'].includes(error.message)) return res.status(502).json({ error: error.message });
      if (error.message === 'pagespeed_url_not_allowed') return res.status(400).json({ error: error.message });
      return next(error);
    }
  });

  // Creates a persistent queue containing one mobile and one desktop run per catalog URL.
  router.post('/integrations/pagespeed/batches', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'pagespeed_invalid_request' });
      const blogResult = await query(`SELECT b.id,b.name,b.url FROM blogs b
        JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
        WHERE b.id=$1 AND b.user_id=$2`, [blogId, req.user.id]);
      const blog = blogResult.rows[0];
      if (!allowedBlog(blog)) return res.status(404).json({ error: 'selected_blog_not_found' });
      const catalog = await query(
        `SELECT url FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL SELECT url FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'`,
        [req.user.id, blogId]
      );
      const items = buildPageSpeedBatchItems(catalog.rows.filter(row => isPageSpeedUrlForBlog(row.url, blog.url)).map(row => row.url));
      const urls = [...new Set(items.map(item => item.url))];
      if (!items.length) return res.status(409).json({ error: 'pagespeed_catalog_empty' });
      const created = await query(
        `WITH new_batch AS (
           INSERT INTO pagespeed_batches(user_id,blog_id,total_items)
           VALUES($1,$2,$3) RETURNING id
         ), inserted AS (
           INSERT INTO pagespeed_batch_items(batch_id,user_id,url,strategy)
           SELECT new_batch.id,$1,item.url,item.strategy
           FROM new_batch CROSS JOIN jsonb_to_recordset($4::jsonb) AS item(url text,strategy text)
           RETURNING id
         ) SELECT new_batch.id,(SELECT count(*) FROM inserted) AS inserted_count FROM new_batch`,
        [req.user.id, blogId, items.length, JSON.stringify(items)]
      );
      await audit(req.user.id, 'pagespeed_batch_created', { blogId, batchId: created.rows[0].id, urls: urls.length, runs: items.length });
      const batch = await query(BATCH_SELECT, [created.rows[0].id, req.user.id]);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(201).json({ batch: publicBatch(batch.rows[0]), urlCount: urls.length });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      next(error);
    }
  });

  // Recovers the latest persisted batch for a selected blog without relying on browser storage.
  router.get('/integrations/pagespeed/batches', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const owned = await query(
        `SELECT b.id,b.url FROM blogs b
         JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
         WHERE b.id=$1 AND b.user_id=$2`,
        [blogId, req.user.id]
      );
      if (!allowedBlog(owned.rows[0])) return res.status(404).json({ error: 'selected_blog_not_found' });
      const latest = await query(
        `SELECT id FROM pagespeed_batches
         WHERE user_id=$1 AND blog_id=$2
         ORDER BY id DESC LIMIT 1`,
        [req.user.id, blogId]
      );
      if (!latest.rowCount) {
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ batch: null });
      }
      const found = await query(BATCH_SELECT, [latest.rows[0].id, req.user.id]);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ batch: found.rowCount ? publicBatch(found.rows[0]) : null });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      next(error);
    }
  });

  router.get('/integrations/pagespeed/batches/:id', currentUser, async (req, res, next) => {
    try {
      if (!/^[1-9]\d*$/.test(String(req.params.id))) return res.status(400).json({ error: 'invalid_batch_id' });
      const found = await query(BATCH_SELECT, [req.params.id, req.user.id]);
      if (!found.rowCount) return res.status(404).json({ error: 'pagespeed_batch_not_found' });
      const items = await query(
        `SELECT id,url,strategy,status,attempt_count,error_code,report_id,started_at,finished_at
         FROM pagespeed_batch_items WHERE batch_id=$1 AND user_id=$2 ORDER BY id`,
        [req.params.id, req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ batch: publicBatch(found.rows[0]), items: items.rows });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      next(error);
    }
  });

  router.get('/integrations/pagespeed/batches/:id/summary', currentUser, async (req, res, next) => {
    try {
      if (!/^[1-9]\d*$/.test(String(req.params.id))) return res.status(400).json({ error: 'invalid_batch_id' });
      const batch = await query(BATCH_SELECT, [req.params.id, req.user.id]);
      if (!batch.rowCount) return res.status(404).json({ error: 'pagespeed_batch_not_found' });
      const reports = await query(
        `SELECT i.url,i.strategy,r.report
         FROM pagespeed_batch_items i
         JOIN pagespeed_reports r ON r.id=i.report_id
         WHERE i.batch_id=$1 AND i.user_id=$2 AND i.status='completed'
         ORDER BY i.id`,
        [req.params.id, req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        batchId: String(req.params.id),
        analyzedRuns: reports.rowCount,
        issues: aggregatePageSpeedReports(reports.rows)
      });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      next(error);
    }
  });

  // One bounded Google request per step; the browser can resume this endpoint after reopening the page.
  router.post('/integrations/pagespeed/batches/:id/step', currentUser, requireCsrf, async (req, res, next) => {
    let claimed;
    try {
      if (!/^[1-9]\d*$/.test(String(req.params.id))) return res.status(400).json({ error: 'invalid_batch_id' });
      const owned = await query(`SELECT b.id,b.blog_id FROM pagespeed_batches b
        JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.blog_id
        WHERE b.id=$1 AND b.user_id=$2`, [req.params.id, req.user.id]);
      if (!owned.rowCount) return res.status(404).json({ error: 'pagespeed_batch_not_found' });
      if (!rateLimit(req.user.id)) return res.status(429).json({ error: 'pagespeed_rate_limited' });
      await query(`UPDATE pagespeed_batch_items SET status='pending',started_at=NULL WHERE batch_id=$1 AND user_id=$2 AND status='running' AND started_at < now() - interval '3 minutes'`, [req.params.id, req.user.id]);
      const claim = await query(
        `WITH candidate AS (
           SELECT id FROM pagespeed_batch_items
           WHERE batch_id=$1 AND user_id=$2 AND status='pending'
           ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE pagespeed_batch_items item
         SET status='running',attempt_count=attempt_count+1,started_at=now(),error_code=NULL
         FROM candidate WHERE item.id=candidate.id
         RETURNING item.id,item.url,item.strategy`,
        [req.params.id, req.user.id]
      );
      claimed = claim.rows[0];
      if (!claimed) {
        const counts = await query(
          `SELECT count(*) FILTER(WHERE status='pending') AS pending,
                  count(*) FILTER(WHERE status='running') AS running,
                  count(*) FILTER(WHERE status='completed') AS completed,
                  count(*) FILTER(WHERE status='failed') AS failed
           FROM pagespeed_batch_items WHERE batch_id=$1 AND user_id=$2`,
          [req.params.id, req.user.id]
        );
        const c = counts.rows[0];
        const status = Number(c.pending) + Number(c.running) > 0 ? 'running' :
          Number(c.failed) > 0 ? (Number(c.completed) > 0 ? 'partial' : 'failed') : 'completed';
        await query(
          `UPDATE pagespeed_batches SET status=$1,completed_items=$2,failed_items=$3,
             updated_at=now(),finished_at=CASE WHEN $1 IN ('completed','partial','failed') THEN now() ELSE NULL END
           WHERE id=$4 AND user_id=$5`,
          [status, Number(c.completed), Number(c.failed), req.params.id, req.user.id]
        );
        const latest = await query(BATCH_SELECT, [req.params.id, req.user.id]);
        return res.json({ batch: publicBatch(latest.rows[0]), idle: true });
      }
      await query(`UPDATE pagespeed_batches SET status='running',updated_at=now(),finished_at=NULL WHERE id=$1 AND user_id=$2`, [req.params.id, req.user.id]);
      const report = await requestPageSpeedReport(claimed.url, claimed.strategy, { apiKey: process.env.GOOGLE_PAGESPEED_API_KEY || '' });
      report.remediationPlan = buildPageSpeedRemediationPlan(report);
      const saved = await query(
        `INSERT INTO pagespeed_reports(user_id,blog_id,url,strategy,report)
         VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`,
        [req.user.id, owned.rows[0].blog_id, claimed.url, claimed.strategy, JSON.stringify(report)]
      );
      await query(
        `UPDATE pagespeed_batch_items SET status='completed',report_id=$1,finished_at=now(),error_code=NULL
         WHERE id=$2 AND user_id=$3`,
        [saved.rows[0].id, claimed.id, req.user.id]
      );
      await audit(req.user.id, 'pagespeed_batch_item_completed', { batchId: req.params.id, itemId: claimed.id, reportId: saved.rows[0].id, strategy: claimed.strategy, url: claimed.url });
      const counts = await query(
        `SELECT count(*) FILTER(WHERE status='pending') AS pending,
                count(*) FILTER(WHERE status='running') AS running,
                count(*) FILTER(WHERE status='completed') AS completed,
                count(*) FILTER(WHERE status='failed') AS failed
         FROM pagespeed_batch_items WHERE batch_id=$1 AND user_id=$2`,
        [req.params.id, req.user.id]
      );
      const c = counts.rows[0];
      const status = Number(c.pending) + Number(c.running) > 0 ? 'running' :
        Number(c.failed) > 0 ? (Number(c.completed) > 0 ? 'partial' : 'failed') : 'completed';
      await query(
        `UPDATE pagespeed_batches SET status=$1,completed_items=$2,failed_items=$3,
         updated_at=now(),finished_at=CASE WHEN $1 IN ('completed','partial','failed') THEN now() ELSE NULL END
         WHERE id=$4 AND user_id=$5`,
        [status, Number(c.completed), Number(c.failed), req.params.id, req.user.id]
      );
      const latest = await query(BATCH_SELECT, [req.params.id, req.user.id]);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ batch: publicBatch(latest.rows[0]), processed: { url: claimed.url, strategy: claimed.strategy } });
    } catch (error) {
      if (claimed?.id) {
        const quota = error.message === 'pagespeed_quota_exceeded';
        await query(
          `UPDATE pagespeed_batch_items SET status=$1,error_code=$2,
           finished_at=CASE WHEN $1='failed' THEN now() ELSE NULL END
           WHERE id=$3 AND user_id=$4`,
          [quota ? 'pending' : 'failed', error.message || 'pagespeed_upstream_failed', claimed.id, req.user.id]
        ).catch(() => {});
        if (quota) {
          await query(
            `UPDATE pagespeed_batches SET status='queued',updated_at=now(),finished_at=NULL
             WHERE id=$1 AND user_id=$2`,
            [req.params.id, req.user.id]
          ).catch(() => {});
        } else {
          await query(
            `WITH counts AS (
               SELECT count(*) FILTER(WHERE status='pending') AS pending,
                      count(*) FILTER(WHERE status='running') AS running,
                      count(*) FILTER(WHERE status='completed') AS completed,
                      count(*) FILTER(WHERE status='failed') AS failed
               FROM pagespeed_batch_items WHERE batch_id=$1 AND user_id=$2
             )
             UPDATE pagespeed_batches b SET
               completed_items=counts.completed, failed_items=counts.failed,
               status=CASE WHEN counts.pending+counts.running>0 THEN 'running'
                 WHEN counts.failed>0 AND counts.completed>0 THEN 'partial'
                 WHEN counts.failed>0 THEN 'failed' ELSE 'completed' END,
               updated_at=now(),
               finished_at=CASE WHEN counts.pending+counts.running=0 THEN now() ELSE NULL END
             FROM counts WHERE b.id=$1 AND b.user_id=$2`,
            [req.params.id, req.user.id]
          ).catch(() => {});
        }
      }
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      if (error.message === 'pagespeed_quota_exceeded') return res.status(429).json({ error: error.message });
      if (['pagespeed_request_rejected','pagespeed_timeout','pagespeed_upstream_failed'].includes(error.message)) {
        return res.status(502).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post('/integrations/pagespeed/batches/:id/retry-failed', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const activeBatch = await query(BATCH_SELECT, [req.params.id, req.user.id]);
      if (!activeBatch.rowCount) return res.status(404).json({ error: 'pagespeed_batch_not_found' });
      const retried = await query(
        `UPDATE pagespeed_batch_items SET status='pending',error_code=NULL,finished_at=NULL
         WHERE batch_id=$1 AND user_id=$2 AND status='failed' RETURNING id`,
        [req.params.id, req.user.id]
      );
      if (!retried.rowCount) return res.status(409).json({ error: 'pagespeed_no_failed_items' });
      await query(
        `UPDATE pagespeed_batches SET status='queued',failed_items=0,finished_at=NULL,updated_at=now()
         WHERE id=$1 AND user_id=$2`,
        [req.params.id, req.user.id]
      );
      const latest = await query(BATCH_SELECT, [req.params.id, req.user.id]);
      return res.json({ batch: publicBatch(latest.rows[0]), retried: retried.rowCount });
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'pagespeed_batch_schema_pending' });
      next(error);
    }
  });

  router.get('/integrations/pagespeed/latest', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const owned = await query(`SELECT b.id,b.url FROM blogs b
        JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
        WHERE b.id=$1 AND b.user_id=$2`, [blogId, req.user.id]);
      if (!allowedBlog(owned.rows[0])) return res.status(404).json({ error: 'selected_blog_not_found' });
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
