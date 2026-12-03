
import { google } from 'googleapis';

export const BLOGGER_SCOPE = 'https://www.googleapis.com/auth/blogger';

export function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function listBlogs(auth) {
  const api = google.blogger({ version: 'v3', auth });
  const blogsById = new Map();
  let pageToken;
  let pages = 0;

  do {
    const r = await api.blogs.listByUser({
      userId: 'self',
      maxResults: 500,
      pageToken
    });

    for (const b of r.data.items || []) {
      blogsById.set(String(b.id), {
        blogger_blog_id: String(b.id),
        name: b.name || 'Blog sem nome',
        url: b.url || ''
      });
    }

    pageToken = r.data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 100);

  if (pageToken) {
    throw new Error('Limite de paginação da lista de blogs atingido; exportação cancelada para evitar omissões.');
  }

  return [...blogsById.values()];
}

/*
 * LISTAR TODOS OS ARTIGOS
 */
export async function listPosts(auth, blogId) {
  const api = google.blogger({ version: 'v3', auth });

  let pageToken;
  const all = [];
  let pages = 0;

  do {
    const r = await api.posts.list({
      blogId,
      fetchBodies: true,
      maxResults: 500,
      pageToken
    });

    for (const p of r.data.items || []) {
      all.push({
        type: 'article',
        blogger_post_id: String(p.id),
        title: p.title || '',
        url: p.url || '',
        content_html: p.content || '',
        updated_at: p.updated || null,
        labels: p.labels || []
      });
    }

    pageToken = r.data.nextPageToken;
    pages++;
  } while (pageToken && pages < 100);

  if (pageToken) {
    throw new Error(
      'Limite de paginação dos artigos atingido.'
    );
  }

  return all;
}

/*
 * LISTAR TODAS AS PÁGINAS
 */
export async function listPages(auth, blogId) {
  const api = google.blogger({ version: 'v3', auth });

  let pageToken;
  const all = [];
  let pages = 0;

  do {
    const r = await api.pages.list({
      blogId,
      fetchBodies: true,
      maxResults: 500,
      pageToken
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

    pageToken = r.data.nextPageToken;
    pages++;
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

/*
 * Iteradores de backup: entregam uma página por vez para evitar acumular
 * todo o conteúdo de um blog em memória.
 */
export async function* iteratePostBatches(auth, blogId, batchSize = 100) {
  const api = google.blogger({ version: 'v3', auth });
  let pageToken;
  let pages = 0;
  do {
    const r = await api.posts.list({
      blogId,
      fetchBodies: true,
      maxResults: Math.min(500, Math.max(1, batchSize)),
      pageToken
    });
    const items = (r.data.items || []).map(p => ({
      type: 'article',
      blogger_post_id: String(p.id),
      title: p.title || '',
      url: p.url || '',
      content_html: p.content || '',
      updated_at: p.updated || null,
      labels: p.labels || []
    }));
    // Yield inclusive páginas vazias: o backup grava um marcador explícito de coleta concluída.
    yield items;
    pageToken = r.data.nextPageToken;
    pages++;
  } while (pageToken && pages < 100);
  if (pageToken) throw new Error('Limite de paginação dos artigos atingido.');
}

export async function* iteratePageBatches(auth, blogId, batchSize = 100) {
  const api = google.blogger({ version: 'v3', auth });
  let pageToken;
  let pages = 0;
  do {
    const r = await api.pages.list({
      blogId,
      fetchBodies: true,
      maxResults: Math.min(500, Math.max(1, batchSize)),
      pageToken
    });
    const items = (r.data.items || []).map(p => ({
      type: 'page',
      blogger_page_id: String(p.id),
      title: p.title || '',
      url: p.url || '',
      content_html: p.content || '',
      updated_at: p.updated || null
    }));
    // Yield inclusive páginas vazias: o backup grava um marcador explícito de coleta concluída.
    yield items;
    pageToken = r.data.nextPageToken;
    pages++;
  } while (pageToken && pages < 100);
  if (pageToken) throw new Error('Limite de paginação das páginas atingido.');
}
