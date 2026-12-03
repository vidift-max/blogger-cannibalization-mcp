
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

  const r = await api.blogs.listByUser({
    userId: 'self'
  });

  return (r.data.items || []).map(b => ({
    blogger_blog_id: String(b.id),
    name: b.name || 'Blog sem nome',
    url: b.url || ''
  }));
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
        published_at: p.published || null,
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

/**
 * Read the Blogger blog profile/settings fields exposed by Blogger API v3.
 * This is intentionally read-only; theme, gadgets and unavailable admin
 * settings must be inspected through the Blogger UI instead.
 */
export async function getBlog(auth, blogId) {
  const api = google.blogger({ version: 'v3', auth });
  const response = await api.blogs.get({ blogId, view: 'ADMIN' });
  const blog = response.data || {};
  return {
    id: String(blog.id || blogId),
    name: blog.name || '',
    description: blog.description || '',
    url: blog.url || '',
    locale: {
      language: blog.locale?.language || null,
      country: blog.locale?.country || null
    },
    timeZone: blog.timeZone || null,
    updated: blog.updated || null,
    postsTotal: Number(blog.posts?.totalItems || 0),
    pagesTotal: Number(blog.pages?.totalItems || 0)
  };
};
