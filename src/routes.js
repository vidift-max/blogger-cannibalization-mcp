import express from 'express';
import archiver from 'archiver';
import { google } from 'googleapis';
import { createZipImportRouter } from './zip-import.js';
import { createCorrectionBatchesRouter } from './correction-batches.js';
import { pool, query } from './db.js';
import {
  encryptSecret,
  decryptSecret,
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
  getBlog,
  getPost,
  updatePost,
  getPage,
  updatePage
} from './blogger.js';
import { analyzePosts } from './analysis.js';
import { countChangedSections } from './diff-count.js';
import { classifyInterruptedProposal } from './proposal-recovery.js';

export const router = express.Router();

const SESSION_MS = 14 * 24 * 60 * 60 * 1000;

const cookieOptions = {
  httpOnly: true,
  secure: process.env.COOKIE_SECURE === 'true',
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

async function updateCorrectionBatchItemsForProposal(proposalId, status) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const changed = await client.query(
      `UPDATE correction_batch_items
       SET status=$2, updated_at=NOW()
       WHERE proposal_id=$1
       RETURNING batch_id`,
      [proposalId, status]
    );
    const batchIds = [...new Set(changed.rows.map(row => row.batch_id))];
    for (const batchId of batchIds) {
      await client.query(
        `UPDATE correction_batches
         SET total_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=$1),
             pending_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=$1 AND status='pending'),
             approved_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=$1 AND status='approved'),
             published_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=$1 AND status='published'),
             rejected_items=(SELECT COUNT(*) FROM correction_batch_items WHERE batch_id=$1 AND status='rejected'),
             updated_at=NOW()
         WHERE id=$1`,
        [batchId]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}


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


router.get('/auth/google', (req, res) => {
  const nonce = randomToken();

  res.cookie(
    'oauth_nonce',
    nonce,
    {
      ...cookieOptions,
      maxAge: 10 * 60 * 1000
    }
  );

  const c = oauthClient();

  res.redirect(
    c.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'openid',
        'email',
        'profile',
        BLOGGER_SCOPE
      ],
      state: nonce
    })
  );
});


router.get('/oauth/google/callback', async (req, res, next) => {
  try {
    const { code, state } = req.query;
    const expected = req.cookies?.oauth_nonce;

    res.clearCookie(
      'oauth_nonce',
      { path: '/' }
    );

    if (
      !expected ||
      !state ||
      !safeEqual(expected, state) ||
      typeof code !== 'string'
    ) {
      return res
        .status(400)
        .send('Autorização Google inválida. Tente conectar novamente.');
    }

    const c = oauthClient();
    const { tokens } = await c.getToken(code);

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
        'SELECT encrypted_refresh_token FROM oauth_tokens WHERE user_id=$1',
        [uid]
      );

      const refresh =
        tokens.refresh_token
          ? encryptSecret(tokens.refresh_token)
          : prior.rows[0]?.encrypted_refresh_token;

      if (!refresh) {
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


router.get('/blogs', currentUser, async (req, res, next) => {
  try {
    const auth = await authForUser(req.user.id);
    const blogs = await listBlogs(auth);
    const saved = [];

    for (const b of blogs) {
      const r = await query(
        `INSERT INTO blogs(
          user_id,
          blogger_blog_id,
          name,
          url
        )
        VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id,blogger_blog_id)
        DO UPDATE SET
          name=EXCLUDED.name,
          url=EXCLUDED.url
        RETURNING id,blogger_blog_id,name,url`,
        [
          req.user.id,
          b.blogger_blog_id,
          b.name,
          b.url
        ]
      );

      saved.push(r.rows[0]);
    }

    res.json({ blogs: saved });
  } catch (e) {
    next(e);
  }
});


/*
 * Perfil do blog: somente campos realmente expostos pela API oficial.
 * Tema, gadgets e controles administrativos não são simulados.
 */
router.get('/blogs/:blogId/overview', currentUser, async (req, res, next) => {
  try {
    const owned = await query(
      'SELECT blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2',
      [req.params.blogId, req.user.id]
    );
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const auth = await authForUser(req.user.id);
    const profile = await getBlog(auth, owned.rows[0].blogger_blog_id);
    await audit(req.user.id, 'blog_profile_inspected', {
      blogId: String(req.params.blogId),
      fields: ['name', 'description', 'url', 'locale', 'timeZone', 'updated', 'postsTotal', 'pagesTotal']
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ profile });
  } catch (e) {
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
        `SELECT blogger_blog_id, name, url
         FROM blogs
         WHERE id=$1 AND user_id=$2`,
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

      const [postRows, pageRows] = await Promise.all([
        query(
          `SELECT blogger_post_id,title,url,content_html,updated_at,labels
           FROM posts
           WHERE blog_id=$1 AND user_id=$2 AND is_deleted=FALSE
           ORDER BY updated_at DESC NULLS LAST, id DESC`,
          [req.params.blogId, req.user.id]
        ),
        query(
          `SELECT blogger_page_id,title,url,content_html,updated_at
           FROM blogger_pages
           WHERE blog_id=$1 AND user_id=$2 AND is_deleted=FALSE
           ORDER BY updated_at DESC NULLS LAST, id DESC`,
          [req.params.blogId, req.user.id]
        )
      ]);
      const posts = postRows.rows.map(row => ({ type:'article', ...row }));
      const pages = pageRows.rows.map(row => ({ type:'page', ...row }));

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
         WHERE id=$1 AND user_id=$2`,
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

      const client = await pool.connect();
      const lockKey = `blogger-blog:${req.user.id}:${owned.rows[0].id}`;
      let lockAcquired = false;
      let posts = [];
      let pages = [];

      try {
        await client.query(
          'SELECT pg_advisory_lock(hashtextextended($1, 0))',
          [lockKey]
        );
        lockAcquired = true;

        // Fetch both complete remote snapshots while holding the shared blog lock.
        // No local snapshot is changed unless both Blogger listings succeed.
        const auth = await authForUser(req.user.id);
        [posts, pages] = await Promise.all([
          listPosts(auth, owned.rows[0].blogger_blog_id),
          listPages(auth, owned.rows[0].blogger_blog_id)
        ]);

        await client.query('BEGIN');

        // Tombstone absent remote rows; preserve all rows and proposal backups.
        await client.query(
          `UPDATE posts
           SET is_deleted=TRUE
           WHERE blog_id=$1 AND user_id=$2`,
          [owned.rows[0].id, req.user.id]
        );
        await client.query(
          `UPDATE blogger_pages
           SET is_deleted=TRUE
           WHERE blog_id=$1 AND user_id=$2`,
          [owned.rows[0].id, req.user.id]
        );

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
              updated_at=EXCLUDED.updated_at,
              is_deleted=FALSE`,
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

        for (const p of pages) {
          await client.query(
            `INSERT INTO blogger_pages(
              user_id,blog_id,blogger_page_id,title,url,content_html,updated_at
            )
            VALUES($1,$2,$3,$4,$5,$6,$7)
            ON CONFLICT(user_id,blog_id,blogger_page_id)
            DO UPDATE SET
              title=EXCLUDED.title,
              url=EXCLUDED.url,
              content_html=EXCLUDED.content_html,
              updated_at=EXCLUDED.updated_at,
              is_deleted=FALSE`,
            [
              req.user.id,
              owned.rows[0].id,
              p.blogger_page_id,
              p.title,
              p.url,
              p.content_html,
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
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally {
        if (lockAcquired) {
          try {
            await client.query(
              'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
              [lockKey]
            );
          } catch {}
        }
        client.release();
      }

      await audit(req.user.id, 'blog_synced', {
        blogId: owned.rows[0].id,
        posts: posts.length,
        pages: pages.length
      });

      res.json({
        synced: posts.length,
        posts: posts.length,
        pages: pages.length
      });
    } catch (e) {
      next(e);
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
         JOIN blogs b ON b.id=p.blog_id
         WHERE p.blog_id=$1
           AND p.user_id=$2
           AND b.user_id=$2
           AND p.is_deleted=FALSE`,
        [
          req.params.blogId,
          req.user.id
        ]
      );

      if (!r.rowCount) {
        const exists = await query(
          `SELECT 1
           FROM blogs
           WHERE id=$1 AND user_id=$2`,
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
              type: 'possivel_conflito',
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
           AND is_deleted=FALSE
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

      const archive = archiver('zip', {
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
 * Propostas de edição de páginas Blogger — backup antes de qualquer publicação.
 */
router.post('/pages/:pageId/proposals', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const { html, blogId } = req.body || {};
    if (typeof html !== 'string' || !html.trim() || html.length > 1000000 || !blogId) {
      return res.status(400).json({ error: 'invalid_page_proposal' });
    }
    const owned = await query('SELECT id,blogger_blog_id FROM blogs WHERE id=$1 AND user_id=$2', [blogId, req.user.id]);
    if (!owned.rowCount) return res.status(404).json({ error: 'blog_not_found' });
    const auth = await authForUser(req.user.id);
    const live = await getPage(auth, owned.rows[0].blogger_blog_id, req.params.pageId);
    const saved = await query(
      `INSERT INTO page_backups(user_id,blog_id,blogger_page_id,previous_html,proposed_html,base_updated_at)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status,created_at`,
      [req.user.id, owned.rows[0].id, String(req.params.pageId), live.content || '', html, live.updated || null]
    );
    await audit(req.user.id, 'page_proposal_created', { proposalId: saved.rows[0].id, blogId: owned.rows[0].id, bloggerPageId: String(req.params.pageId) });
    res.status(201).json({ proposal: saved.rows[0], message: 'Proposta de página salva com backup do conteúdo atual. Nada foi publicado.' });
  } catch (e) { next(e); }
});

router.get('/page-proposals', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT pb.id,pb.blog_id,pb.blogger_page_id,pb.status,pb.created_at,pb.applied_at,b.name AS blog_name
       FROM page_backups pb JOIN blogs b ON b.id=pb.blog_id
       WHERE pb.user_id=$1 AND b.user_id=$1 ORDER BY pb.id DESC LIMIT 100`,
      [req.user.id]
    );
    res.json({ proposals: result.rows });
  } catch (e) { next(e); }
});

router.get('/page-proposals/:id', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT pb.id,pb.blog_id,pb.blogger_page_id,pb.previous_html,pb.proposed_html,
              pb.status,pb.created_at,pb.base_updated_at,pb.applied_at,pb.restored_at,b.name AS blog_name
       FROM page_backups pb JOIN blogs b ON b.id=pb.blog_id
       WHERE pb.id=$1 AND pb.user_id=$2 AND b.user_id=$2`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'page_proposal_not_found' });
    res.json({ proposal: result.rows[0] });
  } catch (e) { next(e); }
});

router.post('/page-proposals/:id/reject', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = await query(
      `UPDATE page_backups pb SET status='rejected'
       FROM blogs b
       WHERE pb.id=$1 AND pb.blog_id=b.id AND pb.user_id=$2 AND b.user_id=$2
         AND pb.status='pending'
       RETURNING pb.id,pb.status`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(409).json({ error: 'page_proposal_not_pending_or_not_found' });
    await audit(req.user.id, 'page_proposal_rejected', { proposalId: result.rows[0].id });
    res.json({ ok: true, proposal: result.rows[0], message: 'Proposta rejeitada. Nenhuma alteração foi publicada.' });
  } catch (e) { next(e); }
});

router.post('/page-proposals/:id/approve', currentUser, requireCsrf, async (req, res, next) => {
  const lockClient = await pool.connect();
  let lockKey;
  let lockAcquired = false;
  try {
    const target = await lockClient.query(
      'SELECT blog_id FROM page_backups WHERE id=$1 AND user_id=$2',
      [req.params.id, req.user.id]
    );
    if (!target.rowCount) return res.status(404).json({ error: 'page_proposal_not_found' });
    lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
    await lockClient.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
    lockAcquired = true;
    const result = await query(
      `SELECT pb.*,b.blogger_blog_id FROM page_backups pb JOIN blogs b ON b.id=pb.blog_id
       WHERE pb.id=$1 AND pb.user_id=$2 AND b.user_id=$2`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'page_proposal_not_found' });
    const proposal = result.rows[0];
    if (proposal.status !== 'pending') return res.status(409).json({ error: 'page_proposal_not_pending' });
    const auth = await authForUser(req.user.id);
    const live = await getPage(auth, proposal.blogger_blog_id, proposal.blogger_page_id);
    const baseUpdatedAt = proposal.base_updated_at ? Date.parse(proposal.base_updated_at) : NaN;
    const liveUpdatedAt = live.updated ? Date.parse(live.updated) : NaN;
    if (!Number.isFinite(baseUpdatedAt) || !Number.isFinite(liveUpdatedAt)) {
      return res.status(409).json({ error: 'blogger_page_version_unavailable', message: 'Não foi possível confirmar a versão atual da página no Blogger. A publicação foi bloqueada por segurança.' });
    }
    if (liveUpdatedAt !== baseUpdatedAt) {
      return res.status(409).json({ error: 'blogger_page_changed', message: 'A página mudou no Blogger depois da criação da proposta. Gere uma nova proposta.' });
    }
    const claimed = await query(
      "UPDATE page_backups SET status='applying' WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id",
      [proposal.id, req.user.id]
    );
    if (!claimed.rowCount) return res.status(409).json({ error: 'page_proposal_not_pending' });
    let published;
    try {
      published = await updatePage(auth, proposal.blogger_blog_id, proposal.blogger_page_id, proposal.proposed_html);
    } catch (publishError) {
      // Blogger may have accepted the update before the transport failed.
      // Keep applying until the read-only recovery endpoint checks the live page.
      throw publishError;
    }
    const publishedUpdatedAt = published?.updated && Number.isFinite(Date.parse(published.updated))
      ? published.updated
      : null;
    await query(
      "UPDATE page_backups SET status='applied',applied_at=now(),applied_version_updated_at=$3 WHERE id=$1 AND user_id=$2 AND status='applying'",
      [proposal.id, req.user.id, publishedUpdatedAt]
    );
    await audit(req.user.id, 'page_proposal_applied', { proposalId: proposal.id, blogId: proposal.blog_id });
    res.json({ ok: true, backupId: proposal.id, message: 'Página atualizada no Blogger. O backup anterior foi preservado.' });
  } catch (e) { next(e); }
  finally {
    if (lockAcquired) {
      try { await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]); } catch {}
    }
    lockClient.release();
  }
});

router.post('/page-proposals/:id/restore', currentUser, requireCsrf, async (req, res, next) => {
  const lockClient = await pool.connect();
  let lockKey;
  let lockAcquired = false;
  try {
    const target = await lockClient.query(
      'SELECT blog_id FROM page_backups WHERE id=$1 AND user_id=$2',
      [req.params.id, req.user.id]
    );
    if (!target.rowCount) return res.status(404).json({ error: 'page_backup_not_found' });
    lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
    await lockClient.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
    lockAcquired = true;
    const result = await query(
      `SELECT pb.*,b.blogger_blog_id FROM page_backups pb JOIN blogs b ON b.id=pb.blog_id
       WHERE pb.id=$1 AND pb.user_id=$2 AND b.user_id=$2`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'page_backup_not_found' });
    const backup = result.rows[0];
    if (backup.status !== 'applied') return res.status(409).json({ error: 'page_backup_not_applied' });
    const auth = await authForUser(req.user.id);
    const live = await getPage(auth, backup.blogger_blog_id, backup.blogger_page_id);
    const appliedVersionUpdatedAt = backup.applied_version_updated_at
      ? Date.parse(backup.applied_version_updated_at)
      : NaN;
    const liveUpdatedAt = live.updated ? Date.parse(live.updated) : NaN;
    if (!Number.isFinite(appliedVersionUpdatedAt) || !Number.isFinite(liveUpdatedAt)) {
      return res.status(409).json({ error: 'blogger_page_version_unavailable', message: 'Não foi possível confirmar a versão exata publicada no Blogger. A restauração foi bloqueada por segurança.' });
    }
    if (liveUpdatedAt !== appliedVersionUpdatedAt) {
      return res.status(409).json({ error: 'blogger_page_changed', message: 'A página não está mais na mesma versão publicada por esta proposta. A restauração foi bloqueada para preservar alterações posteriores.' });
    }
    const claimed = await query(
      "UPDATE page_backups SET status='restoring' WHERE id=$1 AND user_id=$2 AND status='applied' RETURNING id",
      [backup.id, req.user.id]
    );
    if (!claimed.rowCount) return res.status(409).json({ error: 'page_backup_not_applied' });
    try {
      await updatePage(auth, backup.blogger_blog_id, backup.blogger_page_id, backup.previous_html);
    } catch (restoreError) {
      // Do not assume a failed response means the remote restore did not happen.
      throw restoreError;
    }
    await query("UPDATE page_backups SET status='restored',restored_at=now() WHERE id=$1 AND user_id=$2 AND status='restoring'", [backup.id, req.user.id]);
    await audit(req.user.id, 'page_proposal_restored', { proposalId: backup.id, blogId: backup.blog_id });
    res.json({ ok: true, backupId: backup.id, message: 'Backup restaurado no Blogger.' });
  } catch (e) { next(e); }
  finally {
    if (lockAcquired) {
      try { await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]); } catch {}
    }
    lockClient.release();
  }
});

/* Reconcile interrupted Blogger page writes without sending a write. */
router.post('/page-proposals/:id/recover', currentUser, requireCsrf, async (req, res, next) => {
  const client = await pool.connect();
  let lockKey;
  let lockAcquired = false;
  try {
    const target = await client.query(
      'SELECT blog_id FROM page_backups WHERE id=$1 AND user_id=$2',
      [req.params.id, req.user.id]
    );
    if (!target.rowCount) return res.status(404).json({ error: 'page_proposal_not_found' });
    lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
    lockAcquired = true;
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT pb.*, b.blogger_blog_id
       FROM page_backups pb JOIN blogs b ON b.id=pb.blog_id
       WHERE pb.id=$1 AND pb.user_id=$2 AND b.user_id=$2
       FOR UPDATE`,
      [req.params.id, req.user.id]
    );
    if (!selected.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'page_proposal_not_found' });
    }
    const row = selected.rows[0];
    const operation = row.status === 'recovery_required' ? row.interrupted_operation : row.status;
    if (!['applying', 'restoring'].includes(operation) || !['applying', 'restoring', 'recovery_required'].includes(row.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'page_proposal_not_interrupted' });
    }
    await client.query(
      "UPDATE page_backups SET status='recovery_required', interrupted_operation=$3 WHERE id=$1 AND user_id=$2",
      [row.id, req.user.id, operation]
    );
    await client.query('COMMIT');
    const auth = await authForUser(req.user.id);
    const live = await getPage(auth, row.blogger_blog_id, row.blogger_page_id);
    const decision = classifyInterruptedProposal({
      operation,
      liveContent: live.content || '',
      liveUpdatedAt: live.updated || null,
      previousHtml: row.previous_html,
      proposedHtml: row.proposed_html,
      baseUpdatedAt: row.base_updated_at,
      appliedVersionUpdatedAt: row.applied_version_updated_at
    });
    if (decision.outcome === 'conflict') {
      await audit(req.user.id, 'page_proposal_recovery_conflict', { proposalId: row.id, operation, reason: decision.reason });
      return res.status(409).json({ ok: false, status: 'recovery_required', reason: decision.reason, message: 'A versão da página no Blogger não corresponde com segurança ao histórico. Nenhuma alteração foi enviada; revise manualmente.' });
    }
    await client.query(
      `UPDATE page_backups SET status=$3, interrupted_operation=NULL,
       applied_at=CASE WHEN $3='applied' THEN COALESCE(applied_at,now()) ELSE applied_at END,
       applied_version_updated_at=CASE WHEN $3='applied' AND $4::timestamptz IS NOT NULL THEN $4 ELSE applied_version_updated_at END,
       restored_at=CASE WHEN $3='restored' THEN now() ELSE restored_at END
       WHERE id=$1 AND user_id=$2 AND status='recovery_required'`,
      [row.id, req.user.id, decision.outcome, decision.updatedAt || null]
    );
    await audit(req.user.id, 'page_proposal_recovery_completed', { proposalId: row.id, operation, outcome: decision.outcome });
    return res.json({ ok: true, status: decision.outcome, message: 'Estado da página verificado no Blogger. Nenhuma publicação foi enviada durante a recuperação.' });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch {}
    next(e);
  } finally {
    if (lockAcquired) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]); } catch {}
    }
    client.release();
  }
});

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
        `SELECT
          id,
          content_html,
          updated_at
         FROM posts
         WHERE id=$1
           AND user_id=$2
           AND is_deleted=FALSE`,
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

      const baseUpdatedAt = r.rows[0].updated_at ? Date.parse(r.rows[0].updated_at) : NaN;
      if (!Number.isFinite(baseUpdatedAt)) {
        return res.status(409).json({
          error: 'blogger_post_version_unavailable',
          message: 'Sincronize este artigo com o Blogger antes de criar uma proposta. A versão original precisa ser verificada.'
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
          base_updated_at
        )
        VALUES($1,$2,$3,$4,$5,$6)
        RETURNING
          id,
          status,
          created_at,
          change_count,
          base_updated_at`,
        [
          req.user.id,
          r.rows[0].id,
          previousHtml,
          html,
          changeCount,
          r.rows[0].updated_at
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
          pb.base_updated_at,
          pb.applied_at,
          p.title,
          p.url,
          p.is_deleted AS post_deleted
         FROM post_backups pb
         JOIN posts p
           ON p.id=pb.post_id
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

router.get('/proposals/:id', currentUser, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT pb.id,pb.post_id,pb.previous_html,pb.proposed_html,pb.status,
              pb.created_at,pb.base_updated_at,pb.applied_at,pb.restored_at,
              p.title,p.url,p.is_deleted AS post_deleted
       FROM post_backups pb
       JOIN posts p ON p.id=pb.post_id
       WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'proposal_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ proposal: result.rows[0] });
  } catch (e) { next(e); }
});

router.post('/proposals/:id/reject', currentUser, requireCsrf, async (req, res, next) => {
  try {
    const result = await query(
      `UPDATE post_backups pb
       SET status='rejected'
       FROM posts p
       WHERE pb.id=$1
         AND pb.post_id=p.id
         AND pb.user_id=$2
         AND p.user_id=$2
         AND pb.status='pending'
       RETURNING pb.id,pb.post_id`,
      [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(409).json({ error: 'proposal_not_pending_or_not_found' });
    await updateCorrectionBatchItemsForProposal(result.rows[0].id, 'rejected');
    await audit(req.user.id, 'proposal_rejected', {
      proposalId: result.rows[0].id,
      postId: result.rows[0].post_id
    });
    res.json({ ok: true, message: 'Proposta rejeitada. Nenhuma alteração foi enviada ao Blogger.' });
  } catch (e) { next(e); }
});

router.post(
  '/proposals/:id/approve',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    const client =
      await pool.connect();

    let row;
    let lockKey;
    let lockAcquired = false;

    try {
      const target = await client.query(
        `SELECT p.blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2`,
        [req.params.id, req.user.id]
      );

      if (!target.rowCount) {
        return res.status(404).json({ error: 'proposal_not_found' });
      }

      lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
      await client.query(
        'SELECT pg_advisory_lock(hashtextextended($1, 0))',
        [lockKey]
      );
      lockAcquired = true;

      await client.query(
        'BEGIN'
      );

      const p =
        await client.query(
          `SELECT
            pb.*,
            p.blogger_post_id,
            p.updated_at AS local_updated_at,
            b.blogger_blog_id
           FROM post_backups pb
           JOIN posts p
             ON p.id=pb.post_id
           JOIN blogs b
             ON b.id=p.blog_id
           WHERE pb.id=$1
             AND pb.user_id=$2
             AND p.user_id=$2
             AND b.user_id=$2
             AND p.is_deleted=FALSE
           FOR UPDATE`,
          [
            req.params.id,
            req.user.id
          ]
        );

      if (!p.rowCount) {
        await client.query(
          'ROLLBACK'
        );

        return res.status(404).json({
          error:
            'proposal_not_found'
        });
      }

      row =
        p.rows[0];

      if (
        row.status !== 'pending'
      ) {
        await client.query(
          'ROLLBACK'
        );

        return res.status(409).json({
          error:
            'proposal_not_pending'
        });
      }

      const claimed = await client.query(
        `UPDATE post_backups
         SET status='applying'
         WHERE id=$1
           AND user_id=$2
           AND status='pending'`,
        [row.id, req.user.id]
      );
      if (!claimed.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'proposal_not_pending' });
      }

      await client.query(
        'COMMIT'
      );

      let auth;
      let live;
      try {
        auth = await authForUser(req.user.id);
        live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      } catch (readError) {
        await query(
          `UPDATE post_backups SET status='pending'
           WHERE id=$1 AND user_id=$2 AND status='applying'`,
          [row.id, req.user.id]
        );
        throw readError;
      }

      const baseUpdatedAt = row.base_updated_at ? Date.parse(row.base_updated_at) : NaN;
      const liveUpdatedAt = live.updated ? Date.parse(live.updated) : NaN;
      if (!Number.isFinite(baseUpdatedAt) || !Number.isFinite(liveUpdatedAt)) {
        await query(
          `UPDATE post_backups SET status='pending'
           WHERE id=$1 AND user_id=$2 AND status='applying'`,
          [row.id, req.user.id]
        );
        return res.status(409).json({
          error: 'blogger_post_version_unavailable',
          message: 'Não foi possível verificar a versão-base do artigo. Sincronize novamente e crie uma nova proposta.'
        });
      }
      if (liveUpdatedAt !== baseUpdatedAt) {
        await query(
          `UPDATE post_backups SET status='pending'
           WHERE id=$1 AND user_id=$2 AND status='applying'`,
          [row.id, req.user.id]
        );
        return res.status(409).json({
          error: 'blogger_post_changed',
          message: 'O artigo mudou no Blogger desde a criação da proposta. Sincronize novamente e crie uma nova proposta.'
        });
      }

      let updatedPost;
      try {
        updatedPost = await updatePost(
          auth,
          row.blogger_blog_id,
          row.blogger_post_id,
          row.proposed_html
        );
      } catch (writeError) {
        // A transport error is ambiguous: Blogger may have accepted the write
        // before the connection failed. Keep the proposal in "applying" so the
        // read-only recovery flow can inspect Blogger before any retry.
        throw writeError;
      }

      await updateCorrectionBatchItemsForProposal(row.id, 'published');

      const appliedVersionUpdatedAt = updatedPost?.updated && Number.isFinite(Date.parse(updatedPost.updated))
        ? updatedPost.updated
        : null;
      await query(
        `UPDATE post_backups
         SET status='applied',
             applied_at=now(),
             applied_version_updated_at=$3
         WHERE id=$1
           AND user_id=$2
           AND status='applying'`,
        [
          row.id,
          req.user.id,
          appliedVersionUpdatedAt
        ]
      );

      await query(
        `UPDATE posts
         SET content_html=$1,
             content_text=$2,
             updated_at=$3
         WHERE id=$4
           AND user_id=$5
           AND is_deleted=FALSE`,
        [
          row.proposed_html,
          stripHtml(row.proposed_html),
          updatedPost?.updated ? new Date(updatedPost.updated) : null,
          row.post_id,
          req.user.id
        ]
      );

      await audit(
        req.user.id,
        'proposal_applied',
        {
          proposalId:
            row.id,
          postId:
            row.post_id
        }
      );

      res.json({
        ok: true,
        backupId:
          row.id
      });

    } catch (e) {
      try {
        await client.query(
          'ROLLBACK'
        );
      } catch {}

      next(e);

    } finally {
      if (lockAcquired) {
        try {
          await client.query(
            'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
            [lockKey]
          );
        } catch {}
      }
      client.release();
    }
  }
);


/*
 * Reconcile an interrupted apply/restore without issuing any Blogger write.
 * The shared per-blog lock prevents racing a still-running mutation.
 */
router.post(
  '/proposals/:id/recover',
  currentUser,
  requireCsrf,
  async (req, res, next) => {
    const client = await pool.connect();
    let lockKey;
    let lockAcquired = false;
    let transactionOpen = false;

    try {
      const target = await client.query(
        `SELECT p.blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2`,
        [req.params.id, req.user.id]
      );
      if (!target.rowCount) return res.status(404).json({ error: 'proposal_not_found' });

      lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
      lockAcquired = true;

      await client.query('BEGIN');
      transactionOpen = true;
      const selected = await client.query(
        `SELECT pb.*, p.blogger_post_id, p.blog_id, p.is_deleted,
                b.blogger_blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         JOIN blogs b ON b.id=p.blog_id
         WHERE pb.id=$1 AND pb.user_id=$2
           AND p.user_id=$2 AND b.user_id=$2
         FOR UPDATE`,
        [req.params.id, req.user.id]
      );
      if (!selected.rowCount) {
        await client.query('ROLLBACK'); transactionOpen = false;
        return res.status(404).json({ error: 'proposal_not_found' });
      }

      const row = selected.rows[0];
      if (row.is_deleted) {
        await client.query('ROLLBACK'); transactionOpen = false;
        return res.status(409).json({ error: 'post_deleted', message: 'O artigo foi removido do Blogger; a recuperação automática foi bloqueada.' });
      }
      const operation = row.status === 'recovery_required'
        ? row.interrupted_operation
        : row.status;
      if (!['applying', 'restoring'].includes(operation) || !['applying', 'restoring', 'recovery_required'].includes(row.status)) {
        await client.query('ROLLBACK'); transactionOpen = false;
        return res.status(409).json({ error: 'proposal_not_interrupted' });
      }

      await client.query(
        `UPDATE post_backups
         SET status='recovery_required', interrupted_operation=$3
         WHERE id=$1 AND user_id=$2`,
        [row.id, req.user.id, operation]
      );
      await client.query('COMMIT');
      transactionOpen = false;

      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      const decision = classifyInterruptedProposal({
        operation,
        liveContent: live.content || '',
        liveUpdatedAt: live.updated || null,
        previousHtml: row.previous_html,
        proposedHtml: row.proposed_html,
        baseUpdatedAt: row.base_updated_at,
        appliedVersionUpdatedAt: row.applied_version_updated_at
      });

      if (decision.outcome === 'conflict') {
        await audit(req.user.id, 'proposal_recovery_conflict', { proposalId: row.id, operation, reason: decision.reason });
        return res.status(409).json({
          ok: false, status: 'recovery_required', reason: decision.reason,
          message: 'O conteúdo ou a versão no Blogger não corresponde com segurança ao histórico. Nenhuma alteração foi enviada; revise o artigo manualmente.'
        });
      }

      const nextStatus = decision.outcome;
      await client.query(
        `UPDATE post_backups
         SET status=$3,
             interrupted_operation=NULL,
             applied_at=CASE WHEN $3='applied' THEN COALESCE(applied_at, now()) ELSE applied_at END,
             applied_version_updated_at=CASE WHEN $3='applied' AND $4::timestamptz IS NOT NULL THEN $4 ELSE applied_version_updated_at END,
             restored_at=CASE WHEN $3='restored' THEN now() ELSE restored_at END
         WHERE id=$1 AND user_id=$2 AND status='recovery_required'`,
        [row.id, req.user.id, nextStatus, decision.updatedAt || null]
      );

      if (decision.outcome === 'applied') {
        await updateCorrectionBatchItemsForProposal(row.id, 'published');
      }

      if ((decision.outcome === 'applied' || decision.outcome === 'restored') && decision.updatedAt) {
        const html = decision.outcome === 'restored' ? row.previous_html : row.proposed_html;
        await client.query(
          `UPDATE posts SET content_html=$1, content_text=$2, updated_at=$3
           WHERE id=$4 AND user_id=$5 AND is_deleted=FALSE`,
          [html, stripHtml(html), new Date(decision.updatedAt), row.post_id, req.user.id]
        );
      }

      await audit(req.user.id, 'proposal_recovery_completed', {
        proposalId: row.id, operation, outcome: decision.outcome
      });
      res.json({
        ok: true, status: decision.outcome,
        message: decision.outcome === 'pending'
          ? 'O Blogger ainda contém exatamente a versão original. A proposta voltou para Pendente; nenhuma publicação foi repetida.'
          : decision.outcome === 'applied'
            ? 'Confirmado: o conteúdo corrigido já está no Blogger. O histórico foi reconciliado sem publicar novamente.'
            : 'Confirmado: o conteúdo original já está no Blogger. O backup foi marcado como restaurado sem repetir a restauração.'
      });
    } catch (e) {
      if (transactionOpen) { try { await client.query('ROLLBACK'); } catch {} }
      next(e);
    } finally {
      if (lockAcquired) {
        try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]); } catch {}
      }
      client.release();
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
    const client = await pool.connect();
    let lockKey;
    let lockAcquired = false;
    let transactionOpen = false;

    try {
      const target = await client.query(
        `SELECT p.blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2`,
        [req.params.id, req.user.id]
      );

      if (!target.rowCount) {
        return res.status(404).json({ error: 'backup_not_found' });
      }

      lockKey = `blogger-blog:${req.user.id}:${target.rows[0].blog_id}`;
      await client.query(
        'SELECT pg_advisory_lock(hashtextextended($1, 0))',
        [lockKey]
      );
      lockAcquired = true;

      await client.query('BEGIN');
      transactionOpen = true;

      const selected = await client.query(
        `SELECT
          pb.*,
          p.blogger_post_id,
          b.blogger_blog_id
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id
         JOIN blogs b ON b.id=p.blog_id
         WHERE pb.id=$1
           AND pb.user_id=$2
           AND p.user_id=$2
           AND b.user_id=$2
           AND p.is_deleted=FALSE
         FOR UPDATE`,
        [req.params.id, req.user.id]
      );

      if (!selected.rowCount) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return res.status(404).json({ error: 'backup_not_found' });
      }

      const row = selected.rows[0];
      if (row.status !== 'applied') {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return res.status(409).json({ error: 'backup_not_applied' });
      }

      const claimed = await client.query(
        `UPDATE post_backups
         SET status='restoring'
         WHERE id=$1 AND user_id=$2 AND status='applied'`,
        [row.id, req.user.id]
      );
      if (!claimed.rowCount) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return res.status(409).json({ error: 'backup_not_applied' });
      }

      await client.query('COMMIT');
      transactionOpen = false;

      let auth;
      let live;
      try {
        auth = await authForUser(req.user.id);
        live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      } catch (readError) {
        await client.query(
          `UPDATE post_backups SET status='applied'
           WHERE id=$1 AND user_id=$2 AND status='restoring'`,
          [row.id, req.user.id]
        );
        throw readError;
      }

      const appliedVersionUpdatedAt = row.applied_version_updated_at
        ? Date.parse(row.applied_version_updated_at)
        : NaN;
      const liveUpdatedAt = live.updated ? Date.parse(live.updated) : NaN;
      if (!Number.isFinite(appliedVersionUpdatedAt) || !Number.isFinite(liveUpdatedAt)) {
        await client.query(
          `UPDATE post_backups SET status='applied'
           WHERE id=$1 AND user_id=$2 AND status='restoring'`,
          [row.id, req.user.id]
        );
        return res.status(409).json({
          error: 'blogger_post_version_unavailable',
          message: 'Não foi possível confirmar a versão exata publicada no Blogger. O backup não foi restaurado.'
        });
      }
      if (liveUpdatedAt !== appliedVersionUpdatedAt) {
        await client.query(
          `UPDATE post_backups SET status='applied'
           WHERE id=$1 AND user_id=$2 AND status='restoring'`,
          [row.id, req.user.id]
        );
        return res.status(409).json({
          error: 'blogger_post_changed',
          message: 'O artigo mudou no Blogger depois da aplicação. O backup não foi restaurado para evitar sobrescrever alterações recentes.'
        });
      }

      let restoredPost;
      try {
        restoredPost = await updatePost(
          auth,
          row.blogger_blog_id,
          row.blogger_post_id,
          row.previous_html
        );
      } catch (writeError) {
        // The remote restore may have succeeded before the transport failed.
        // Keep "restoring" so the read-only recovery endpoint can verify Blogger.
        throw writeError;
      }

      await client.query(
        `UPDATE post_backups
         SET status='restored',
             restored_at=now()
         WHERE id=$1 AND user_id=$2 AND status='restoring'`,
        [row.id, req.user.id]
      );

      await client.query(
        `UPDATE posts
         SET content_html=$1,
             content_text=$2,
             updated_at=$3
         WHERE id=$4
           AND user_id=$5
           AND is_deleted=FALSE`,
        [
          row.previous_html,
          stripHtml(row.previous_html),
          restoredPost?.updated ? new Date(restoredPost.updated) : null,
          row.post_id,
          req.user.id
        ]
      );

      await audit(req.user.id, 'proposal_restored', {
        proposalId: row.id,
        postId: row.post_id
      });

      res.json({ ok: true, restoredBackupId: row.id });
    } catch (e) {
      if (transactionOpen) {
        try { await client.query('ROLLBACK'); } catch {}
      }
      next(e);
    } finally {
      if (lockAcquired) {
        try {
          await client.query(
            'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
            [lockKey]
          );
        } catch {}
      }
      client.release();
    }
  }
);
