import express from 'express';
import { google } from 'googleapis';
import { hasBloggerReadScope } from './blogger-oauth-scopes.js';
import { inspectBloggerBlogInventory } from './blogger-inventory.js';

export function createBloggerBackupCoverageRouter({
  currentUser, query, authForUser, listBlogs, now = Date.now
}) {
  const router = express.Router();
  const lastAttempt = new Map();

  router.get('/integrations/blogger/backup-coverage', currentUser, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      const userId = String(req.user.id);
      const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
      const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
      if (!hasBloggerReadScope(scopes)) {
        return res.status(403).json({ error: 'blogger_readonly_scope_required' });
      }

      const currentTime = now();
      const previous = lastAttempt.get(userId);
      if (previous !== undefined && currentTime - previous < 5 * 60 * 1000) {
        res.setHeader('Retry-After', String(Math.ceil((5 * 60 * 1000 - (currentTime - previous)) / 1000)));
        return res.status(429).json({ error: 'backup_coverage_rate_limited' });
      }
      if (lastAttempt.size >= 5000) {
        for (const [key, timestamp] of lastAttempt) {
          if (currentTime - timestamp >= 5 * 60 * 1000) lastAttempt.delete(key);
        }
      }
      if (lastAttempt.size >= 5000) {
        return res.status(503).json({ error: 'backup_coverage_capacity_reached' });
      }
      lastAttempt.set(userId, currentTime);

      const auth = await authForUser(req.user.id);
      const blogs = await listBlogs(auth);
      if (!blogs.length) return res.status(409).json({ error: 'blogger_account_has_no_blogs' });
      if (blogs.length > 12) {
        return res.status(413).json({
          error: 'backup_coverage_blog_limit',
          limit: 12,
          message: 'A auditoria foi interrompida para evitar uma varredura excessiva.'
        });
      }

      const api = google.blogger({ version: 'v3', auth });
      const results = [];
      for (const blog of blogs) {
        try {
          const inventory = await inspectBloggerBlogInventory({
            api, blogId: blog.blogger_blog_id, maxPages: 100
          });
          results.push({
            blogId: String(blog.blogger_blog_id),
            name: String(blog.name || 'Blog sem nome'),
            url: String(blog.url || ''),
            status: 'complete',
            ...inventory
          });
        } catch {
          results.push({
            blogId: String(blog.blogger_blog_id),
            name: String(blog.name || 'Blog sem nome'),
            url: String(blog.url || ''),
            status: 'incomplete',
            complete: false,
            error: 'blogger_inventory_unavailable'
          });
        }
      }

      const complete = results.length === blogs.length && results.every(item => item.complete === true);
      return res.status(complete ? 200 : 206).json({
        source: 'Blogger API v3',
        readOnly: true,
        persisted: false,
        complete,
        checkedAt: new Date(currentTime).toISOString(),
        blogCount: blogs.length,
        completeBlogCount: results.filter(item => item.complete).length,
        incompleteBlogCount: results.filter(item => !item.complete).length,
        blogs: results,
        note: 'Contagem remota sem baixar corpos HTML. Compare os totais por blog com o manifesto do backup; esta consulta não altera nem sincroniza o catálogo local.'
      });
    } catch {
      return res.status(502).json({ error: 'backup_coverage_unavailable' });
    }
  });

  return router;
}
