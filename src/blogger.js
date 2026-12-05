
import { google } from 'googleapis';

export const BLOGGER_SCOPE = 'https://www.googleapis.com/auth/blogger';

export function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function listBlogs(auth, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  const all = [];
  const seenIds = new Set();
  const seenTokens = new Set();
  let pageToken;
  let pages = 0;

  do {
    if (pageToken) {
      if (seenTokens.has(pageToken)) {
        throw new Error('Token de paginação repetido na lista de blogs.');
      }
      seenTokens.add(pageToken);
    }

    const response = await api.blogs.listByUser({
      userId: 'self',
      maxResults: 500,
      pageToken
    });
    const items = response.data.items || [];

    for (const blog of items) {
      const id = String(blog.id || '');
      if (!id) throw new Error('A API Blogger retornou um blog sem identificador.');
      if (seenIds.has(id)) throw new Error('A API Blogger retornou um blog duplicado na paginação.');
      seenIds.add(id);
      all.push({
        blogger_blog_id: id,
        name: blog.name || 'Blog sem nome',
        url: blog.url || ''
      });
    }

    const nextPageToken = response.data.nextPageToken || null;
    if (nextPageToken && (nextPageToken === pageToken || seenTokens.has(nextPageToken))) {
      throw new Error('A API Blogger repetiu um token de paginação da lista de blogs.');
    }
    pages += 1;
    pageToken = nextPageToken;
  } while (pageToken && pages < 100);

  if (pageToken) {
    throw new Error('Limite de paginação da lista de blogs atingido.');
  }

  return all;
}

/**
 * Reconcile the database's registered blog inventory with the blogs
 * currently visible to the authenticated Blogger account. Database rows
 * remain authoritative: a missing API entry is never silently discarded.
 */
export function reconcileBlogInventory(registeredBlogs, apiBlogs) {
  const apiById = new Map(
    (apiBlogs || []).map(blog => [String(blog.blogger_blog_id), blog])
  );
  const registeredIds = new Set(
    (registeredBlogs || []).map(blog => String(blog.blogger_blog_id))
  );
  const blogs = (registeredBlogs || []).map(registered => {
    const id = String(registered.blogger_blog_id);
    const live = apiById.get(id);
    return {
      blogger_blog_id: id,
      name: registered.name || live?.name || 'Blog sem nome',
      url: registered.url || live?.url || '',
      apiVisible: Boolean(live),
      status: live ? 'pending' : 'missing_from_blogger_api'
    };
  });
  return {
    blogs,
    missingBlogIds: blogs.filter(blog => !blog.apiVisible).map(blog => blog.blogger_blog_id),
    unregisteredApiBlogIds: (apiBlogs || [])
      .map(blog => String(blog.blogger_blog_id))
      .filter(id => !registeredIds.has(id))
  };
}

/*
 * LISTAR TODOS OS ARTIGOS
 */
export async function listPosts(auth, blogId, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  let pageToken;
  const all = [];
  const seenIds = new Set();
  const seenTokens = new Set();
  let pages = 0;

  do {
    if (pageToken) {
      if (seenTokens.has(pageToken)) throw new Error('Token de paginação repetido nos artigos.');
      seenTokens.add(pageToken);
    }
    const response = await api.posts.list({
      blogId, fetchBodies: true, maxResults: 500, pageToken
    });
    for (const post of response.data.items || []) {
      const id = String(post.id || '');
      if (!id) throw new Error('A API Blogger retornou um artigo sem identificador.');
      if (seenIds.has(id)) throw new Error('A API Blogger retornou um artigo duplicado na paginação.');
      seenIds.add(id);
      all.push({
        type: 'article', blogger_post_id: id, title: post.title || '',
        url: post.url || '', content_html: post.content || '',
        updated_at: post.updated || null, labels: post.labels || []
      });
    }
    const nextPageToken = response.data.nextPageToken || null;
    if (nextPageToken && (nextPageToken === pageToken || seenTokens.has(nextPageToken))) {
      throw new Error('A API Blogger repetiu um token de paginação dos artigos.');
    }
    pages++;
    pageToken = nextPageToken;
  } while (pageToken && pages < 100);

  if (pageToken) throw new Error('Limite de paginação dos artigos atingido.');
  return all;
}

/*
 * LISTAR TODAS AS PÁGINAS
 */
export async function listPages(auth, blogId, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  let pageToken;
  const all = [];
  const seenIds = new Set();
  const seenTokens = new Set();
  let pages = 0;

  do {
    if (pageToken) {
      if (seenTokens.has(pageToken)) throw new Error('Token de paginação repetido nas páginas.');
      seenTokens.add(pageToken);
    }
    const response = await api.pages.list({
      blogId, fetchBodies: true, maxResults: 500, pageToken
    });
    for (const page of response.data.items || []) {
      const id = String(page.id || '');
      if (!id) throw new Error('A API Blogger retornou uma página sem identificador.');
      if (seenIds.has(id)) throw new Error('A API Blogger retornou uma página duplicada na paginação.');
      seenIds.add(id);
      all.push({
        type: 'page', blogger_page_id: id, title: page.title || '',
        url: page.url || '', content_html: page.content || '',
        updated_at: page.updated || null
      });
    }
    const nextPageToken = response.data.nextPageToken || null;
    if (nextPageToken && (nextPageToken === pageToken || seenTokens.has(nextPageToken))) {
      throw new Error('A API Blogger repetiu um token de paginação das páginas.');
    }
    pages++;
    pageToken = nextPageToken;
  } while (pageToken && pages < 100);

  if (pageToken) throw new Error('Limite de paginação das páginas atingido.');
  return all;
}

export async function getPage(auth, blogId, pageId) {
  const api = google.blogger({ version: 'v3', auth });
  return (await api.pages.get({ blogId, pageId })).data;
}

export async function updatePage(auth, blogId, pageId, html) {
  const api = google.blogger({ version: 'v3', auth });
  const existing = await api.pages.get({ blogId, pageId });
  const response = await api.pages.update({
    blogId,
    pageId,
    requestBody: { title: existing.data.title, content: html }
  });
  return response.data;
}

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

  const response = await api.posts.update({
    blogId,
    postId,
    requestBody: {
      ...existing.data,
      content: html
    }
  });
  return response.data;
}

/*
 * Iteradores de backup: entregam uma página por vez para evitar acumular
 * todo o conteúdo de um blog em memória.
 */
export async function* iteratePostBatches(auth, blogId, batchSize = 100, onPage = () => {}, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  let pageToken;
  let pages = 0;
  const requestedPageTokens = new Set();
  const seenPostIds = new Set();
  do {
    if (pageToken) {
      if (requestedPageTokens.has(pageToken)) throw new Error('Token de paginação repetido nos artigos.');
      requestedPageTokens.add(pageToken);
    }
    const r = await api.posts.list({
      blogId,
      fetchBodies: true,
      maxResults: Math.min(500, Math.max(1, batchSize)),
      pageToken
    });
    const items = (r.data.items || []).map(p => {
      const id = String(p.id || '');
      if (!id) throw new Error('A API retornou artigo sem identificador.');
      if (seenPostIds.has(id)) throw new Error('A API retornou artigo duplicado durante a paginação.');
      seenPostIds.add(id);
      return {
      type: 'article',
      blogger_post_id: String(p.id),
      title: p.title || '',
      url: p.url || '',
      content_html: p.content || '',
      updated_at: p.updated || null,
      labels: p.labels || []
      };
    });
    const nextPageToken = r.data.nextPageToken || null;
    if (nextPageToken && (nextPageToken === pageToken || requestedPageTokens.has(nextPageToken))) {
      throw new Error('A API repetiu um token de paginação dos artigos.');
    }
    pages++;
    onPage({
      page: pages,
      returnedItems: items.length,
      nextPageTokenPresent: Boolean(nextPageToken)
    });
    if (items.length) yield items;
    pageToken = nextPageToken;
  } while (pageToken && pages < 100);
  if (pageToken) throw new Error('Limite de paginação dos artigos atingido.');
}

export async function* iteratePageBatches(auth, blogId, batchSize = 100, onPage = () => {}, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  let pageToken;
  let pages = 0;
  const requestedPageTokens = new Set();
  const seenPageIds = new Set();
  do {
    if (pageToken) {
      if (requestedPageTokens.has(pageToken)) throw new Error('Token de paginação repetido nas páginas.');
      requestedPageTokens.add(pageToken);
    }
    const r = await api.pages.list({
      blogId,
      fetchBodies: true,
      maxResults: Math.min(500, Math.max(1, batchSize)),
      pageToken
    });
    const items = (r.data.items || []).map(p => {
      const id = String(p.id || '');
      if (!id) throw new Error('A API retornou página sem identificador.');
      if (seenPageIds.has(id)) throw new Error('A API retornou página duplicada durante a paginação.');
      seenPageIds.add(id);
      return {
      type: 'page',
      blogger_page_id: String(p.id),
      title: p.title || '',
      url: p.url || '',
      content_html: p.content || '',
      updated_at: p.updated || null
      };
    });
    const nextPageToken = r.data.nextPageToken || null;
    if (nextPageToken && (nextPageToken === pageToken || requestedPageTokens.has(nextPageToken))) {
      throw new Error('A API repetiu um token de paginação das páginas.');
    }
    pages++;
    onPage({
      page: pages,
      returnedItems: items.length,
      nextPageTokenPresent: Boolean(nextPageToken)
    });
    if (items.length) yield items;
    pageToken = nextPageToken;
  } while (pageToken && pages < 100);
  if (pageToken) throw new Error('Limite de paginação das páginas atingido.');
}


/**
 * Diagnose a registered blog that is missing from blogs.listByUser.
 * A 404 from Blogger is deliberately reported as ambiguous: it can mean
 * either that the blog no longer exists or that this account cannot access it.
 */
export async function diagnoseBlogAccess(auth, blogId, apiOverride = null) {
  const api = apiOverride || google.blogger({ version: 'v3', auth });
  const statusOf = error => Number(error?.code || error?.response?.status || 0);
  try {
    await api.blogUserInfos.get({ userId: 'self', blogId: String(blogId) });
    return { blogger_blog_id: String(blogId), status: 'accessible_but_missing_from_list' };
  } catch (error) {
    const status = statusOf(error);
    if (status === 403) {
      return { blogger_blog_id: String(blogId), status: 'permission_denied', httpStatus: status };
    }
    if (status === 401) {
      return { blogger_blog_id: String(blogId), status: 'google_authorization_expired', httpStatus: status };
    }
    if (status === 404) {
      try {
        await api.blogs.get({ blogId: String(blogId) });
        return { blogger_blog_id: String(blogId), status: 'blog_exists_but_user_access_unconfirmed', httpStatus: 404 };
      } catch (fallbackError) {
        const fallbackStatus = statusOf(fallbackError);
        if (fallbackStatus === 404) {
          return { blogger_blog_id: String(blogId), status: 'not_found_or_no_access', httpStatus: 404 };
        }
        if (fallbackStatus === 403) {
          return { blogger_blog_id: String(blogId), status: 'permission_denied', httpStatus: 403 };
        }
        return { blogger_blog_id: String(blogId), status: 'diagnostic_inconclusive', httpStatus: fallbackStatus || null };
      }
    }
    if (status === 429 || status >= 500) {
      return { blogger_blog_id: String(blogId), status: 'temporary_blogger_api_error', httpStatus: status };
    }
    return { blogger_blog_id: String(blogId), status: 'diagnostic_inconclusive', httpStatus: status || null };
  }
}
