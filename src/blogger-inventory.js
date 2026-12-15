const POST_STATUSES = ['live', 'draft', 'scheduled'];

function validatePaginationLimit(maxPages) {
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) {
    throw new TypeError('maxPages must be an integer from 1 to 100');
  }
}

async function collectPages(listPage, baseParams, mapItem, maxPages) {
  const items = new Map();
  const seenTokens = new Set();
  let pageToken;
  let pagesFetched = 0;
  do {
    if (pagesFetched >= maxPages) throw new Error('blogger_inventory_pagination_limit');
    const response = await listPage({ ...baseParams, ...(pageToken ? { pageToken } : {}) });
    const data = response?.data || {};
    for (const item of data.items || []) {
      const mapped = mapItem(item);
      if (mapped) items.set(mapped.id, mapped.value);
    }
    const next = data.nextPageToken ? String(data.nextPageToken) : null;
    pagesFetched++;
    if (next && seenTokens.has(next)) throw new Error('blogger_inventory_pagination_cycle');
    if (next) seenTokens.add(next);
    pageToken = next;
  } while (pageToken);
  return { items, pagesFetched };
}

/**
 * Counts a blog's complete remote inventory without downloading article/page
 * bodies. Pagination failure is explicit: callers must never label it complete.
 */
export async function inspectBloggerBlogInventory({ api, blogId, maxPages = 100 }) {
  validatePaginationLimit(maxPages);
  if (!api?.posts?.list || !api?.pages?.list || !String(blogId || '').trim()) {
    throw new TypeError('api and blogId are required');
  }

  const posts = new Map();
  const postPagesByStatus = {};
  for (const status of POST_STATUSES) {
    const result = await collectPages(
      params => api.posts.list(params),
      {
        blogId: String(blogId),
        status,
        view: 'ADMIN',
        fetchBodies: false,
        maxResults: 500,
        timeout: 10000,
        fields: 'items(id,status),nextPageToken'
      },
      item => item?.id ? {
        id: String(item.id),
        value: { id: String(item.id), status: String(item.status || status).toUpperCase() }
      } : null,
      maxPages
    );
    postPagesByStatus[status] = result.pagesFetched;
    for (const [id, value] of result.items) posts.set(id, value);
  }

  const pageResult = await collectPages(
    params => api.pages.list(params),
    {
      blogId: String(blogId),
      fetchBodies: false,
      maxResults: 500,
      timeout: 10000,
      fields: 'items(id),nextPageToken'
    },
    item => item?.id ? { id: String(item.id), value: { id: String(item.id) } } : null,
    maxPages
  );

  const articleStatuses = {};
  for (const post of posts.values()) {
    articleStatuses[post.status] = (articleStatuses[post.status] || 0) + 1;
  }
  return {
    complete: true,
    articles: posts.size,
    pages: pageResult.items.size,
    articleStatuses,
    pagination: {
      articlesByStatus: postPagesByStatus,
      pages: pageResult.pagesFetched
    }
  };
}
