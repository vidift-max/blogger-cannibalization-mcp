import express from 'express';
import { google } from 'googleapis';
import { analyzeOnPageSeo } from './on-page-audit.js';
import { inspectRedirectChain } from './redirect-diagnostics.js';

export const SEARCH_CONSOLE_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
export const SEARCH_CONSOLE_WRITE_SCOPE = 'https://www.googleapis.com/auth/webmasters';

function cleanHost(value) {
  return String(value || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

function parseBlog(blog) {
  try {
    const url = new URL(blog.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return { url, host: cleanHost(url.hostname) };
  } catch {
    return null;
  }
}

function siteMatchesBlog(siteUrl, blogHost) {
  if (siteUrl.startsWith('sc-domain:')) {
    return cleanHost(siteUrl.slice('sc-domain:'.length)) === blogHost;
  }
  try {
    return cleanHost(new URL(siteUrl).hostname) === blogHost;
  } catch {
    return false;
  }
}

function chooseSite(sites, blogHost) {
  const matches = sites.filter(site => siteMatchesBlog(site.siteUrl, blogHost));
  if (!matches.length) return null;
  return matches.find(site => site.siteUrl.startsWith('sc-domain:')) || matches[0];
}

function statusOf(result = {}) {
  return {
    verdict: result.verdict || 'VERDICT_UNSPECIFIED',
    coverageState: result.coverageState || '',
    indexingState: result.indexingState || '',
    robotsTxtState: result.robotsTxtState || '',
    pageFetchState: result.pageFetchState || '',
    googleCanonical: result.googleCanonical || '',
    userCanonical: result.userCanonical || '',
    lastCrawlTime: result.lastCrawlTime || null,
    referringUrls: Array.isArray(result.referringUrls) ? result.referringUrls : [],
    sitemap: Array.isArray(result.sitemap) ? result.sitemap : []
  };
}

export function createSearchConsoleRouter({ currentUser, requireCsrf, authForUser, query, audit, syncBlog }) {
  const router = express.Router();

  async function requireScope(userId, write = false) {
    const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [userId]);
    const scopes = token.rows[0]?.scopes || [];
    const hasRead = scopes.includes(SEARCH_CONSOLE_SCOPE) || scopes.includes(SEARCH_CONSOLE_WRITE_SCOPE);
    const hasWrite = scopes.includes(SEARCH_CONSOLE_WRITE_SCOPE);
    if (!hasRead || (write && !hasWrite)) {
      const error = new Error(write ? 'search_console_write_scope_required' : 'search_console_scope_required');
      error.code = write ? 'SEARCH_CONSOLE_WRITE_SCOPE_REQUIRED' : 'SEARCH_CONSOLE_SCOPE_REQUIRED';
      throw error;
    }
    return authForUser(userId);
  }

  async function ownedBlog(userId, blogId) {
    const result = await query(
      `SELECT b.id,b.name,b.url,b.blogger_blog_id
       FROM blogs b
       JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
       WHERE b.id=$1 AND b.user_id=$2`,
      [blogId, userId]
    );
    return result.rows[0] || null;
  }

  async function accessibleSites(auth) {
    const api = google.searchconsole({ version: 'v1', auth });
    const response = await api.sites.list();
    return (response.data.siteEntry || []).map(site => ({
      siteUrl: site.siteUrl,
      permissionLevel: site.permissionLevel
    }));
  }

  router.get('/integrations/search-console/status', currentUser, async (req, res, next) => {
    try {
      const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
      const scopes = token.rows[0]?.scopes || [];
      const connected = scopes.includes(SEARCH_CONSOLE_SCOPE) ||
        scopes.includes(SEARCH_CONSOLE_WRITE_SCOPE);
      const canSubmitSitemap = scopes.includes(SEARCH_CONSOLE_WRITE_SCOPE);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ connected, canSubmitSitemap, scope: SEARCH_CONSOLE_SCOPE });
    } catch (error) { next(error); }
  });

  router.get('/integrations/search-console/sites', currentUser, async (req, res, next) => {
    try {
      const auth = await requireScope(req.user.id);
      const sites = await accessibleSites(auth);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ sites });
    } catch (error) {
      if (error.code === 'SEARCH_CONSOLE_SCOPE_REQUIRED') {
        return res.status(403).json({ error: 'search_console_scope_required' });
      }
      next(error);
    }
  });

  router.get('/integrations/search-console/blogs', currentUser, async (req, res, next) => {
    try {
      const result = await query(
        `SELECT b.id,b.name,b.url FROM blogs b
         JOIN editorial_selected_blogs selected ON selected.user_id=b.user_id AND selected.blog_id=b.id
         WHERE b.user_id=$1 ORDER BY b.name`,
        [req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ blogs: result.rows });
    } catch (error) { next(error); }
  });

  router.post('/integrations/search-console/on-page-audit', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      const catalog = await query(
        `SELECT id,title,url,content_html,content_text,'article' AS content_type
         FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
         UNION ALL
         SELECT id,title,url,content_html,content_text,'page' AS content_type
         FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'`,
        [req.user.id,blogId]
      );
      const report = analyzeOnPageSeo(catalog.rows,blog.url);
      const saved = await query(
        `INSERT INTO on_page_audit_runs(user_id,blog_id,report)
         VALUES($1,$2,$3::jsonb) RETURNING id,created_at`,
        [req.user.id,blogId,JSON.stringify(report)]
      );
      await query(
        `DELETE FROM on_page_audit_runs
         WHERE user_id=$1 AND blog_id=$2
           AND id NOT IN (
             SELECT id FROM on_page_audit_runs
             WHERE user_id=$1 AND blog_id=$2
             ORDER BY id DESC LIMIT 10
           )`,
        [req.user.id,blogId]
      );
      await audit(req.user.id,'on_page_seo_audit_completed',{
        blogId,runId:saved.rows[0].id,checked:report.checked,articles:report.articles,pages:report.pages,issueCount:report.issueCount
      });
      res.setHeader('Cache-Control','no-store');
      return res.json({blog:{id:blog.id,name:blog.name,url:blog.url},runId:saved.rows[0].id,createdAt:saved.rows[0].created_at,...report});
    } catch(error){next(error);}
  });

  router.get('/integrations/search-console/on-page-audit/latest', currentUser, async (req,res,next)=>{
    try{
      const blogId=String(req.query.blogId||'');
      if(!/^[1-9]\d*$/.test(blogId))return res.status(400).json({error:'invalid_blog_id'});
      const blog=await ownedBlog(req.user.id,blogId);
      if(!blog)return res.status(404).json({error:'blog_not_found'});
      const saved=await query(
        `SELECT id,report,created_at FROM on_page_audit_runs
         WHERE user_id=$1 AND blog_id=$2 ORDER BY id DESC LIMIT 1`,
        [req.user.id,blogId]
      );
      res.setHeader('Cache-Control','no-store');
      return res.json({blog:{id:blog.id,name:blog.name},run:saved.rows[0]||null});
    }catch(error){next(error);}
  });

  router.post('/integrations/search-console/resync-blog', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      if (typeof syncBlog !== 'function' || !blog.blogger_blog_id) {
        return res.status(503).json({ error: 'blogger_catalog_sync_unavailable' });
      }
      const result = await syncBlog(req.user.id, blog.blogger_blog_id);
      const syncDetails = Array.isArray(result.results) ? result.results[0] : result;
      const syncStatus = syncDetails?.status || 'completed';
      await audit(req.user.id, 'search_console_blog_catalog_refreshed', {
        blogId, bloggerBlogId: String(blog.blogger_blog_id),
        postsSeen: syncDetails?.posts_seen || 0, pagesSeen: syncDetails?.pages_seen || 0,
        status: syncStatus
      });
      if (syncStatus === 'error') {
        return res.status(502).json({ error: 'blogger_catalog_sync_failed', detail: syncDetails.error || 'sync_failed' });
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, blog: { id: blog.id, name: blog.name }, result, syncDetails });
    } catch (error) { next(error); }
  });

  router.post('/integrations/search-console/inspect', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) {
        return res.status(400).json({ error: 'invalid_blog_id' });
      }
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      const parsedBlog = parseBlog(blog);
      if (!parsedBlog) return res.status(400).json({ error: 'invalid_blog_url' });

      const auth = await requireScope(req.user.id);
      const sites = await accessibleSites(auth);
      const matchedSite = chooseSite(sites, parsedBlog.host);
      if (!matchedSite) {
        return res.status(409).json({
          error: 'search_console_property_missing',
          blog: { id: blog.id, name: blog.name, url: blog.url },
          availableSites: sites
        });
      }

      const [counts, catalog] = await Promise.all([
        query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE content_type='article')::int AS articles,
                  COUNT(*) FILTER (WHERE content_type='page')::int AS pages
           FROM (
             SELECT url, 'article' AS content_type FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
             UNION ALL
             SELECT url, 'page' AS content_type FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
           ) inventory`,
          [req.user.id, blogId]
        ),
        query(
          `SELECT title,url,updated_at,content_type FROM (
             SELECT title,url,updated_at,'article' AS content_type FROM posts WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
             UNION ALL
             SELECT title,url,updated_at,'page' AS content_type FROM pages WHERE user_id=$1 AND blog_id=$2 AND availability_status='available'
           ) inventory
           ORDER BY updated_at DESC NULLS LAST, url
           LIMIT $3 OFFSET $4`,
          [req.user.id, blogId,
            Math.min(50, Math.max(1, Number.parseInt(req.body?.maxUrls, 10) || 25)),
            Math.max(0, Number.parseInt(req.body?.offset, 10) || 0)]
        )
      ]);
      const inventory = counts.rows[0] || { total: 0, articles: 0, pages: 0 };
      const total = Number(inventory.total || 0);
      const selected = catalog.rows;
      const offset = Math.max(0, Number.parseInt(req.body?.offset, 10) || 0);
      if (!total || !selected.length) {
        return res.status(409).json({ error: 'no_published_urls_for_blog' });
      }

      const api = google.searchconsole({ version: 'v1', auth });
      const results = [];
      for (const item of selected) {
        try {
          let candidateUrl;
          try { candidateUrl = new URL(String(item.url || '')); } catch {}
          if (!candidateUrl || !['http:', 'https:'].includes(candidateUrl.protocol)) {
            const code='invalid_catalog_url';
            await query(
              `INSERT INTO search_console_inspections(user_id,blog_id,url,site_url,inspection_error,inspected_at)
               VALUES($1,$2,$3,$4,$5,now())
               ON CONFLICT(blog_id,url) DO UPDATE SET user_id=EXCLUDED.user_id,
                 site_url=EXCLUDED.site_url,inspection_error=EXCLUDED.inspection_error,inspected_at=now()`,
              [req.user.id,blogId,String(item.url||''),matchedSite.siteUrl,code]
            );
            results.push({ url: item.url || '', title: item.title, contentType: item.content_type, error: code });
            continue;
          }
          if (cleanHost(candidateUrl.hostname) !== parsedBlog.host) {
            const code='catalog_url_domain_mismatch';
            await query(
              `INSERT INTO search_console_inspections(user_id,blog_id,url,site_url,inspection_error,inspected_at)
               VALUES($1,$2,$3,$4,$5,now())
               ON CONFLICT(blog_id,url) DO UPDATE SET user_id=EXCLUDED.user_id,
                 site_url=EXCLUDED.site_url,inspection_error=EXCLUDED.inspection_error,inspected_at=now()`,
              [req.user.id,blogId,item.url,matchedSite.siteUrl,code]
            );
            results.push({ url: item.url, title: item.title, contentType: item.content_type, error: code });
            continue;
          }
          const response = await api.urlInspection.index.inspect({
            requestBody: {
              inspectionUrl: item.url,
              siteUrl: matchedSite.siteUrl,
              languageCode: 'pt-BR'
            }
          });
          const inspection = response.data.inspectionResult || {};
          const indexStatus = statusOf(inspection.indexStatusResult || {});
          await query(
            `INSERT INTO search_console_inspections
              (user_id,blog_id,url,site_url,verdict,coverage_state,indexing_state,robots_txt_state,
               page_fetch_state,google_canonical,user_canonical,last_crawl_time,referring_urls,sitemap,raw_result,inspected_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,now())
             ON CONFLICT(blog_id,url) DO UPDATE SET
               user_id=EXCLUDED.user_id,site_url=EXCLUDED.site_url,verdict=EXCLUDED.verdict,
               coverage_state=EXCLUDED.coverage_state,indexing_state=EXCLUDED.indexing_state,
               robots_txt_state=EXCLUDED.robots_txt_state,page_fetch_state=EXCLUDED.page_fetch_state,
               google_canonical=EXCLUDED.google_canonical,user_canonical=EXCLUDED.user_canonical,
               last_crawl_time=EXCLUDED.last_crawl_time,referring_urls=EXCLUDED.referring_urls,
               sitemap=EXCLUDED.sitemap,raw_result=EXCLUDED.raw_result,inspection_error=NULL,inspected_at=now()`,
            [req.user.id, blogId, item.url, matchedSite.siteUrl, indexStatus.verdict,
              indexStatus.coverageState, indexStatus.indexingState, indexStatus.robotsTxtState,
              indexStatus.pageFetchState, indexStatus.googleCanonical, indexStatus.userCanonical,
              indexStatus.lastCrawlTime, JSON.stringify(indexStatus.referringUrls),
              JSON.stringify(indexStatus.sitemap), JSON.stringify(inspection)]
          );
          results.push({ url: item.url, title: item.title, contentType: item.content_type, ...indexStatus, error: null });
        } catch (error) {
          const code=String(error.code || 'inspection_failed').slice(0,120);
          try {
            await query(
              `INSERT INTO search_console_inspections(user_id,blog_id,url,site_url,inspection_error,inspected_at)
               VALUES($1,$2,$3,$4,$5,now())
               ON CONFLICT(blog_id,url) DO UPDATE SET user_id=EXCLUDED.user_id,
                 site_url=EXCLUDED.site_url,inspection_error=EXCLUDED.inspection_error,inspected_at=now()`,
              [req.user.id,blogId,String(item.url||''),matchedSite.siteUrl,code]
            );
          } catch (persistError) {
            console.error('[search-console-inspection-error-persist]', persistError.code || 'database_error');
          }
          results.push({ url: item.url, title: item.title, error: code });
        }
      }
      await audit(req.user.id, 'search_console_url_inspection_batch', {
        blogId, siteUrl: matchedSite.siteUrl, inspected: results.length,
        succeeded: results.filter(item => !item.error).length
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        inspectedAt: new Date().toISOString(),
        blog: { id: blog.id, name: blog.name, url: blog.url },
        siteUrl: matchedSite.siteUrl,
        offset,
        total,
        articles: Number(inventory.articles || 0),
        pages: Number(inventory.pages || 0),
        inspected: results.length,
        nextOffset: offset + results.length < total ? offset + results.length : null,
        hasMore: offset + results.length < total,
        results
      });
    } catch (error) {
      if (error.code === 'SEARCH_CONSOLE_SCOPE_REQUIRED') {
        return res.status(403).json({ error: 'search_console_scope_required' });
      }
      next(error);
    }
  });

  router.get('/integrations/search-console/inspections', currentUser, async (req, res, next) => {
    try {
      const blogId = String(req.query.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      const result = await query(
        `SELECT i.url,i.site_url,i.verdict,i.coverage_state,i.indexing_state,i.robots_txt_state,
                i.page_fetch_state,i.google_canonical,i.user_canonical,i.last_crawl_time,
                i.inspection_error,i.inspected_at,d.classification AS redirect_classification,
                d.status_code AS redirect_status_code,d.final_url AS redirect_final_url,
                d.chain AS redirect_chain,d.checked_at AS redirect_checked_at
         FROM search_console_inspections i
         LEFT JOIN search_console_redirect_diagnostics d
           ON d.blog_id=i.blog_id AND d.url=i.url AND d.user_id=i.user_id
         WHERE i.user_id=$1 AND i.blog_id=$2
         ORDER BY i.inspected_at DESC,i.url`,
        [req.user.id, blogId]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ inspections: result.rows });
    } catch (error) { next(error); }
  });

  router.post('/integrations/search-console/redirect-diagnostics', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      const parsedBlog = parseBlog(blog);
      if (!parsedBlog) return res.status(400).json({ error: 'invalid_blog_url' });
      const stored = await query(
        `SELECT url,coverage_state,page_fetch_state,inspected_at
         FROM search_console_inspections
         WHERE user_id=$1 AND blog_id=$2
           AND (LOWER(COALESCE(coverage_state,'')) LIKE '%redirect%'
             OR LOWER(COALESCE(page_fetch_state,'')) LIKE '%redirect%')
         ORDER BY inspected_at DESC,url
         LIMIT 50`,
        [req.user.id, blogId]
      );
      const results = [];
      for (let offset = 0; offset < stored.rows.length; offset += 4) {
        const batch = stored.rows.slice(offset, offset + 4);
        const checked = await Promise.all(batch.map(async item => ({
          ...await inspectRedirectChain(item.url, parsedBlog.host),
          coverageState: item.coverage_state || '',
          pageFetchState: item.page_fetch_state || '',
          inspectedAt: item.inspected_at || null
        })));
        for (const item of checked) {
          await query(
            `INSERT INTO search_console_redirect_diagnostics
              (user_id,blog_id,url,classification,status_code,final_url,chain,checked_at)
             VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,now())
             ON CONFLICT(blog_id,url) DO UPDATE SET
               user_id=EXCLUDED.user_id,classification=EXCLUDED.classification,
               status_code=EXCLUDED.status_code,final_url=EXCLUDED.final_url,
               chain=EXCLUDED.chain,checked_at=now()`,
            [req.user.id,blogId,item.url,item.classification,
              Number.isInteger(item.status) ? item.status : null,item.finalUrl,
              JSON.stringify(item.chain || [])]
          );
        }
        results.push(...checked);
      }
      await audit(req.user.id, 'search_console_redirect_diagnostics_completed', {
        blogId, checked: results.length,
        classifications: results.reduce((counts, item) => {
          counts[item.classification] = (counts[item.classification] || 0) + 1;
          return counts;
        }, {})
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        blog: { id: blog.id, name: blog.name, url: blog.url },
        checked: results.length,
        results,
        note: 'Diagnóstico somente leitura. Nenhum redirecionamento, artigo ou página foi alterado.'
      });
    } catch (error) { next(error); }
  });

  router.post('/integrations/search-console/sitemaps/submit', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const blogId = String(req.body?.blogId || '');
      if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'invalid_blog_id' });
      const blog = await ownedBlog(req.user.id, blogId);
      if (!blog) return res.status(404).json({ error: 'blog_not_found' });
      const parsedBlog = parseBlog(blog);
      if (!parsedBlog) return res.status(400).json({ error: 'invalid_blog_url' });
      const auth = await requireScope(req.user.id, true);
      const sites = await accessibleSites(auth);
      const matchedSite = chooseSite(sites, parsedBlog.host);
      if (!matchedSite) return res.status(409).json({ error: 'search_console_property_missing' });
      const sitemapUrl = new URL('/sitemap.xml', parsedBlog.url).toString();
      const api = google.searchconsole({ version: 'v1', auth });
      await api.sitemaps.submit({ siteUrl: matchedSite.siteUrl, feedpath: sitemapUrl });
      await audit(req.user.id, 'search_console_sitemap_submitted', {
        blogId, siteUrl: matchedSite.siteUrl, sitemapUrl
      });
      return res.json({ submitted: true, siteUrl: matchedSite.siteUrl, sitemapUrl });
    } catch (error) {
      if (error.code === 'SEARCH_CONSOLE_SCOPE_REQUIRED') {
        return res.status(403).json({ error: 'search_console_scope_required' });
      }
      if (error.code === 'SEARCH_CONSOLE_WRITE_SCOPE_REQUIRED') {
        return res.status(403).json({ error: 'search_console_write_scope_required' });
      }
      next(error);
    }
  });

  return router;
}
