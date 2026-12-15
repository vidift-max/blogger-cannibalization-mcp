import express from 'express';
import { google } from 'googleapis';
import { ZipArchive } from 'archiver';
import { PassThrough, Transform } from 'node:stream';
import { finished } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { hasBloggerReadScope } from './blogger-oauth-scopes.js';
import { inspectBloggerBlogInventory } from './blogger-inventory.js';

export function createBloggerBackupCoverageRouter({
  currentUser, query, authForUser, listBlogs, now = Date.now
}) {
  const router = express.Router();
  const lastAttempt = new Map();
  const lastExportAttempt = new Map();
  const exportsInProgress = new Set();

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


  router.get('/integrations/blogger/backup-export', currentUser, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Pragma', 'no-cache');
    let archive;
    let exportUserId;
    let exportLockAcquired = false;
    let exportSucceeded = false;
    try {
      const userId = String(req.user.id);
      exportUserId = userId;
      const token = await query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [req.user.id]);
      const scopes = Array.isArray(token.rows[0]?.scopes) ? token.rows[0].scopes : [];
      if (!hasBloggerReadScope(scopes)) {
        return res.status(403).json({ error: 'blogger_readonly_scope_required' });
      }

      if (exportsInProgress.has(userId)) {
        res.setHeader('Retry-After', '60');
        return res.status(409).json({ error: 'blogger_backup_already_in_progress' });
      }
      exportsInProgress.add(userId);
      exportLockAcquired = true;
      const currentTime = now();
      const previous = lastExportAttempt.get(userId);
      if (previous !== undefined && currentTime - previous < 30 * 60 * 1000) {
        res.setHeader('Retry-After', String(Math.ceil((30 * 60 * 1000 - (currentTime - previous)) / 1000)));
        return res.status(429).json({ error: 'blogger_backup_rate_limited' });
      }
      if (lastExportAttempt.size >= 5000) {
        for (const [key, timestamp] of lastExportAttempt) {
          if (currentTime - timestamp >= 30 * 60 * 1000) lastExportAttempt.delete(key);
        }
      }
      if (lastExportAttempt.size >= 5000) {
        return res.status(503).json({ error: 'blogger_backup_capacity_reached' });
      }

      const auth = await authForUser(req.user.id);
      const blogs = await listBlogs(auth);
      if (!blogs.length) return res.status(409).json({ error: 'blogger_account_has_no_blogs' });
      lastExportAttempt.set(userId, currentTime);
      if (blogs.length > 12) {
        return res.status(413).json({ error: 'blogger_backup_blog_limit', limit: 12 });
      }
      const api = google.blogger({ version: 'v3', auth });
      const archiveLimit = 128 * 1024 * 1024;
      const exportStartedAt = now();
      let uncompressedBytes = 0;
      let archiveBytes = 0;
      const manifestBlogs = [];
      archive = new ZipArchive({ zlib: { level: 1 } });
      const limiter = new Transform({
        transform(chunk, _encoding, callback) {
          archiveBytes += chunk.length;
          if (archiveBytes > archiveLimit) return callback(new Error('blogger_backup_archive_limit'));
          callback(null, chunk);
        }
      });
      archive.on('warning', error => {
        if (error.code !== 'ENOENT') archive.destroy(error);
      });
      archive.on('error', error => {
        if (!res.destroyed) res.destroy(error);
      });
      limiter.on('error', error => {
        if (archive) archive.abort();
        if (!res.destroyed) res.destroy(error);
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="blogger-content-backup.zip"');
      const onClientClose = () => { if (!res.writableEnded && archive) archive.abort(); };
      res.once('close', onClientClose);
      archive.pipe(limiter).pipe(res);

      const writeChunk = async (stream, chunk) => {
        if (stream.destroyed) throw new Error('blogger_backup_stream_closed');
        if (stream.write(chunk)) return;
        await new Promise((resolve, reject) => {
          const cleanup = () => {
            stream.off('drain', onDrain);
            stream.off('error', onError);
            stream.off('close', onClose);
          };
          const onDrain = () => { cleanup(); resolve(); };
          const onError = error => { cleanup(); reject(error); };
          const onClose = () => { cleanup(); reject(new Error('blogger_backup_stream_closed')); };
          stream.once('drain', onDrain);
          stream.once('error', onError);
          stream.once('close', onClose);
        });
      };

      const addJsonlEntry = async (name, produce) => {
        const stream = new PassThrough({ highWaterMark: 32 * 1024 });
        stream.on('error', () => {});
        archive.append(stream, { name });
        const hash = createHash('sha256');
        let count = 0;
        let bytes = 0;
        try {
          await produce(async value => {
            const line = JSON.stringify(value) + '\n';
            const size = Buffer.byteLength(line);
            if (size > 10 * 1024 * 1024) throw new Error('blogger_backup_document_size_limit');
            bytes += size;
            uncompressedBytes += size;
            if (uncompressedBytes > archiveLimit) throw new Error('blogger_backup_size_limit');
            hash.update(line);
            await writeChunk(stream, line);
            count += 1;
          });
          stream.end();
          return { count, bytes, sha256: hash.digest('hex') };
        } catch (error) {
          stream.destroy(error);
          throw error;
        }
      };

      for (let index = 0; index < blogs.length; index += 1) {
        if (now() - exportStartedAt > 15 * 60 * 1000) throw new Error('blogger_backup_time_limit');
        if (res.destroyed) throw new Error('blogger_backup_client_disconnected');
        const blog = blogs[index];
        const blogId = String(blog.blogger_blog_id || '');
        if (!/^\d+$/.test(blogId)) throw new Error('blogger_backup_invalid_blog_id');
        const prefix = 'blogs/' + String(index + 1).padStart(2, '0') + '-' + blogId;
        const seenPosts = new Set();
        let totalApiPages = 0;
        let totalDocuments = 0;
        const statuses = { LIVE: 0, DRAFT: 0, SCHEDULED: 0 };
        const articles = await addJsonlEntry(prefix + '/articles.jsonl', async write => {
          for (const status of ['live', 'draft', 'scheduled']) {
            let pageToken;
            const seenTokens = new Set();
            let pagesFetched = 0;
            do {
              if (now() - exportStartedAt > 15 * 60 * 1000) throw new Error('blogger_backup_time_limit');
              if (pagesFetched >= 100 || totalApiPages >= 100) throw new Error('blogger_backup_article_pagination_limit');
              const response = await api.posts.list({
                blogId,
                status,
                view: 'ADMIN',
                fetchBodies: true,
                maxResults: 100,
                timeout: 10000,
                ...(pageToken ? { pageToken } : {})
              });
              totalApiPages += 1;
              for (const post of response.data.items || []) {
                const id = String(post.id || '');
                if (!id || seenPosts.has(id)) continue;
                seenPosts.add(id);
                totalDocuments += 1;
                if (totalDocuments > 20000) throw new Error('blogger_backup_document_limit');
                const item = { ...post, status: String(post.status || status).toUpperCase() };
                if (!Object.prototype.hasOwnProperty.call(statuses, item.status)) statuses[item.status] = 0;
                statuses[item.status] += 1;
                await write(item);
              }
              pageToken = response.data.nextPageToken ? String(response.data.nextPageToken) : null;
              pagesFetched += 1;
              if (pageToken && seenTokens.has(pageToken)) throw new Error('blogger_backup_article_pagination_cycle');
              if (pageToken) seenTokens.add(pageToken);
            } while (pageToken);
          }
        });
        const seenPages = new Set();
        const pages = await addJsonlEntry(prefix + '/pages.jsonl', async write => {
          let pageToken;
          const seenTokens = new Set();
          let pagesFetched = 0;
          do {
            if (now() - exportStartedAt > 15 * 60 * 1000) throw new Error('blogger_backup_time_limit');
            if (pagesFetched >= 100 || totalApiPages >= 100) throw new Error('blogger_backup_page_pagination_limit');
            const response = await api.pages.list({
              blogId,
              fetchBodies: true,
              maxResults: 100,
              timeout: 10000,
              ...(pageToken ? { pageToken } : {})
            });
            totalApiPages += 1;
            for (const page of response.data.items || []) {
              const id = String(page.id || '');
              if (!id || seenPages.has(id)) continue;
              seenPages.add(id);
              totalDocuments += 1;
              if (totalDocuments > 20000) throw new Error('blogger_backup_document_limit');
              await write(page);
            }
            pageToken = response.data.nextPageToken ? String(response.data.nextPageToken) : null;
            pagesFetched += 1;
            if (pageToken && seenTokens.has(pageToken)) throw new Error('blogger_backup_page_pagination_cycle');
            if (pageToken) seenTokens.add(pageToken);
          } while (pageToken);
        });
        manifestBlogs.push({
          bloggerBlogId: blogId,
          name: String(blog.name || 'Blog sem nome'),
          url: String(blog.url || ''),
          complete: true,
          articles: articles.count,
          articleStatuses: statuses,
          pages: pages.count,
          files: {
            articles: { path: prefix + '/articles.jsonl', bytes: articles.bytes, sha256: articles.sha256 },
            pages: { path: prefix + '/pages.jsonl', bytes: pages.bytes, sha256: pages.sha256 }
          }
        });
      }

      const manifest = {
        format: 'blogger-content-export',
        version: 1,
        source: 'Blogger API v3',
        createdAt: new Date(currentTime).toISOString(),
        complete: manifestBlogs.length === blogs.length && manifestBlogs.every(blog => blog.complete),
        blogCount: manifestBlogs.length,
        totalArticles: manifestBlogs.reduce((sum, blog) => sum + blog.articles, 0),
        totalPages: manifestBlogs.reduce((sum, blog) => sum + blog.pages, 0),
        blogs: manifestBlogs,
        note: 'Exportação somente leitura. Inclui artigos publicados, rascunhos, programados e páginas. Não inclui XML do tema, Gadgets, configurações nativas nem tokens OAuth.'
      };
      const manifestText = JSON.stringify(manifest, null, 2);
      if (uncompressedBytes + Buffer.byteLength(manifestText) > archiveLimit) throw new Error('blogger_backup_size_limit');
      if (now() - exportStartedAt > 15 * 60 * 1000) throw new Error('blogger_backup_time_limit');
      archive.append(manifestText, { name: 'manifest.json' });
      const archiveDone = archive.finalize();
      await archiveDone;
      await finished(res);
      res.off('close', onClientClose);
      exportSucceeded = true;
    } catch (error) {
      if (archive) archive.abort();
      if (!exportSucceeded && exportUserId) lastExportAttempt.delete(exportUserId);
      if (!res.headersSent && !res.destroyed) {
        const code = ['blogger_backup_size_limit', 'blogger_backup_archive_limit'].includes(error.message) ? 413 : 502;
        return res.status(code).json({
          error: error.message.startsWith('blogger_backup_') ? error.message : 'blogger_backup_export_failed',
          complete: false
        });
      }
      if (!res.destroyed) res.destroy(error);
    } finally {
      if (exportLockAcquired && exportUserId) exportsInProgress.delete(exportUserId);
    }
  });

  return router;
}
