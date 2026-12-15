import express from 'express';
import { query } from './db.js';
import { hasBloggerReadScope } from './blogger-oauth-scopes.js';
import { fetchPublicBlogHtml } from './blogger-public-html.js';

export function createBloggerPublicSnapshotRouter({ currentUser, fetchHtml = fetchPublicBlogHtml, now = Date.now }) {
  const router = express.Router();
  const captureAttempts = new Map();
  router.get('/integrations/blogger/public-html-snapshot', currentUser, async (req, res, next) => {
    try {
      const userKey = String(req.user.id);
      const currentTime = now();
      const previous = captureAttempts.get(userKey) || [];
      const recent = previous.filter(timestamp => currentTime - timestamp < 60_000);
      if (recent.length >= 3) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((60_000 - (currentTime - recent[0])) / 1000))));
        return res.status(429).json({ error: 'blog_snapshot_rate_limited' });
      }
      recent.push(currentTime);
      captureAttempts.set(userKey, recent);
      if (captureAttempts.size > 5000) {
        for (const [key, timestamps] of captureAttempts) {
          if (!timestamps.some(timestamp => currentTime - timestamp < 60_000)) captureAttempts.delete(key);
        }
      }
      const selected = await query(
        `SELECT b.id,b.name,b.url
         FROM blogs b
         JOIN editorial_selected_blogs s ON s.user_id=b.user_id AND s.blog_id=b.id
         WHERE b.user_id=$1 LIMIT 1`,
        [req.user.id]
      );
      if (!selected.rowCount) return res.status(409).json({ error: 'selected_blog_required' });
      const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
      const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
      if (!hasBloggerReadScope(scopes)) return res.status(403).json({ error: 'blogger_readonly_scope_required' });
      const blog = selected.rows[0];
      if (!blog.url) return res.status(409).json({ error: 'selected_blog_url_missing' });
      const snapshot = await fetchHtml(blog.url);
      await query(
        `INSERT INTO audit_events(user_id,event_type,details) VALUES($1,'blogger_public_html_snapshot_captured',$2::jsonb)`,
        [req.user.id, JSON.stringify({ blogId: String(blog.id), sha256: snapshot.sha256, bytes: snapshot.bytes, finalHost: new URL(snapshot.finalUrl).hostname })]
      );
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      return res.json({
        blog: { id: String(blog.id), name: blog.name, url: blog.url },
        kind: 'public-rendered-html-snapshot',
        source: 'public-blog-homepage',
        isThemeXml: false,
        readOnly: true,
        ...snapshot,
        notice: 'HTML público renderizado da página inicial. Não é o XML original do tema e não comprova a estrutura interna completa de b:section/b:widget.'
      });
    } catch (error) {
      const known = new Map([
        ['blog_url_invalid',400],['blog_url_not_allowed',400],['blog_host_not_public',400],
        ['blog_response_not_html',415],['blog_response_unavailable',502],['blog_dns_resolution_failed',502],
        ['blog_html_too_large',413],['blog_html_too_large_or_empty',413],
        ['blog_fetch_timeout',504],['blog_redirect_limit',502],['blog_snapshot_rate_limited',429]
      ]);
      if (known.has(error?.message)) return res.status(known.get(error.message)).json({ error: error.message });
      next(error);
    }
  });
  return router;
}
