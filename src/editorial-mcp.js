import { sha256, safeEqual } from './security.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { query as dbQuery } from './db.js';
import { buildEditorialBrief } from './editorial-brief.js';
import { selectEditorialContext } from './editorial-context.js';
import {
  isEditorialMcpConfigured,
  isEditorialMcpMethodAllowed,
  isEditorialMcpOriginAllowed,
  authorizeEditorialMcpRequest,
  editorialMcpUserId,
  syncFreshness,
  editorialUseWarning
} from './editorial-mcp-auth.js';
import { refreshBloggerCatalog, authForUser, loadGa4Pageviews } from './routes.js';
import { normalizeGa4Url, ga4PageviewKey } from './ga4-pageviews.js';
import { google } from 'googleapis';
import { buildSearchPerformanceRanges, compareSearchAnalyticsRows } from './editorial-performance.js';

const MAX_RESULTS = 20;
const EXPECTED_EDITORIAL_BLOGS = 9;

async function loadCorpus(userId, selectedBlogId = null) {
  const blogsResult = await dbQuery(
    `SELECT id, blogger_blog_id, name, url, synced_at, sync_status,
            last_successful_sync_at, last_sync_error
     FROM blogs WHERE user_id=$1 AND ($2::bigint IS NULL OR id=$2::bigint) ORDER BY name ASC`,
    [userId, selectedBlogId]
  );
  const blogs = blogsResult.rows;
  const ids = blogs.map(blog => blog.id);
  if (!ids.length) return { blogs, corpus: [] };

  // Schema compatibility: some existing installations have not applied
  // the editorial-sync migration yet. Detect optional tables/columns rather
  // than failing the entire live editorial feed on a missing column.
  const schema = await dbQuery(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema=current_schema()
       AND table_name IN ('posts','pages')
       AND column_name IN ('availability_status')`
  );
  const pageTable = await dbQuery(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema=current_schema() AND table_name='pages' LIMIT 1`
  );
  const hasPostAvailability = schema.rows.some(row => row.table_name === 'posts');
  const hasPageAvailability = schema.rows.some(row => row.table_name === 'pages');
  const postAvailabilityFilter = hasPostAvailability
    ? " AND availability_status='available'" : '';
  const pageAvailabilityFilter = hasPageAvailability
    ? " AND availability_status='available'" : '';
  const [posts, pages] = await Promise.all([
    dbQuery(
      `SELECT id, blog_id, blogger_post_id AS blogger_document_id,
              title, url, content_text, labels, updated_at, published_at
       FROM posts
       WHERE user_id=$1 AND blog_id=ANY($2::bigint[])${postAvailabilityFilter}`,
      [userId, ids]
    ),
    pageTable.rowCount ? dbQuery(
      `SELECT id, blog_id, blogger_page_id AS blogger_document_id,
              title, url, content_text, updated_at
       FROM pages
       WHERE user_id=$1 AND blog_id=ANY($2::bigint[])${pageAvailabilityFilter}`,
      [userId, ids]
    ) : Promise.resolve({ rows: [] })
  ]);
  const blogMap = new Map(blogs.map(blog => [String(blog.id), blog]));
  const corpus = [
    ...posts.rows.map(row => ({
      ...row, document_type: 'article',
      blog_name: blogMap.get(String(row.blog_id))?.name || '',
      blog_url: blogMap.get(String(row.blog_id))?.url || '',
      labels: row.labels || []
    })),
    ...pages.rows.map(row => ({
      ...row, document_type: 'page',
      blog_name: blogMap.get(String(row.blog_id))?.name || '',
      blog_url: blogMap.get(String(row.blog_id))?.url || '',
      labels: []
    }))
  ];
  return { blogs, corpus };
}

async function assertBloggerSyncSchemaReady() {
  const required = {
    blogs: ['sync_status', 'sync_started_at', 'last_sync_error', 'sync_attempts',
      'last_successful_sync_at', 'last_sync_posts_count', 'last_sync_pages_count'],
    posts: ['published_at', 'first_seen_at', 'last_seen_at', 'missing_at',
      'availability_status', 'content_hash'],
    pages: ['id'],
    sync_runs: ['id']
  };
  const rows = await dbQuery(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema=current_schema()`
  );
  const present = new Set(rows.rows.map(row => `${row.table_name}.${row.column_name}`));
  const missing = [];
  for (const [table, columns] of Object.entries(required)) {
    for (const column of columns) {
      if (!present.has(`${table}.${column}`)) missing.push(`${table}.${column}`);
    }
  }
  if (missing.length) {
    const error = new Error('Editorial sync schema is not ready');
    error.code = 'EDITORIAL_SYNC_SCHEMA_NOT_READY';
    error.missingSchemaRequirements = missing;
    throw error;
  }
}

async function getActiveSelectedBlog(userId) {
  const selected = await dbQuery(
    'SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1',
    [userId]
  );
  if (!selected.rowCount || !selected.rows[0].blog_id) {
    const error = new Error('active_selected_blog_required');
    error.code = 'EDITORIAL_ACTIVE_BLOG_REQUIRED';
    throw error;
  }
  const blog = await dbQuery(
    'SELECT id, blogger_blog_id, name, url FROM blogs WHERE id=$1 AND user_id=$2',
    [selected.rows[0].blog_id, userId]
  );
  if (!blog.rowCount || !blog.rows[0].blogger_blog_id) {
    const error = new Error('active_selected_blog_not_found');
    error.code = 'EDITORIAL_ACTIVE_BLOG_NOT_FOUND';
    throw error;
  }
  return blog.rows[0];
}

async function refreshAndLoadCorpus(userId, selectedBlogId = null) {
  // MCP access is always restricted to the one blog selected in the app.
  // An explicit blog_id is accepted only when it matches that active selection.
  const active = await getActiveSelectedBlog(userId);
  if (selectedBlogId != null && String(selectedBlogId) !== String(active.id)) {
    const error = new Error('requested_blog_is_not_active');
    error.code = 'EDITORIAL_BLOG_NOT_ACTIVE';
    throw error;
  }
  const scopedBlogId = String(active.id);
  const sync = await refreshBloggerCatalog(userId, String(active.blogger_blog_id));
  const loaded = await loadCorpus(userId, scopedBlogId);
  return { ...loaded, sync, refreshed_at: new Date().toISOString() };
}

function corpusFreshness(blogs) {
  if (!blogs.length) return { status: 'unknown', max_age_seconds: 86400 };
  const states = blogs.map(blog => syncFreshness(blog.synced_at));
  if (states.some(item => item.status === 'unknown')) return { status: 'unknown', max_age_seconds: 86400 };
  if (states.some(item => item.status === 'stale')) return { status: 'stale', max_age_seconds: 86400 };
  return { status: 'fresh', max_age_seconds: 86400 };
}

export function syncMatchesCatalog(sync, blogs, selectedBlogId = null) {
  if (selectedBlogId != null) {
    return Array.isArray(blogs) && blogs.length === 1 &&
      String(blogs[0].id) === String(selectedBlogId) &&
      Number(sync?.total_blogs) === 1 && Number(sync?.successful_blogs) === 1 &&
      Number(sync?.failed_blogs || 0) === 0 &&
      Array.isArray(sync?.results) && sync.results.length === 1 && sync.results[0].status === 'success';
  }
  const expected = EXPECTED_EDITORIAL_BLOGS;
  return Array.isArray(blogs) && blogs.length === expected
    && Number(sync?.discovered_blogs) === expected
    && Number(sync?.total_blogs) === expected
    && Number(sync?.successful_blogs) === expected
    && Number(sync?.failed_blogs || 0) === 0;
}

function result(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function getDocument(corpus, type, id) {
  return corpus.find(item =>
    item.document_type === type && String(item.id) === String(id)
  );
}

function normalizedHost(value) {
  return String(value || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

function searchConsolePropertyMatches(siteUrl, host) {
  if (String(siteUrl || '').startsWith('sc-domain:')) {
    return normalizedHost(String(siteUrl).slice('sc-domain:'.length)) === host;
  }
  try {
    return normalizedHost(new URL(siteUrl).hostname) === host;
  } catch {
    return false;
  }
}

function normalizedEditorialUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    let pathname = url.pathname || '/';
    if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');
    return url.protocol + '//' + url.host.toLowerCase() + pathname;
  } catch {
    return null;
  }
}

async function loadSearchConsolePerformance(userId, blog, days) {
  const token = await dbQuery('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [userId]);
  const scopes = token.rows[0]?.scopes || [];
  const readScopes = [
    'https://www.googleapis.com/auth/webmasters.readonly',
    'https://www.googleapis.com/auth/webmasters'
  ];
  if (!readScopes.some(scope => scopes.includes(scope))) {
    return { available: false, reason: 'search_console_read_scope_missing' };
  }

  const host = normalizedHost(new URL(blog.url).hostname);
  const auth = await authForUser(userId);
  const api = google.searchconsole({ version: 'v1', auth });
  const sitesResponse = await api.sites.list();
  const sites = sitesResponse.data.siteEntry || [];
  const property = sites.find(site => searchConsolePropertyMatches(site.siteUrl, host));
  if (!property) return { available: false, reason: 'search_console_property_not_found' };

  const ranges = buildSearchPerformanceRanges(days);
  const fetchRows = async (range, dimension) => {
    const response = await api.searchanalytics.query({
      siteUrl: property.siteUrl,
      requestBody: {
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions: [dimension],
        rowLimit: 250,
        type: 'web',
        dataState: 'final'
      }
    });
    return response.data.rows || [];
  };
  const [currentPages, previousPages, currentQueries, previousQueries] = await Promise.all([
    fetchRows(ranges.current, 'page'),
    fetchRows(ranges.previous, 'page'),
    fetchRows(ranges.current, 'query'),
    fetchRows(ranges.previous, 'query')
  ]);
  const pages = compareSearchAnalyticsRows(currentPages, previousPages)
    .filter(row => {
      try { return normalizedHost(new URL(row.key).hostname) === host; } catch { return false; }
    }).slice(0, 30);
  const queries = compareSearchAnalyticsRows(currentQueries, previousQueries).slice(0, 30);
  return {
    available: true,
    property: property.siteUrl,
    ranges,
    pages,
    queries,
    metric_definition: {
      clicks: 'Google Search clicks, not page views.',
      impressions: 'Times the result was shown in Google Search.',
      ctr: 'Clicks divided by impressions.',
      position: 'Average Google Search position; a lower number is better.'
    }
  };
}

function createServer() {
  const server = new McpServer(
    { name: 'blogger-editorial-central', version: '2.1.0' },
    {
      capabilities: { tools: {} },
      instructions: 'MANDATORY EDITORIAL RULE: Before researching, browsing for, selecting, or drafting any story, call get_editorial_brief with the internal blog_id explicitly selected by the user. That tool refreshes and analyzes only that Blogger’s articles and pages. Do not begin external research if the selected blog is missing, its refresh fails, its catalog is stale/unknown, or editorial_decision_safe is false. Never substitute the nine-blog corpus for the selected blog’s corpus. Never claim the feed was checked unless this tool returned successfully in the current request. When Search Console is authorized, call get_blog_search_performance before giving growth or article-selection advice; distinguish Search clicks from GA4 page views and disclose unavailable sources. Use available ChatGPT web search for Google-indexed niche sites and current news; if unavailable, disclose the limitation and never invent competitor traffic. Do not make the user interpret raw metrics. Synthesize a professional editorial recommendation that balances proven topics with new niche opportunities, checks external sites and news through available web research, avoids over-investing in one saturated subtopic, and checks search intent against the full selected-blog catalog before proposing a new URL. Never claim competitor traffic numbers unless a public, verifiable source actually provides them.'
    }
  );

  server.registerTool('list_blogs', {
    title: 'Get active Blogger blog',
    description: 'Returns only the one Blogger blog currently selected in the app for this authenticated user.',
    inputSchema: {}
  }, async () => {
    const userId = editorialMcpUserId();
    const active = await getActiveSelectedBlog(userId);
    const { blogs } = await loadCorpus(userId, String(active.id));
    return result({ total: blogs.length, selected_blog_id: String(active.id), blogs });
  });

  server.registerTool('get_sync_status', {
    title: 'Get editorial catalog sync status',
    description: 'Returns per-blog synchronization timestamps, failures, and recent sync attempts.',
    inputSchema: {}
  }, async () => {
    const userId = editorialMcpUserId();
    const active = await getActiveSelectedBlog(userId);
    const [blogs, runs] = await Promise.all([
      dbQuery(
        `SELECT id, blogger_blog_id, name, synced_at, sync_status,
                sync_started_at, last_successful_sync_at, last_sync_error,
                sync_attempts, last_sync_posts_count, last_sync_pages_count
         FROM blogs WHERE user_id=$1 AND id=$2 ORDER BY name ASC`, [userId, active.id]),
      dbQuery(
        `SELECT r.id, r.blog_id, b.name AS blog_name, r.status,
                r.started_at, r.finished_at, r.posts_seen, r.pages_seen,
                r.error_message
         FROM sync_runs r
         LEFT JOIN blogs b ON b.id=r.blog_id AND b.user_id=r.user_id
         WHERE r.user_id=$1 AND r.blog_id=$2 ORDER BY r.started_at DESC LIMIT 30`, [userId, active.id])
    ]);
    return result({ blogs: blogs.rows, recent_runs: runs.rows });
  });

  server.registerTool('refresh_blog', {
    title: 'Refresh a Blogger blog',
    description: 'Synchronizes one selected blog, or all connected blogs when blog_id is omitted. Preserves historical records for missing Blogger documents.',
    inputSchema: { blog_id: z.string().min(1).max(200).optional() }
  }, async ({ blog_id }) => {
    const userId = editorialMcpUserId();
    const active = await getActiveSelectedBlog(userId);
    if (blog_id && String(blog_id) !== String(active.blogger_blog_id)) {
      return result({ error: 'requested_blog_is_not_active', selected_blog_id: String(active.id) });
    }
    const refreshed = await refreshBloggerCatalog(userId, String(active.blogger_blog_id));
    return result(refreshed);
  });

  server.registerTool('search_editorial_catalog', {
    title: 'Search the active Blogger editorial catalog',
    description: 'Searches only the synchronized articles and pages of the one active blog selected in the app.',
    inputSchema: {
      query: z.string().min(1).max(500),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional()
    }
  }, async ({ query: text, limit }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at } = await refreshAndLoadCorpus(userId);
    const matches = selectEditorialContext(corpus, text, limit || 12);
    return result({
      query: text,
      refreshed_at,
      total_blogs: blogs.length,
      selected_blog: blogs[0] ? { id: String(blogs[0].id), name: blogs[0].name, url: blogs[0].url } : null,
      corpus_size: corpus.length,
      freshness: corpusFreshness(blogs),
      matches: matches.map(match => ({
        ...match,
        blog_name: corpus.find(item => String(item.id) === String(match.id) && item.document_type === match.document_type)?.blog_name || ''
      }))
    });
  });

  server.registerTool('get_article_details', {
    title: 'Get editorial document details',
    description: 'Retrieves a document from the authenticated user catalog by its internal database ID and type.',
    inputSchema: {
      document_id: z.string().min(1).max(30),
      document_type: z.enum(['article', 'page'])
    }
  }, async ({ document_id, document_type }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at } = await refreshAndLoadCorpus(userId);
    const item = getDocument(corpus, document_type, document_id);
    if (!item) return result({ error: 'document_not_found' });
    return result({
      ...item,
      freshness: corpusFreshness(blogs),
      content_text: String(item.content_text || '').slice(0, 30000)
    });
  });

  server.registerTool('find_related_articles', {
    title: 'Find related editorial documents',
    description: 'Finds related documents only within the active selected blog using title, body, and label evidence.',
    inputSchema: {
      document_id: z.string().min(1).max(30),
      document_type: z.enum(['article', 'page']),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional()
    }
  }, async ({ document_id, document_type, limit }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at } = await refreshAndLoadCorpus(userId);
    const source = getDocument(corpus, document_type, document_id);
    if (!source) return result({ error: 'document_not_found' });
    const related = selectEditorialContext(
      corpus.filter(item => !(item.document_type === document_type && String(item.id) === String(document_id))),
      [source.title, String(source.content_text || '').slice(0, 1500)].join(' '),
      limit || 10
    );
    return result({ source: { title: source.title, url: source.url, blog_name: source.blog_name },
      freshness: corpusFreshness(blogs), related });
  });

  server.registerTool('check_cannibalization', {
    title: 'Check a candidate topic for cannibalization',
    description: 'Compares a proposed topic/title only with the active selected blog catalog and explains evidence of overlap.',
    inputSchema: {
      query: z.string().min(1).max(500),
      title: z.string().max(300).optional()
    }
  }, async ({ query: queryText, title }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
    const brief = buildEditorialBrief({ corpus, query: queryText, sourceTitle: title || '', limit: 12 });
    const freshness = corpusFreshness(blogs);
    return result({
      refreshed_at,
      freshness,
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs, blogs[0]?.id),
      sync_complete: syncMatchesCatalog(sync, blogs, blogs[0]?.id),
      warning: syncMatchesCatalog(sync, blogs, blogs[0]?.id) ? editorialUseWarning(freshness.status) : 'Blogger catalog sync is incomplete. Do not rely on this editorial result.',
      classification: brief.cannibalization_findings.some(item => item.risk === 'HIGH')
        ? 'possible_cannibalization'
        : brief.relevant_documents.length ? 'partial_overlap_or_human_review' : 'new_opportunity_candidate',
      brief
    });
  });

  server.registerTool('get_editorial_opportunities', {
    title: 'Evaluate an editorial opportunity',
    description: 'Returns related documents and a cautious opportunity classification for a candidate news topic.',
    inputSchema: {
      topic: z.string().min(1).max(500),
      source_title: z.string().max(300).optional()
    }
  }, async ({ topic, source_title }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
    const brief = buildEditorialBrief({ corpus, query: topic, sourceTitle: source_title || '', limit: 12 });
    const highRisk = brief.cannibalization_findings.some(item => item.risk === 'HIGH');
    const freshness = corpusFreshness(blogs);
    const syncComplete = syncMatchesCatalog(sync, blogs, blogs[0]?.id);
    return result({
      refreshed_at,
      opportunity: highRisk ? 'possible_cannibalization'
        : brief.relevant_documents.length ? 'update_or_differentiate_existing'
          : 'new_opportunity_candidate',
      freshness,
      editorial_decision_safe: freshness.status === 'fresh' && syncComplete,
      sync_complete: syncComplete,
      warning: syncComplete ? editorialUseWarning(freshness.status) : 'Blogger catalog sync is incomplete. Do not rely on this editorial result.',
      recommended_next_step: highRisk
        ? 'Review the high-overlap articles and consider updating an existing article before creating a new URL.'
        : brief.relevant_documents.length
          ? 'Compare search intent and choose a clearly differentiated angle; consider updating an existing article.'
          : 'No close match was found in the synchronized catalog; validate the external news angle before briefing.',
      brief
    });
  });

  server.registerTool('get_editorial_brief', {
    title: 'Get a complete editorial brief',
    description: 'MANDATORY PRE-SEARCH GATE: requires the selected Blogger blog_id. Refreshes only that blog and analyzes only its existing articles and pages. If the selected blog is missing, refresh fails, or freshness is not fresh, do not proceed with external news research.',
    inputSchema: { blog_id: z.string().min(1).max(200), query: z.string().min(1).max(500), title: z.string().max(300).optional() }
  }, async ({ blog_id, query: queryText, title }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId, blog_id);
    const freshness = corpusFreshness(blogs);
    return result({
      total_blogs: blogs.length,
      corpus_size: corpus.length,
      refreshed_at,
      sync_summary: {
        total_blogs: blogs.length,
        total_documents: corpus.length,
        successful_blogs: Number(sync?.successful_blogs || 0),
        failed_blogs: Number(sync?.failed_blogs || 0)
      },
      must_check_before_external_news_research: true,
      freshness,
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs, blog_id),
      sync_complete: syncMatchesCatalog(sync, blogs, blog_id),
      selected_blog: blogs[0] ? { id: String(blogs[0].id), name: blogs[0].name, url: blogs[0].url } : null,
      warning: syncMatchesCatalog(sync, blogs, blog_id) ? editorialUseWarning(freshness.status) : 'Selected Blogger catalog sync is incomplete. Do not start external news research.',
      brief: buildEditorialBrief({ corpus, query: queryText, sourceTitle: title || '', limit: 12 })
    });
  });

  server.registerTool('get_blog_search_performance', {
    title: 'Analyze the selected blog growth in Google Search',
    description: 'Reads Search Console clicks, impressions, CTR and average position for the currently selected blog. Compares the latest complete period with the immediately preceding period. These are Google Search metrics, not Analytics page views. Never use another tenant or another selected blog.',
    inputSchema: {
      days: z.number().int().min(7).max(90).optional()
    }
  }, async ({ days }) => {
    const userId = editorialMcpUserId();
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
    const blog = blogs[0];
    if (!blog) return result({ available: false, reason: 'selected_blog_not_found' });
    const freshness = corpusFreshness(blogs);
    const syncComplete = syncMatchesCatalog(sync, blogs, blog.id);
    let performance = { available: false, reason: 'search_console_not_available' };
    try {
      performance = await loadSearchConsolePerformance(userId, blog, days || 28);
    } catch (error) {
      performance = {
        available: false,
        reason: error?.code === 'SEARCH_CONSOLE_SCOPE_REQUIRED'
          ? 'search_console_read_scope_missing'
          : String(error?.code || 'search_console_request_failed').slice(0, 120)
      };
    }

    if (performance.available) {
      const documentByUrl = new Map(corpus.map(item => [
        normalizedEditorialUrl(item.url),
        { title: item.title, document_type: item.document_type }
      ]).filter(([url]) => Boolean(url)));
      performance.pages = performance.pages.map(item => ({
        ...item,
        ...(documentByUrl.get(normalizedEditorialUrl(item.key)) || {})
      }));
    }

    let ga4 = { available: false, reason: 'ga4_data_unavailable', documents: [] };
    const ga4Results = await Promise.allSettled([
      loadGa4Pageviews(userId, String(blog.id), 'articles'),
      loadGa4Pageviews(userId, String(blog.id), 'pages')
    ]);
    if (ga4Results.some(item => item.status === 'fulfilled' && item.value?.available)) {
      const [articleViews, pageViews] = ga4Results.map(item =>
        item.status === 'fulfilled' ? item.value : { available: false, counts: new Map() });
      const documents = corpus.map(item => {
        const type = item.document_type === 'page' ? 'pages' : 'articles';
        const viewData = type === 'pages' ? pageViews : articleViews;
        const normalized = normalizeGa4Url(item.url);
        const key = normalized ? ga4PageviewKey(normalized.hostName, normalized.pagePath) : null;
        return {
          document_type: item.document_type,
          title: item.title,
          url: item.url,
          page_views_28d: viewData.available && key ? (viewData.counts.get(key) ?? null) : null,
          page_views_all_time: viewData.allTime?.available && key ? (viewData.allTime.counts.get(key) ?? null) : null,
          fetched_at: viewData.fetchedAt || null,
          stale: viewData.stale === true
        };
      });
      ga4 = {
        available: true,
        period: articleViews.period || pageViews.period || 'Últimos 28 dias',
        fetched_at: articleViews.fetchedAt || pageViews.fetchedAt || null,
        stale: articleViews.stale === true || pageViews.stale === true,
        all_time_available: articleViews.allTime?.available === true || pageViews.allTime?.available === true,
        documents: documents.sort((a, b) => (b.page_views_28d ?? -1) - (a.page_views_28d ?? -1)).slice(0, 50)
      };
    } else if (ga4Results.some(item => item.status === 'rejected')) {
      ga4 = { available: false, reason: 'ga4_report_request_failed', documents: [] };
    }

    const anyMetricsAvailable = performance.available === true || ga4.available === true;
    return result({
      available: anyMetricsAvailable,
      selected_blog: { id: String(blog.id), name: blog.name, url: blog.url },
      refreshed_at,
      freshness,
      sync_complete: syncComplete,
      editorial_decision_safe: anyMetricsAvailable && freshness.status === 'fresh' && syncComplete,
      warning: !anyMetricsAvailable
        ? 'Search Console e GA4 não forneceram métricas disponíveis. Não invente visualizações nem crescimento.'
        : freshness.status === 'fresh' && syncComplete
          ? 'Compare os períodos e interprete páginas com pouca amostra com cautela. Cliques do Google e visualizações GA4 são métricas diferentes.'
          : 'O catálogo do Blogger está desatualizado ou a sincronização está incompleta. Use as métricas como observação, não como base para criar novas URLs.',
      search_console: performance,
      ga4,
      catalog_documents: corpus.length
    });
  });

  return server;
}

export async function handleEditorialMcp(req, res) {
  if (!isEditorialMcpMethodAllowed(req.method)) {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  if (!isEditorialMcpOriginAllowed(req.headers.origin)) {
    res.status(403).json({ error: 'origin_not_allowed' });
    return;
  }
  if (!isEditorialMcpConfigured()) {
    res.status(503).json({ error: 'editorial_mcp_not_configured' });
    return;
  }
  if (!authorizeEditorialMcpRequest(req)) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  res.on('close', () => transport.close());
  try {
    await createServer().connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[editorial-mcp]', error?.message || 'request_failed');
    if (!res.headersSent) res.status(500).json({ error: 'editorial_mcp_internal_error' });
  }
}

export async function handleReadOnlyEditorialFeed(req, res) {
  const expected = String(process.env.EDITORIAL_FEED_TOKEN || '').trim();
  const supplied = String(req.query?.key || '');
  if (!expected || !supplied || !safeEqual(sha256(supplied), sha256(expected))) {
    return res.status(404).json({ error: 'not_found' });
  }
  if (String(req.method).toUpperCase() !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const userId = editorialMcpUserId();
  if (!userId) return res.status(503).json({ error: 'feed_not_configured' });
  try {
    const { blogs, corpus, sync, refreshed_at } = await refreshAndLoadCorpus(userId);
    const freshness = corpusFreshness(blogs);
    const queryText = String(req.query?.q || '').slice(0, 500);
    const brief = queryText
      ? buildEditorialBrief({ corpus, query: queryText, limit: 12 })
      : null;
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.json({
      online: true,
      read_only: true,
      refreshed_at,
      freshness,
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs, blogs[0]?.id),
      sync_complete: syncMatchesCatalog(sync, blogs, blogs[0]?.id),
      sync_summary: {
        total_blogs: blogs.length,
        discovered_blogs: Number(sync?.discovered_blogs || 0),
        attempted_blogs: Number(sync?.total_blogs || 0),
        successful_blogs: Number(sync?.successful_blogs || 0),
        failed_blogs: Number(sync?.failed_blogs || 0),
        total_documents: corpus.length
      },
      blogs: blogs.map(blog => ({
        name: blog.name, url: blog.url, synced_at: blog.synced_at,
        sync_status: blog.sync_status
      })),
      documents: corpus.map(item => ({
        type: item.document_type,
        blog: item.blog_name,
        title: item.title,
        url: item.url,
        published_at: item.published_at || null,
        updated_at: item.updated_at || null,
        labels: item.labels || [],
        excerpt: String(item.content_text || '').slice(0, 600)
      })),
      ...(brief ? { requested_topic: queryText, editorial_brief: brief } : {})
    });
  } catch (error) {
    console.error('[editorial-feed]', error?.code || 'feed_refresh_failed');
    if (error?.code === 'EDITORIAL_SYNC_SCHEMA_NOT_READY') {
      return res.status(503).json({
        online: false,
        editorial_decision_safe: false,
        error: 'feed_schema_not_ready',
        missing_schema_requirements: error.missingSchemaRequirements || [],
        message: 'The editorial sync database schema is incomplete. Apply the reviewed editorial sync migration before using this feed.'
      });
    }
    return res.status(503).json({
      online: false,
      editorial_decision_safe: false,
      error: 'feed_refresh_failed',
      message: 'The Blogger catalog could not be refreshed. Do not start external news research.'
    });
  }
}

export function getEditorialMcpConfig() {
  return { configured: isEditorialMcpConfigured() };
}
