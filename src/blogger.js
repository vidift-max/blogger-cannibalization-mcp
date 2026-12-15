
import { google } from 'googleapis';
import { BLOGGER_READONLY_SCOPE, BLOGGER_WRITE_SCOPE } from './blogger-oauth-scopes.js';

export { BLOGGER_READONLY_SCOPE };
export const BLOGGER_SCOPE = BLOGGER_WRITE_SCOPE;

export function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function listBlogs(auth) {
  const api = google.blogger({ version: 'v3', auth });
  const blogs = new Map();
  const seenTokens = new Set();
  let pageToken;
  let pagesFetched = 0;
  do {
    if (pagesFetched >= 100) throw new Error('Limite de paginação dos blogs atingido.');
    const response = await api.blogs.listByUser({
      userId: 'self',
      maxResults: 500,
      timeout: 10000,
      ...(pageToken ? { pageToken } : {})
    });
    for (const blog of response.data.items || []) {
      if (!blog?.id) continue;
      const id = String(blog.id);
      blogs.set(id, {
        blogger_blog_id: id,
        name: blog.name || 'Blog sem nome',
        url: blog.url || ''
      });
    }
    pageToken = response.data.nextPageToken ? String(response.data.nextPageToken) : null;
    pagesFetched += 1;
    if (pageToken && seenTokens.has(pageToken)) throw new Error('Paginação repetida na lista de blogs.');
    if (pageToken) seenTokens.add(pageToken);
  } while (pageToken);
  return [...blogs.values()];
}

export function mapBloggerPost(p, requestedStatus) {
  return {
    type: 'article',
    blogger_post_id: String(p.id),
    title: p.title || '',
    url: p.url || '',
    status: (p.status || requestedStatus || '').toUpperCase() || null,
    content_html: p.content || '',
    updated_at: p.updated || null,
    published_at: p.published || null,
    labels: p.labels || []
  };
}

/*
 * LISTAR TODOS OS ARTIGOS: publicados, rascunhos e programados.
 * A API só inclui o campo status em consultas com view=ADMIN.
 */
export async function listPosts(auth, blogId) {
  const api = google.blogger({ version: 'v3', auth });
  const byId = new Map();

  for (const status of ['live', 'draft', 'scheduled']) {
    let pageToken;
    let pages = 0;
    const seenTokens = new Set();

    do {
      const r = await api.posts.list({
        blogId,
        status,
        view: 'ADMIN',
        fetchBodies: true,
        maxResults: 500,
        timeout: 10000,
        ...(pageToken ? { pageToken } : {})
      });

      for (const p of r.data.items || []) {
        const mapped = mapBloggerPost(p, status);
        byId.set(mapped.blogger_post_id, mapped);
      }

      pageToken = r.data.nextPageToken ? String(r.data.nextPageToken) : null;
      pages++;
      if (pageToken && seenTokens.has(pageToken)) throw new Error('Paginação repetida nos artigos.');
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken && pages < 100);

    if (pageToken) {
      throw new Error('Limite de paginação dos artigos atingido.');
    }
  }

  return [...byId.values()];
}

/*
 * LISTAR TODAS AS PÁGINAS
 */
export async function listPages(auth, blogId) {
  const api = google.blogger({ version: 'v3', auth });

  let pageToken;
  const all = [];
  let pages = 0;
  const seenTokens = new Set();

  do {
    const r = await api.pages.list({
      blogId,
      fetchBodies: true,
      maxResults: 500,
      timeout: 10000,
      ...(pageToken ? { pageToken } : {})
    });

    for (const p of r.data.items || []) {
      all.push({
        type: 'page',
        blogger_page_id: String(p.id),
        title: p.title || '',
        url: p.url || '',
        content_html: p.content || '',
        updated_at: p.updated || null
      });
    }

    pageToken = r.data.nextPageToken ? String(r.data.nextPageToken) : null;
    pages++;
    if (pageToken && seenTokens.has(pageToken)) throw new Error('Paginação repetida nas páginas.');
    if (pageToken) seenTokens.add(pageToken);
  } while (pageToken && pages < 100);

  if (pageToken) {
    throw new Error(
      'Limite de paginação das páginas atingido.'
    );
  }

  return all;
}

export async function getPost(auth, blogId, postId) {
  const api = google.blogger({ version: 'v3', auth });

  return (
    await api.posts.get({
      blogId,
      postId
    })
  ).data;
}

export async function updatePost(auth, blogId, postId, html) {
  const api = google.blogger({ version: 'v3', auth });

  const existing = await api.posts.get({
    blogId,
    postId
  });

  return api.posts.update({
    blogId,
    postId,
    requestBody: {
      ...existing.data,
      content: html
    }
  });
}

export async function getPage(auth, blogId, pageId) {
  const api = google.blogger({ version: 'v3', auth });
  return (await api.pages.get({ blogId, pageId })).data;
}

export async function updatePage(auth, blogId, pageId, html) {
  const api = google.blogger({ version: 'v3', auth });
  const existing = await api.pages.get({ blogId, pageId });
  return api.pages.update({
    blogId,
    pageId,
    requestBody: { ...existing.data, content: html }
  });
}
