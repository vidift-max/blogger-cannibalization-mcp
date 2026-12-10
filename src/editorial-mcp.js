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
  authenticateEditorialMcpRequest,
  editorialMcpUserId,
  syncFreshness,
  editorialUseWarning
} from './editorial-mcp-auth.js';
import { refreshBloggerCatalog } from './routes.js';

const MAX_RESULTS = 20;

async function loadCorpus(userId, selectedBlogId = null) {
  const blogsResult = await dbQuery(
    `SELECT id, blogger_blog_id, name, url, synced_at, sync_status,
            last_successful_sync_at, last_sync_error
     FROM blogs WHERE user_id=$1
       AND ($2::bigint IS NULL OR id=$2)
     ORDER BY name ASC`,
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

async function refreshAndLoadCorpus(userId) {
  // Editorial analysis follows exactly the one Blogger currently selected in the workspace.
  // The selected ID is read server-side; a client cannot widen the tenant or blog scope.
  const selected = await dbQuery(
    'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE LIMIT 1',
    [userId]
  );
  if (!selected.rows.length) {
    return { ...(await loadCorpus(userId)), sync: { total_blogs: 0, discovered_blogs: 0, successful_blogs: 0, failed_blogs: 0 }, refreshed_at: new Date().toISOString() };
  }
  const selectedBlogId = String(selected.rows[0].id);
  const refreshed = await refreshBloggerCatalog(userId, selectedBlogId);
  const sync = {
    total_blogs: Number(refreshed.total_blogs || 0),
    discovered_blogs: 1,
    successful_blogs: Number(refreshed.successful_blogs || 0),
    failed_blogs: Number(refreshed.failed_blogs || 0),
    results: [refreshed]
  };
  const loaded = await loadCorpus(userId, selectedBlogId);
  return { ...loaded, sync, refreshed_at: new Date().toISOString() };
}

function corpusFreshness(blogs) {
  if (!blogs.length) return { status: 'unknown', max_age_seconds: 86400 };
  const states = blogs.map(blog => syncFreshness(blog.synced_at));
  if (states.some(item => item.status === 'unknown')) return { status: 'unknown', max_age_seconds: 86400 };
  if (states.some(item => item.status === 'stale')) return { status: 'stale', max_age_seconds: 86400 };
  return { status: 'fresh', max_age_seconds: 86400 };
}

export function syncMatchesCatalog(sync, blogs) {
  const expected = Array.isArray(blogs) ? blogs.length : 0;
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

function createServer(userId) {
  const server = new McpServer(
    { name: 'blogger-editorial-central', version: '2.1.0' },
    {
      capabilities: { tools: {} },
      instructions: "MANDATORY EDITORIAL RULE: Before researching, browsing for, selecting, or drafting any story, call get_editorial_brief first. It refreshes and analyzes only the single Blogger currently selected as active in this customer's workspace, including every synchronized article and page in that Blogger. Never mix another connected Blogger into this editorial comparison. When the user changes the active Blogger, subsequent calls automatically use the newly selected Blogger. Do not begin external research if the selected Blogger fails to sync, its catalog is stale/unknown, or editorial_decision_safe is false. Never read or disclose another customer's data."
    }
  );

  server.registerTool('list_blogs', {
    title: 'List connected Bloggers for this account',
    description: "Lists all Bloggers connected to the authenticated account, with tenant-scoped catalog and sync state. The active Blogger is the sole editorial analysis scope and write destination.",
    inputSchema: {}
  }, async () => {
    const { blogs } = await loadCorpus(userId);
    return result({ total: blogs.length, blogs });
  });

  server.registerTool('get_sync_status', {
    title: 'Get editorial catalog sync status',
    description: 'Returns per-blog synchronization timestamps, failures, and recent sync attempts.',
    inputSchema: {}
  }, async () => {
    const [blogs, runs] = await Promise.all([
      dbQuery(
        `SELECT id, blogger_blog_id, name, synced_at, sync_status,
                sync_started_at, last_successful_sync_at, last_sync_error,
                sync_attempts, last_sync_posts_count, last_sync_pages_count
         FROM blogs WHERE user_id=$1 ORDER BY name ASC`, [userId]),
      dbQuery(
        `SELECT r.id, r.blog_id, b.name AS blog_name, r.status,
                r.started_at, r.finished_at, r.posts_seen, r.pages_seen,
                r.error_message
         FROM sync_runs r
         LEFT JOIN blogs b ON b.id=r.blog_id AND b.user_id=r.user_id
         WHERE r.user_id=$1 ORDER BY r.started_at DESC LIMIT 100`, [userId])
    ]);
    return result({ blogs: blogs.rows, recent_runs: runs.rows });
  });

  server.registerTool('refresh_blog', {
    title: 'Refresh a Blogger blog',
    description: "Synchronizes only the authenticated account's active Blogger. A supplied blog_id must identify that same active blog. Preserves historical records for missing Blogger documents.",
    inputSchema: { blog_id: z.string().min(1).max(200).optional() }
  }, async ({ blog_id }) => {
    const refreshed = await refreshBloggerCatalog(userId, blog_id || null);
    return result(refreshed);
  });

  server.registerTool('search_editorial_catalog', {
    title: 'Search the connected editorial catalog',
    description: "Searches synchronized articles and pages only in the currently selected active Blogger; never reads another account's catalog or another Blogger's content.",
    inputSchema: {
      query: z.string().min(1).max(500),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional()
    }
  }, async ({ query: text, limit }) => {
    const { blogs, corpus, refreshed_at } = await refreshAndLoadCorpus(userId);
    const matches = selectEditorialContext(corpus, text, limit || 12);
    return result({
      query: text,
      refreshed_at,
      total_blogs: blogs.length,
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
    description: 'Finds related documents only within the currently selected active Blogger using title, body, and label evidence.',
    inputSchema: {
      document_id: z.string().min(1).max(30),
      document_type: z.enum(['article', 'page']),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional()
    }
  }, async ({ document_id, document_type, limit }) => {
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
    description: 'Compares a proposed article topic/title with all articles and pages in the currently selected active Blogger and explains evidence of overlap.',
    inputSchema: {
      query: z.string().min(1).max(500),
      title: z.string().max(300).optional()
    }
  }, async ({ query: queryText, title }) => {
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
    const brief = buildEditorialBrief({ corpus, query: queryText, sourceTitle: title || '', limit: 12 });
    const freshness = corpusFreshness(blogs);
    return result({
      refreshed_at,
      freshness,
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs),
      sync_complete: syncMatchesCatalog(sync, blogs),
      warning: syncMatchesCatalog(sync, blogs) ? editorialUseWarning(freshness.status) : 'Blogger catalog sync is incomplete. Do not rely on this editorial result.',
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
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
    const brief = buildEditorialBrief({ corpus, query: topic, sourceTitle: source_title || '', limit: 12 });
    const highRisk = brief.cannibalization_findings.some(item => item.risk === 'HIGH');
    const freshness = corpusFreshness(blogs);
    const syncComplete = syncMatchesCatalog(sync, blogs);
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
    description: 'MANDATORY PRE-SEARCH GATE: call this tool before researching or selecting any finance/business news story. It refreshes only the Blogger currently selected in the customer's workspace, then reports existing article/page coverage, cannibalization risks inside that Blogger, occupied topics, and safe differentiated angles. If the selected Blogger fails to sync or freshness is not fresh, do not proceed with external news research.',
    inputSchema: { query: z.string().min(1).max(500), title: z.string().max(300).optional() }
  }, async ({ query: queryText, title }) => {
    const { blogs, corpus, refreshed_at, sync } = await refreshAndLoadCorpus(userId);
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
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs),
      sync_complete: syncMatchesCatalog(sync, blogs),
      warning: syncMatchesCatalog(sync, blogs) ? editorialUseWarning(freshness.status) : 'Blogger catalog sync is incomplete. Do not start external news research.',
      brief: buildEditorialBrief({ corpus, query: queryText, sourceTitle: title || '', limit: 12 })
    });
  });

  return server;
}

export async function reserveMonthlyMcpRequest(queryFn, userId) {
  const entitlement = await queryFn(
    `SELECT p.max_monthly_mcp_requests
     FROM user_subscriptions s JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
     WHERE s.user_id=$1
       AND (
         s.status='active'
         OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
         OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
       )
     LIMIT 1`,
    [userId]
  );
  if (!entitlement.rowCount) throw new Error('subscription_not_active');
  const limit = Number(entitlement.rows[0].max_monthly_mcp_requests);
  const reserved = await queryFn(
    `INSERT INTO usage_records(user_id,metric,period_start,quantity)
     VALUES($1,'mcp_requests',date_trunc('month',now())::date,1)
     ON CONFLICT(user_id,metric,period_start)
     DO UPDATE SET quantity=usage_records.quantity+1,updated_at=now()
     WHERE usage_records.quantity+1 <= $2
     RETURNING quantity`,
    [userId, limit]
  );
  if (!reserved.rowCount) throw new Error('monthly_mcp_quota_exceeded');
  return { used: Number(reserved.rows[0].quantity), limit };
}

export async function handleEditorialMcp(req, res, queryFn = dbQuery) {
  if (!isEditorialMcpMethodAllowed(req.method)) {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  if (!isEditorialMcpOriginAllowed(req.headers.origin)) {
    res.status(403).json({ error: 'origin_not_allowed' });
    return;
  }
  let authentication;
  try {
    authentication = await authenticateEditorialMcpRequest(req, queryFn);
  } catch (error) {
    console.error('[editorial-mcp-auth]', error?.code || 'credential_lookup_failed');
    res.status(503).json({ error: 'editorial_mcp_auth_unavailable' });
    return;
  }
  if (!authentication?.userId) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  if (!authentication.scopes?.includes('editorial:read')) {
    return res.status(403).json({ error: 'credential_scope_insufficient' });
  }

  try {
    await reserveMonthlyMcpRequest(queryFn, authentication.userId);
  } catch (error) {
    if (error.message === 'subscription_not_active') return res.status(403).json({ error: 'subscription_not_active' });
    if (error.message === 'monthly_mcp_quota_exceeded') return res.status(429).json({ error: 'monthly_mcp_quota_exceeded' });
    console.error('[editorial-mcp-entitlement]', error?.code || 'entitlement_check_failed');
    return res.status(503).json({ error: 'editorial_mcp_entitlement_unavailable' });
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  res.on('close', () => transport.close());
  try {
    await createServer(authentication.userId).connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[editorial-mcp]', error?.message || 'request_failed');
    if (!res.headersSent) res.status(500).json({ error: 'editorial_mcp_internal_error' });
  }
}

export async function handleReadOnlyEditorialFeed(req, res) {
  if (String(req.method).toUpperCase() !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  let authentication = null;
  try {
    authentication = await authenticateEditorialMcpRequest(req, dbQuery);
  } catch (error) {
    console.error('[editorial-feed-auth]', error?.code || 'credential_lookup_failed');
    return res.status(503).json({ error: 'feed_auth_unavailable' });
  }
  // Temporary compatibility for the existing owner's legacy read-only feed.
  // New customer feeds must use their own Authorization: Bearer credential.
  if (!authentication?.userId) {
    const expected = String(process.env.EDITORIAL_FEED_TOKEN || '').trim();
    const supplied = String(req.query?.key || '');
    if (expected && supplied && safeEqual(sha256(supplied), sha256(expected))) {
      const legacyUserId = editorialMcpUserId();
      if (legacyUserId) authentication = { userId: legacyUserId, legacy: true };
    }
  }
  if (!authentication?.userId) return res.status(404).json({ error: 'not_found' });
  if (!authentication.scopes?.includes('editorial:read')) return res.status(403).json({ error: 'credential_scope_insufficient' });
  const userId = authentication.userId;
  try {
    await reserveMonthlyMcpRequest(dbQuery, userId);
  } catch (error) {
    if (error.message === 'subscription_not_active') return res.status(403).json({ error: 'subscription_not_active' });
    if (error.message === 'monthly_mcp_quota_exceeded') return res.status(429).json({ error: 'monthly_mcp_quota_exceeded' });
    console.error('[editorial-feed-entitlement]', error?.code || 'entitlement_check_failed');
    return res.status(503).json({ error: 'feed_entitlement_unavailable' });
  }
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
      editorial_decision_safe: freshness.status === 'fresh' && syncMatchesCatalog(sync, blogs),
      sync_complete: syncMatchesCatalog(sync, blogs),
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
  return {
    configured: true,
    authentication: 'per_customer_bearer_token',
    legacyFallbackConfigured: isEditorialMcpConfigured()
  };
}
