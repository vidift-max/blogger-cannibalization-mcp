import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { query as dbQuery } from './db.js';
import { randomUUID } from 'node:crypto';
import { google } from 'googleapis';
import { encryptSecret } from './security.js';
import { oauthClient } from './blogger.js';
import { authForAdsenseUser } from './adsense-observatory-oauth.js';
import { classifyAdsenseApproval, classifyAdServingEvidence, detectAdCodeSignals } from './adsense-observatory.js';
import { decryptSecret } from './security.js';
import { buildEditorialIntelligenceDelivery } from './editorial-intelligence.js';
import { buildExistingResourceInventory } from './editorial-script-inventory.js';
import { buildEditorialBrief } from './editorial-brief.js';
import { selectEditorialContext } from './editorial-context.js';
import { normalizeExternalResearchQuestion, normalizeExternalMonetizationCase } from './external-ai-monetization-research.js';
import { isEditorialIntelligenceAdmin } from './editorial-intelligence-admin-auth.js';
import { refreshBloggerCatalog, authForUser, loadGa4Pageviews } from './routes.js';
import { normalizeGa4Url, ga4PageviewKey } from './ga4-pageviews.js';
import { buildSearchPerformanceRanges, compareSearchAnalyticsRows } from './editorial-performance.js';
import { syncFreshness, editorialUseWarning } from './editorial-mcp-auth.js';
import { isEditorialMcpOriginAllowed, isEditorialMcpMethodAllowed } from './editorial-mcp-auth.js';

const MAX_RESULTS = 20;
const result = value => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

function requireScope(auth, scope) {
  if (!auth.scopes.includes(scope)) {
    const error = new Error('insufficient_scope');
    error.code = 'EDITORIAL_MCP_INSUFFICIENT_SCOPE';
    throw error;
  }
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
  const siteResponse = await api.sites.list();
  const property = (siteResponse.data.siteEntry || [])
    .find(site => searchConsolePropertyMatches(site.siteUrl, host));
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

async function loadSelectedBlog(auth) {
  const selected = await dbQuery(
    `SELECT id,blogger_blog_id,name,url,synced_at,sync_status,
            last_successful_sync_at,last_sync_error
     FROM blogs WHERE id=$1 AND user_id=$2 LIMIT 1`,
    [auth.blogId, auth.userId]
  );
  if (!selected.rowCount || !selected.rows[0].blogger_blog_id) {
    const error = new Error('selected_blog_not_found');
    error.code = 'EDITORIAL_SELECTED_BLOG_NOT_FOUND';
    throw error;
  }
  return selected.rows[0];
}

async function refreshSelectedCorpus(auth) {
  const selectedBlog = await loadSelectedBlog(auth);
  const sync = await refreshBloggerCatalog(auth.userId, String(selectedBlog.blogger_blog_id));
  const verified = await dbQuery(
    `SELECT id,blogger_blog_id,name,url,synced_at,sync_status,
            last_successful_sync_at,last_sync_error
     FROM blogs WHERE id=$1 AND user_id=$2 LIMIT 1`,
    [auth.blogId, auth.userId]
  );
  if (verified.rowCount !== 1 || String(verified.rows[0].id) !== String(auth.blogId)) {
    const error = new Error('selected_blog_not_found');
    error.code = 'EDITORIAL_SELECTED_BLOG_NOT_FOUND';
    throw error;
  }
  const schema = await dbQuery(
    `SELECT table_name,column_name FROM information_schema.columns
     WHERE table_schema=current_schema()
       AND table_name IN ('posts','pages') AND column_name='availability_status'`
  );
  const pageTable = await dbQuery(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema=current_schema() AND table_name='pages' LIMIT 1`
  );
  const hasPostAvailability = schema.rows.some(row => row.table_name === 'posts');
  const hasPageAvailability = schema.rows.some(row => row.table_name === 'pages');
  const postFilter = hasPostAvailability ? " AND availability_status='available'" : '';
  const pageFilter = hasPageAvailability ? " AND availability_status='available'" : '';
  const [posts,pages] = await Promise.all([
    dbQuery(
      `SELECT id,blog_id,blogger_post_id AS blogger_document_id,title,url,
              content_html,content_text,labels,updated_at,published_at
       FROM posts WHERE user_id=$1 AND blog_id=$2${postFilter}`,
      [auth.userId, auth.blogId]
    ),
    pageTable.rowCount ? dbQuery(
      `SELECT id,blog_id,blogger_page_id AS blogger_document_id,title,url,
              content_html,content_text,updated_at
       FROM pages WHERE user_id=$1 AND blog_id=$2${pageFilter}`,
      [auth.userId, auth.blogId]
    ) : Promise.resolve({ rows: [] })
  ]);
  const blog = verified.rows[0];
  const corpus = [
    ...posts.rows.map(row => ({ ...row, document_type:'article', blog_name:blog.name||'', blog_url:blog.url||'', labels:row.labels||[] })),
    ...pages.rows.map(row => ({ ...row, document_type:'page', blog_name:blog.name||'', blog_url:blog.url||'', labels:[] }))
  ];
  const syncComplete = Number(sync?.total_blogs) === 1 &&
    Number(sync?.successful_blogs) === 1 && Number(sync?.failed_blogs||0) === 0 &&
    Array.isArray(sync?.results) && sync.results.length === 1 &&
    sync.results[0].status === 'success';
  const freshness = syncFreshness(blog.synced_at);
  return { blog, corpus, sync, syncComplete, freshness, catalogSchemaComplete:pageTable.rowCount===1, refreshedAt:new Date().toISOString() };
}

function createSelectedBlogServer(auth) {
  const server = new McpServer(
    { name:'blogger-editorial-central', version:'2.2.0' },
    {
      capabilities:{ tools:{} },
      instructions:'This connection is permanently scoped to exactly one Blogger selected and approved by its owner during OAuth consent. Never ask for or accept a blog_id. All tools read only this authorized Blogger. For article/page creation or review, call get_selected_blog_intelligence with the selected mode and content type. Keep official rules, good practices, observed patterns and hypotheses separate. JavaScript recommendations require complete catalog, theme and existing-script inventories. Do not publish, edit, delete, change settings, or access other blogs. Before external topic research, call get_selected_blog_editorial_brief and proceed only when editorial_decision_safe is true. When editorial:monetization:read is granted, call get_selected_blog_adsense_status before monetization advice only if the owner also enabled private AdSense assistance for this Blogger; if that consent is absent, explain that the owner must enable it first. Distinguish site readiness, ad code, ad requests, impressions and earnings. When editorial:monetization:submit is granted and the owner explicitly asks to record an observation, use submit_monetization_observation. Keep it private unless the owner separately enabled collective-learning consent and explicitly requested anonymized review; never publish or share an individual observation automatically. For external AI monetization research, use available public web research features or explicit voluntary material; never claim access to private ChatGPT/GPT/Claude conversations or all third-party AI sessions. When platform:external-ai-research:submit is granted, register sourced structured findings with submit_external_ai_monetization_case; preserve unknown counts as unknown and require a basis for any article count. Only use get_approved_external_ai_monetization_findings for reusable findings. When editorial:performance:read is granted, call get_selected_blog_search_performance before growth or article-selection advice; distinguish Search clicks from GA4 page views, use available web search to research Google-indexed niche sites and current news, disclose when unavailable, never invent competitor traffic, and balance proven topics with emerging opportunities without cannibalization. Admin review requires the explicit platform admin allowlist and admin scope.'
    }
  );

  server.registerTool('get_selected_blog_status', {
    title:'Get authorized Blogger status',
    description:'Returns the name, URL, and synchronization status of the single Blogger approved for this AI connection.',
    inputSchema:{}
  }, async () => {
    requireScope(auth,'editorial:catalog:read');
    const blog=await loadSelectedBlog(auth);
    return result({ blog:{id:String(blog.id),name:blog.name,url:blog.url},sync_status:blog.sync_status,last_synced_at:blog.synced_at,last_successful_sync_at:blog.last_successful_sync_at,last_sync_error:blog.last_sync_error });
  });

  server.registerTool('create_external_ai_research_question', {
    title:'Create an external AI monetization research question',
    description:'Creates a tenant-audited research question about public or voluntarily shared experiences using ChatGPT, Claude or other AI site/article builders. It does not query private conversations or other users.',
    inputSchema:{
      question:z.string().min(10).max(1200),
      niche:z.string().max(120).optional(),
      provider_focus:z.enum(['any','openai_chatgpt','anthropic_claude','other_ai','multi_provider']).optional()
    }
  }, async (input) => {
    requireScope(auth,'platform:external-ai-research:submit');
    const safe=normalizeExternalResearchQuestion(input);
    await loadSelectedBlog(auth);
    const id=randomUUID();
    await dbQuery(
      `INSERT INTO external_ai_monetization_research_jobs
        (id,user_id,blog_id,question,niche,provider_focus)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [id,auth.userId,auth.blogId,safe.question,safe.niche,safe.providerFocus]
    );
    return result({created:true,research_job_id:id,status:'open',
      note:'Research must use public sources or voluntary contributions. The MCP cannot access private conversations or query every third-party GPT/Claude session.'});
  });

  server.registerTool('submit_external_ai_monetization_case', {
    title:'Submit an external AI monetization case for review',
    description:'Stores a structured summary from a public source or voluntary contribution about a site/article created with ChatGPT, Claude or another AI. It records article/page counts only when the source states them. All submissions remain pending review and are not automatically shared as approved knowledge.',
    inputSchema:{
      research_job_id:z.string().uuid().optional(),
      source_url:z.string().url().max(1000).optional(),
      source_title:z.string().min(3).max(300),
      source_type:z.enum(['public_case','voluntary_submission','official_document']).optional(),
      ai_provider:z.enum(['openai_chatgpt','anthropic_claude','other_ai','multi_provider','unknown']).optional(),
      creation_platform:z.string().max(160).optional(),
      niche:z.string().max(120).optional(),
      site_type:z.string().max(120).optional(),
      reported_result:z.enum(['approved','rejected','under_review','unknown']).optional(),
      article_count:z.number().int().min(0).max(100000).optional(),
      page_count:z.number().int().min(0).max(100000).optional(),
      article_count_basis:z.string().max(500).optional(),
      content_factors:z.array(z.string().min(1).max(180)).max(12).optional(),
      rejection_reasons:z.array(z.string().min(1).max(180)).max(12).optional(),
      changes_before_result:z.array(z.string().min(1).max(180)).max(12).optional(),
      evidence_summary:z.string().min(20).max(3000),
      event_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      evidence_level:z.enum(['official_verified','public_documented','voluntary_unverified','model_hypothesis']).optional()
    }
  }, async (input) => {
    requireScope(auth,'platform:external-ai-research:submit');
    const safe=normalizeExternalMonetizationCase(input);
    await loadSelectedBlog(auth);
    if(input.research_job_id) {
      const job=await dbQuery(
        `SELECT id FROM external_ai_monetization_research_jobs
         WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND status='open' LIMIT 1`,
        [input.research_job_id,auth.userId,auth.blogId]
      );
      if(!job.rowCount)return result({saved:false,error:'research_job_not_found'});
    }
    const id=randomUUID();
    await dbQuery(
      `INSERT INTO external_ai_monetization_cases
        (id,research_job_id,submitted_by_user_id,submitted_for_blog_id,source_url,source_title,
         source_type,ai_provider,creation_platform,niche,site_type,reported_result,article_count,
         page_count,article_count_basis,content_factors,rejection_reasons,changes_before_result,
         evidence_summary,event_date,evidence_level,review_status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,
         $18::jsonb,$19,$20,$21,'pending_review')`,
      [id,input.research_job_id||null,auth.userId,auth.blogId,safe.sourceUrl,safe.sourceTitle,
       safe.sourceType,safe.aiProvider,safe.creationPlatform,safe.niche,safe.siteType,
       safe.reportedResult,safe.articleCount,safe.pageCount,safe.articleCountBasis,
       JSON.stringify(safe.contentFactors),JSON.stringify(safe.rejectionReasons),
       JSON.stringify(safe.changesBeforeResult),safe.evidenceSummary,safe.eventDate,safe.evidenceLevel]
    );
    return result({saved:true,case_id:id,review_status:'pending_review',
      article_count_recorded:safe.articleCount!==null,
      note:'Submission is not approved knowledge. Review and source verification are required before delivery to any editorial agent. No private conversation or personal account data should be submitted.'});
  });

  server.registerTool('list_my_external_ai_research_questions', {
    title:'List my external AI research questions',
    description:'Lists research questions created by the owner for this one OAuth-authorized Blogger, including the number of submitted cases. Does not expose other users or blogs.',
    inputSchema:{limit:z.number().int().min(1).max(50).optional()}
  }, async ({limit}) => {
    requireScope(auth,'platform:external-ai-research:read');
    await loadSelectedBlog(auth);
    const jobs=await dbQuery(
      `SELECT j.id,j.question,j.niche,j.provider_focus,j.status,j.created_at,j.updated_at,
              (SELECT count(*)::int FROM external_ai_monetization_cases c
               WHERE c.research_job_id=j.id AND c.submitted_by_user_id=j.user_id
                 AND c.submitted_for_blog_id=j.blog_id) AS submitted_case_count
       FROM external_ai_monetization_research_jobs j
       WHERE j.user_id=$1 AND j.blog_id=$2
       ORDER BY j.created_at DESC LIMIT $3`,
      [auth.userId,auth.blogId,limit||20]
    );
    return result({count:jobs.rowCount,research_questions:jobs.rows});
  });

  server.registerTool('list_my_external_ai_monetization_submissions', {
    title:'List my external AI monetization submissions',
    description:'Lists only this owner’s submitted cases for the one OAuth-authorized Blogger, including pending, approved, rejected or withdrawn review status.',
    inputSchema:{limit:z.number().int().min(1).max(50).optional()}
  }, async ({limit}) => {
    requireScope(auth,'platform:external-ai-research:read');
    await loadSelectedBlog(auth);
    const cases=await dbQuery(
      `SELECT id,research_job_id,source_url,source_title,source_type,ai_provider,niche,site_type,
              reported_result,article_count,page_count,article_count_basis,evidence_summary,
              event_date,evidence_level,review_status,reviewed_at,created_at,updated_at
       FROM external_ai_monetization_cases
       WHERE submitted_by_user_id=$1 AND submitted_for_blog_id=$2
       ORDER BY created_at DESC LIMIT $3`,
      [auth.userId,auth.blogId,limit||20]
    );
    return result({count:cases.rowCount,submissions:cases.rows});
  });

  server.registerTool('get_approved_external_ai_monetization_findings', {
    title:'Get approved external AI monetization findings',
    description:'Returns only independently reviewed findings from public or voluntarily shared sources. Excludes pending/rejected submissions and never exposes submitter identity.',
    inputSchema:{
      niche:z.string().max(120).optional(),
      ai_provider:z.enum(['openai_chatgpt','anthropic_claude','other_ai','multi_provider','unknown']).optional(),
      limit:z.number().int().min(1).max(20).optional()
    }
  }, async ({niche,ai_provider,limit}) => {
    requireScope(auth,'platform:external-ai-research:read');
    await loadSelectedBlog(auth);
    const found=await dbQuery(
      `SELECT id,source_url,source_title,source_type,ai_provider,creation_platform,niche,site_type,
              reported_result,article_count,page_count,article_count_basis,content_factors,
              rejection_reasons,changes_before_result,evidence_summary,event_date,evidence_level,
              reviewed_at,created_at
       FROM external_ai_monetization_approved_findings
       WHERE ($1::text IS NULL OR lower(niche)=lower($1))
         AND ($2::text IS NULL OR ai_provider=$2)
       ORDER BY reviewed_at DESC,created_at DESC LIMIT $3`,
      [niche||null,ai_provider||null,limit||10]
    );
    return result({count:found.rowCount,findings:found.rows,
      note:'Only reviewed and approved cases are returned. Article counts are descriptive observations, never universal AdSense thresholds or guarantees.'});
  });

  server.registerTool('list_external_ai_monetization_cases_for_review', {
    title:'List external AI monetization cases for platform review',
    description:'Platform-admin-only queue of public-source or voluntary external AI monetization case submissions. Does not expose submitter identity or private account data.',
    inputSchema:{limit:z.number().int().min(1).max(50).optional()}
  }, async ({limit}) => {
    requireScope(auth,'platform:external-ai-research:admin');
    if(!isEditorialIntelligenceAdmin(auth.userId,process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS)) {
      return result({available:false,error:'platform_admin_required'});
    }
    const pending=await dbQuery(
      `SELECT id,source_url,source_title,source_type,ai_provider,creation_platform,niche,site_type,
              reported_result,article_count,page_count,article_count_basis,content_factors,
              rejection_reasons,changes_before_result,evidence_summary,event_date,evidence_level,created_at
       FROM external_ai_monetization_cases
       WHERE review_status='pending_review'
       ORDER BY created_at ASC LIMIT $1`,
      [limit||20]
    );
    return result({count:pending.rowCount,cases:pending.rows,
      note:'Review the public source and evidence summary. Do not approve unsupported claims or treat article count as an AdSense threshold.'});
  });

  server.registerTool('review_external_ai_monetization_case', {
    title:'Approve or reject an external AI monetization case',
    description:'Platform-admin-only review action. Approval makes only the reviewed, non-identifying case summary available through the approved-findings tool.',
    inputSchema:{case_id:z.string().uuid(),decision:z.enum(['approved','rejected'])}
  }, async ({case_id,decision}) => {
    requireScope(auth,'platform:external-ai-research:admin');
    if(!isEditorialIntelligenceAdmin(auth.userId,process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS)) {
      return result({reviewed:false,error:'platform_admin_required'});
    }
    const reviewed=await dbQuery(
      `UPDATE external_ai_monetization_cases
       SET review_status=$2,reviewer_user_id=$3,reviewed_at=now(),updated_at=now()
       WHERE id=$1 AND review_status='pending_review'
       RETURNING id,review_status,reviewed_at`,
      [case_id,decision,auth.userId]
    );
    if(!reviewed.rowCount)return result({reviewed:false,error:'pending_case_not_found'});
    return result({reviewed:true,...reviewed.rows[0],
      note:decision==='approved'?'The reviewed case is now available without submitter identity.':'The case is excluded from approved research findings.'});
  });

  server.registerTool('get_selected_blog_layout_inspection_status', {
    title:'Get authorized Layout inspection status',
    description:'Read-only status for the Layout Camera companion connected to this OAuth-authorized Blogger. Returns only the latest active capture run and its pause/resume/stop state; never returns tokens, mission payloads, screenshots, or Blogger mutation controls.',
    inputSchema:{}
  }, async () => {
    requireScope(auth,'editorial:catalog:read');
    try {
      await loadSelectedBlog(auth);
      const active=await dbQuery(
        `SELECT r.id,r.status,r.created_at,
                COALESCE(c.state,'running') AS control_state,
                COALESCE(c.revision,0) AS control_revision,
                c.updated_at AS control_updated_at
         FROM guided_layout_capture_runs r
         LEFT JOIN guided_layout_capture_companion_controls c
           ON c.user_id=r.user_id AND c.blog_id=r.blog_id
          AND c.capture_run_id=r.id
         WHERE r.user_id=$1 AND r.blog_id=$2 AND r.status='active'
         ORDER BY r.created_at DESC
         LIMIT 1`,
        [auth.userId,auth.blogId]
      );
      if(!active.rowCount) {
        return result({available:true,active:false,blog_id:String(auth.blogId),
          message:'No active Layout inspection run is connected.'});
      }
      const run=active.rows[0];
      return result({
        available:true,active:true,blog_id:String(auth.blogId),
        capture_run_id:run.id,run_status:run.status,
        control_state:run.control_state,
        control_revision:Number(run.control_revision),
        control_updated_at:run.control_updated_at,
        created_at:run.created_at,
        read_only:true,
        note:'Status only. It cannot start browser actions or change Blogger content.'
      });
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703') {
        return result({available:false,active:false,reason:'layout_companion_schema_pending',
          note:'The Layout companion database schema is not installed on this environment.'});
      }
      throw error;
    }
  });

  async function setSelectedBlogLayoutInspectionControl(state) {
    requireScope(auth,'editorial:layout:control');
    await loadSelectedBlog(auth);
    let saved;
    try {
      saved = await dbQuery(
        `INSERT INTO guided_layout_capture_companion_controls
           (user_id,blog_id,capture_run_id,state,revision,updated_at)
         SELECT r.user_id,r.blog_id,r.id,$3,1,now()
         FROM guided_layout_capture_runs r
         JOIN editorial_selected_blogs selected
           ON selected.user_id=r.user_id AND selected.blog_id=r.blog_id
         WHERE r.user_id=$1 AND r.blog_id=$2 AND r.status='active'
         ORDER BY r.created_at DESC LIMIT 1
         ON CONFLICT (user_id,blog_id,capture_run_id)
         DO UPDATE SET state=EXCLUDED.state,
           revision=guided_layout_capture_companion_controls.revision+1,
           updated_at=now()
         WHERE guided_layout_capture_companion_controls.state <> 'stopped'
         RETURNING capture_run_id,state,revision,updated_at`,
        [auth.userId,auth.blogId,state]
      );
    } catch(error) {
      if(error?.code==='42P01') {
        return {available:false,reason:'layout_companion_schema_pending',read_only_blogger:true};
      }
      throw error;
    }
    if(!saved.rowCount) {
      return {available:false,reason:'no_active_run_or_control_already_stopped',read_only_blogger:true};
    }
    return {available:true,...saved.rows[0],read_only_blogger:true,
      note:'Only the companion capture session was controlled. No Blogger content or settings were changed.'};
  }

  server.registerTool('pause_selected_blog_layout_inspection', {
    title:'Pause Layout inspection',
    description:'Pauses the active Layout Camera companion session for the OAuth-approved Blogger. Requires editorial:layout:control. Does not interact with or modify Blogger content.',
    inputSchema:{}
  }, async () => result(await setSelectedBlogLayoutInspectionControl('paused')));

  server.registerTool('resume_selected_blog_layout_inspection', {
    title:'Resume Layout inspection',
    description:'Resumes the active Layout Camera companion session. The user must still grant screen capture permission again locally. Requires editorial:layout:control. Does not interact with or modify Blogger content.',
    inputSchema:{}
  }, async () => result(await setSelectedBlogLayoutInspectionControl('running')));

  server.registerTool('stop_selected_blog_layout_inspection', {
    title:'Stop Layout inspection',
    description:'Permanently stops the active Layout Camera companion session; stopped sessions cannot be resumed. Requires editorial:layout:control. Does not interact with or modify Blogger content.',
    inputSchema:{}
  }, async () => result(await setSelectedBlogLayoutInspectionControl('stopped')));

  server.registerTool('get_selected_blog_sync_status', {
    title:'Get authorized Blogger sync status',
    description:'Returns synchronization history for the one Blogger approved for this connection.',
    inputSchema:{}
  }, async () => {
    requireScope(auth,'editorial:sync:read');
    const blog=await loadSelectedBlog(auth);
    const runs=await dbQuery(
      `SELECT id,status,started_at,finished_at,posts_seen,pages_seen,error_message
       FROM sync_runs WHERE user_id=$1 AND blog_id=$2
       ORDER BY started_at DESC LIMIT 10`,
      [auth.userId,auth.blogId]
    );
    return result({blog:{name:blog.name,url:blog.url,sync_status:blog.sync_status,synced_at:blog.synced_at},recent_runs:runs.rows});
  });

  server.registerTool('get_selected_blog_catalog_summary', {
    title:'Get authorized Blogger catalog summary',
    description:'Refreshes and summarizes articles and pages from only the Blogger approved for this connection.',
    inputSchema:{}
  }, async () => {
    requireScope(auth,'editorial:catalog:read');
    const {blog,corpus,syncComplete,freshness,refreshedAt}=await refreshSelectedCorpus(auth);
    return result({blog:{name:blog.name,url:blog.url},refreshed_at:refreshedAt,article_count:corpus.filter(x=>x.document_type==='article').length,page_count:corpus.filter(x=>x.document_type==='page').length,total_documents:corpus.length,sync_complete:syncComplete,freshness});
  });

  server.registerTool('search_selected_blog_catalog', {
    title:'Search authorized Blogger catalog',
    description:'Searches only articles and pages in the single Blogger approved for this connection.',
    inputSchema:{query:z.string().min(1).max(500),limit:z.number().int().min(1).max(MAX_RESULTS).optional()}
  }, async ({query,limit}) => {
    requireScope(auth,'editorial:catalog:read');
    const {blog,corpus,syncComplete,freshness,refreshedAt}=await refreshSelectedCorpus(auth);
    const matches=selectEditorialContext(corpus,query,limit||12);
    return result({query,blog:{name:blog.name,url:blog.url},refreshed_at:refreshedAt,total_documents:corpus.length,sync_complete:syncComplete,freshness,matches});
  });

  server.registerTool('get_selected_document', {
    title:'Get authorized Blogger document',
    description:'Retrieves one article or page by its internal document ID, but only if it belongs to the Blogger approved for this connection.',
    inputSchema:{document_id:z.string().min(1).max(30),document_type:z.enum(['article','page'])}
  }, async ({document_id,document_type}) => {
    requireScope(auth,'editorial:catalog:read');
    const {blog,corpus,freshness,syncComplete}=await refreshSelectedCorpus(auth);
    const item=corpus.find(row=>row.document_type===document_type&&String(row.id)===String(document_id));
    if(!item)return result({error:'document_not_found'});
    return result({blog:{name:blog.name,url:blog.url},freshness,sync_complete:syncComplete,document:{...item,content_text:String(item.content_text||'').slice(0,30000)}});
  });

  server.registerTool('get_selected_blog_editorial_brief', {
    title:'Get authorized Blogger editorial brief',
    description:'MANDATORY PRE-RESEARCH GATE. Checks cannibalization using only articles and pages from the one Blogger approved during OAuth consent. No blog identifier is accepted from the caller.',
    inputSchema:{topic:z.string().min(1).max(500),source_title:z.string().max(300).optional()}
  }, async ({topic,source_title}) => {
    requireScope(auth,'editorial:catalog:read');
    const {blog,corpus,sync,syncComplete,freshness,refreshedAt}=await refreshSelectedCorpus(auth);
    const brief=buildEditorialBrief({corpus,query:topic,sourceTitle:source_title||'',limit:12});
    const safe=freshness.status==='fresh'&&syncComplete;
    return result({blog:{name:blog.name,url:blog.url},refreshed_at:refreshedAt,total_documents:corpus.length,sync_complete:syncComplete,freshness,editorial_decision_safe:safe,must_check_before_external_research:true,warning:safe?null:'The authorized Blogger catalog could not be fully refreshed or its freshness is unknown. Do not start external research.',brief});
  });


  server.registerTool('get_selected_blog_intelligence', {
    title:'Get reviewed editorial intelligence for this Blogger',
    description:'Delivers approved anonymized platform knowledge for the one OAuth-authorized Blogger, including AdSense evidence classifications and advanced resource guidance. JavaScript recommendations are blocked unless the full article/page catalog, saved theme XML and existing script inventory are complete. Read-only; never edits or publishes Blogger content.',
    inputSchema:{ mode:z.enum(['standard','advanced']), content_type:z.enum(['article','page']) }
  }, async ({mode,content_type}) => {
    requireScope(auth,'editorial:catalog:read');
    try {
      const {blog,corpus,syncComplete,freshness,catalogSchemaComplete}=await refreshSelectedCorpus(auth);
      const catalogComplete=syncComplete===true&&freshness.status==='fresh'&&catalogSchemaComplete===true;
      const profileResult=await dbQuery(
        'SELECT confirmed_profile,detected_profile,scan_status FROM editorial_blog_profiles WHERE user_id=$1 AND blog_id=$2 LIMIT 1',
        [auth.userId,auth.blogId]
      );
      const profileRow=profileResult.rows[0]||{};
      const profile=profileRow.confirmed_profile?.niche?profileRow.confirmed_profile:(profileRow.detected_profile||{});
      const niche=String(profile?.niche||'general').slice(0,80).toLowerCase();
      const knowledgeResult=await dbQuery(
        `SELECT id,category,kind,title,summary,guidance,niches,tags,evidence,asset,advanced_only,status,visibility
         FROM editorial_intelligence_knowledge
         WHERE status='approved' AND visibility='shared_anonymized'
           AND (cardinality(niches)=0 OR $1=ANY(niches) OR 'general'=ANY(niches))
         ORDER BY advanced_only ASC,updated_at DESC LIMIT 500`,
        [niche]
      );
      let cohortKnowledge=[];
      let monetizationCohortsAvailable=false;
      try {
        const cohorts=await dbQuery(
          `SELECT id::text AS id,niche,cohort_size,pattern_summary,supporting_evidence,
                  confidence,observation_window_end,updated_at
           FROM editorial_monetization_cohorts
           WHERE status='approved' AND cohort_size>=5
             AND (niche=$1 OR niche='general')
             AND (
               SELECT COUNT(DISTINCT observation.blog_id)
               FROM editorial_monetization_cohort_members member
               JOIN editorial_monetization_observations observation
                 ON observation.id=member.observation_id
               JOIN editorial_monetization_learning_consents consent
                 ON consent.user_id=observation.user_id
                AND consent.blog_id=observation.blog_id AND consent.revoked_at IS NULL
               WHERE member.cohort_id=editorial_monetization_cohorts.id
                 AND observation.status='approved_for_aggregation'
                 AND observation.share_anonymized=TRUE
                 AND observation.consented_at IS NOT NULL
             )>=5
           ORDER BY updated_at DESC LIMIT 30`,
          [niche]
        );
        cohortKnowledge=cohorts.rows.map(item=>({
          id:'monetization-cohort-'+item.id,
          category:'adsense-monetization',
          kind:'observed_pattern',
          title:'Padrões observacionais de monetização — '+item.niche,
          summary:item.pattern_summary,
          guidance:'Use como evidência agregada e descritiva de uma coorte consentida com pelo menos cinco blogs distintos. Não trate coexistência como causalidade, requisito de aprovação ou política oficial do Google. Compare com as evidências deste blog antes de recomendar mudanças.',
          niches:[item.niche],
          tags:['adsense','monetization','observational-cohort'],
          evidence:{
            source_label:'Coorte agregada e aprovada de observações anonimizadas',
            source_url:null,
            verified_at:item.observation_window_end||item.updated_at?.toISOString?.()||null,
            confidence:item.confidence||'medium',
            note:'Coorte com '+Number(item.cohort_size)+' blogs; somente contagens e estados agregados são entregues.',
            approval_state_counts:item.supporting_evidence?.approval_state_counts||{},
            ad_serving_state_counts:item.supporting_evidence?.ad_serving_state_counts||{},
            historical_article_count_sample_size:Number(item.supporting_evidence?.historical_article_count_sample_size||0),
            median_verified_historical_article_count:item.supporting_evidence?.median_verified_historical_article_count??null
          },
          asset:null,advanced_only:false,status:'approved',visibility:'shared_anonymized'
        }));
        monetizationCohortsAvailable=true;
      } catch(error) {
        if(error?.code!=='42P01'&&error?.code!=='42703')throw error;
      }
      const themeResult=await dbQuery(
        `SELECT encrypted_xml,created_at FROM blogger_theme_architectures
         WHERE user_id=$1 AND blog_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1`,
        [auth.userId,auth.blogId]
      );
      let themeXml=null;
      if(themeResult.rowCount){
        try { themeXml=decryptSecret(themeResult.rows[0].encrypted_xml); }
        catch { themeXml=null; }
      }
      const scriptInventory=buildExistingResourceInventory({
        documents:corpus, themeXml,
        themeAvailable:typeof themeXml==='string'&&themeXml.length>0,
        catalogComplete
      });
      const delivery=buildEditorialIntelligenceDelivery({
        mode, contentType:content_type, niche,
        blog:{name:blog.name,url:blog.url},
        catalog:{complete:catalogComplete,fresh:freshness.status==='fresh',
          expected_documents:corpus.length,scanned_documents:corpus.length},
        theme:{available:scriptInventory.theme_scanned,complete:scriptInventory.theme_scanned},
        scripts:scriptInventory,knowledge:[...knowledgeResult.rows,...cohortKnowledge],
        adsense:{account_status_available:false,reason:'adsense_account_api_not_connected',
          note:'No approval status, ad serving status, impressions or revenue is inferred from the content catalog.'}
      });
      await dbQuery(
        `INSERT INTO editorial_intelligence_delivery_events
         (user_id,blog_id,mode,content_type,knowledge_count,catalog_complete,javascript_ready)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [auth.userId,auth.blogId,mode,content_type,delivery.knowledge_count,
          delivery.inventory.catalog_complete,delivery.javascript_recommendations_allowed]
      );
      return result({available:true,blog:{name:blog.name,url:blog.url,niche},
        refreshed_at:new Date().toISOString(),catalog_freshness:freshness,
        sync_complete:syncComplete,catalog_schema_complete:catalogSchemaComplete,
        resource_inventory:{...scriptInventory,inline_script_fingerprints_omitted:true},...delivery,monetization_cohorts_available:monetizationCohortsAvailable});
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703') return result({
        available:false,reason:'editorial_intelligence_schema_pending',
        note:'Required intelligence or blog-profile schema is pending. No fallback or cross-tenant lookup is used.'
      });
      throw error;
    }
  });


  server.registerTool('get_selected_blog_adsense_status', {
    title:'Check AdSense status for this Blogger',
    description:'Uses the owner-authorized, separate AdSense read-only connection to check this Blogger site status and recent report activity. Counts current articles/pages only when the synchronized catalog is complete. Never infers historical approval date or article count.',
    inputSchema:{}
  }, async () => {
    requireScope(auth,'editorial:monetization:read');
    try {
      const assistanceConsent=await dbQuery(
        `SELECT 1 FROM editorial_adsense_assistance_consents
         WHERE user_id=$1 AND blog_id=$2 AND revoked_at IS NULL LIMIT 1`,
        [auth.userId,auth.blogId]
      );
      if(!assistanceConsent.rowCount) {
        return result({
          available:false,
          reason:'adsense_assistance_consent_required',
          note:'The owner must enable private AdSense assistance for this selected Blogger before the MCP can read its AdSense status.'
        });
      }
      const {blog,corpus,syncComplete,freshness}=await refreshSelectedCorpus(auth);
      const googleAuth=await authForAdsenseUser({
        userId:auth.userId,
        query:dbQuery,
        oauthClient,
        encryptSecret,
        decryptSecret
      });
      const api=google.adsense({version:'v2',auth:googleAuth});
      const host=new URL(blog.url).hostname.toLowerCase().replace(/^www\./,'');
      const accounts=[];
      let accountPageToken;
      do {
        const response=await api.accounts.list({pageSize:100,pageToken:accountPageToken});
        accounts.push(...(response.data.accounts||[]));
        accountPageToken=response.data.nextPageToken||undefined;
      } while(accountPageToken&&accounts.length<1000);
      const matches=[];
      for(const account of accounts) {
        let pageToken;
        do {
          const response=await api.accounts.sites.list({parent:account.name,pageSize:100,pageToken});
          for(const site of response.data.sites||[]) {
            const siteHost=String(site.domain||'').toLowerCase().replace(/^www\./,'');
            if(siteHost===host)matches.push({account,site});
          }
          pageToken=response.data.nextPageToken||undefined;
        } while(pageToken);
      }
      if(!matches.length) {
        return result({
          available:true,
          blog:{name:blog.name,url:blog.url},
          adsense_connected:true,
          site_registered:false,
          approval_state:'unknown',
          ad_serving_state:'unknown',
          current_article_count:syncComplete&&freshness.status==='fresh'?corpus.filter(item=>item.document_type==='article').length:null,
          current_page_count:syncComplete&&freshness.status==='fresh'?corpus.filter(item=>item.document_type==='page').length:null,
          historical_article_count:null,
          approval_date:null,
          note:'The authorized AdSense account did not return this Blogger domain in its Sites list. No approval or ad-serving state was inferred.'
        });
      }
      const totals={impressions:0,ad_requests:0,matched_ad_requests:0,clicks:0,estimated_earnings:0};
      let reportAvailable=false;
      let reportError=null;
      let reportStartDate=null;
      let reportEndDate=null;
      let currencyCode=null;
      for(const match of matches) {
        try {
        const report=await api.accounts.reports.generate({
          account:match.account.name,
          dateRange:'LAST_30_DAYS',
          dimensions:['OWNED_SITE_DOMAIN_NAME'],
          metrics:['IMPRESSIONS','AD_REQUESTS','MATCHED_AD_REQUESTS','CLICKS','ESTIMATED_EARNINGS']
        });
        reportAvailable=true;
        const dateValue=value=>{
          if(!value)return null;
          if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
          if(Number.isInteger(value.year)&&Number.isInteger(value.month)&&Number.isInteger(value.day))
            return String(value.year).padStart(4,'0')+'-'+String(value.month).padStart(2,'0')+'-'+String(value.day).padStart(2,'0');
          return null;
        };
        reportStartDate=reportStartDate||dateValue(report.data.startDate);
        reportEndDate=reportEndDate||dateValue(report.data.endDate);
        currencyCode=currencyCode||report.data.headers?.find(header=>header.name==='ESTIMATED_EARNINGS')?.currencyCode||null;
        for(const row of report.data.rows||[]) {
          const cells=row.cells||[];
          if(String(cells[0]?.value||'').toLowerCase().replace(/^www\./,'')!==host)continue;
          totals.impressions+=Number(cells[1]?.value||0)||0;
          totals.ad_requests+=Number(cells[2]?.value||0)||0;
          totals.matched_ad_requests+=Number(cells[3]?.value||0)||0;
          totals.clicks+=Number(cells[4]?.value||0)||0;
          totals.estimated_earnings+=Number(cells[5]?.value||0)||0;
        }
        } catch(error) {
          reportError=String(error?.code||'adsense_report_unavailable').slice(0,100);
          break;
        }
      }
      const selected=matches[0].site;
      const catalogComplete=syncComplete===true&&freshness.status==='fresh';
      const articleCount=catalogComplete?corpus.filter(item=>item.document_type==='article').length:null;
      const pageCount=catalogComplete?corpus.filter(item=>item.document_type==='page').length:null;
      const prior=await dbQuery(
        `SELECT site_state,article_count FROM adsense_site_snapshots
         WHERE user_id=$1 AND blog_id=$2 AND site_uri=$3
         ORDER BY observed_at DESC LIMIT 1`,
        [auth.userId,auth.blogId,blog.url]
      );
      const transitionObserved=selected.state==='READY'&&prior.rowCount===1&&prior.rows[0].site_state!=='READY';
      const observedAt=new Date().toISOString();
      await dbQuery(
        `INSERT INTO adsense_site_snapshots
          (user_id,blog_id,site_uri,site_state,ads_txt_state,auto_ads_enabled,article_count,page_count,
           catalog_complete,approval_transition_observed_at,source,observed_at,evidence)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'adsense_management_api_v2',$11,$12::jsonb)`,
        [auth.userId,auth.blogId,blog.url,selected.state||'UNKNOWN',selected.adsTxtState||null,
         typeof selected.autoAdsEnabled==='boolean'?selected.autoAdsEnabled:null,
         articleCount,pageCount,catalogComplete,transitionObserved?observedAt:null,observedAt,
         JSON.stringify({matched_accounts:matches.length,report_date_range:'LAST_30_DAYS'})]
      );
      if(reportAvailable&&reportStartDate&&reportEndDate) {
        await dbQuery(
          `INSERT INTO adsense_report_snapshots
            (user_id,blog_id,site_uri,report_start_date,report_end_date,metrics,currency_code,has_activity,observed_at)
           VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
          [auth.userId,auth.blogId,blog.url,reportStartDate,reportEndDate,JSON.stringify(totals),currencyCode,
           totals.impressions>0||totals.ad_requests>0||totals.matched_ad_requests>0,observedAt]
        );
      }
      await dbQuery('UPDATE adsense_oauth_connections SET last_checked_at=now(),updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[auth.userId]);
      const adCode=detectAdCodeSignals({documents:corpus});
      const serving=classifyAdServingEvidence({
        siteState:selected.state,
        adCodeDetected:adCode.detected,
        report:{available:reportAvailable,impressions:totals.impressions,ad_requests:totals.ad_requests,matched_ad_requests:totals.matched_ad_requests}
      });
      return result({
        available:true,
        blog:{name:blog.name,url:blog.url},
        adsense_connected:true,
        site_registered:true,
        site_state:selected.state||'UNKNOWN',
        approval_state:classifyAdsenseApproval(selected.state),
        ads_txt_state:selected.adsTxtState||null,
        auto_ads_enabled:typeof selected.autoAdsEnabled==='boolean'?selected.autoAdsEnabled:null,
        ad_serving_state:serving.state,
        ad_code_detected:adCode.detected,
        ad_code_evidence:adCode,
        report_available:reportAvailable,
        report_unavailable_reason:reportError,
        report_date_range:'LAST_30_DAYS',
        report_start_date:reportStartDate,
        report_end_date:reportEndDate,
        metrics:reportAvailable?totals:null,
        current_article_count:articleCount,
        current_page_count:pageCount,
        catalog_complete:catalogComplete,
        approval_transition_observed_at:transitionObserved?observedAt:null,
        article_count_at_observed_ready_transition:transitionObserved?articleCount:null,
        historical_article_count_at_actual_approval:null,
        actual_approval_date:null,
        note:'A READY site is allowed to show ads, but does not prove ads were served. Positive AdSense report impressions are evidence of ad serving. Historical approval date and article count are unknown unless an actual transition or owner-supplied evidence is recorded.'
      });
    } catch(error) {
      if(error?.code==='ADSENSE_OAUTH_NOT_CONNECTED') {
        return result({available:false,reason:'adsense_oauth_not_connected',note:'The owner must separately authorize the AdSense read-only connection.'});
      }
      if(error?.code==='42P01'||error?.code==='42703') {
        return result({available:false,reason:'adsense_observatory_schema_pending'});
      }
      throw error;
    }
  });

  server.registerTool('submit_monetization_observation', {
    title:'Submit a private monetization observation',
    description:'Stores findings about the one authorized Blogger for its owner. The observation stays private unless the owner separately enabled anonymized collective-learning consent; even then it enters a pending review queue and is never shared automatically.',
    inputSchema:{
      niche:z.string().max(120).optional(),
      niche_confidence:z.enum(['high','medium','low','unknown']).optional(),
      approval_state:z.enum(['approved','not_approved','under_review','restricted','unknown']).optional(),
      ad_serving_state:z.enum(['observed_impressions','ad_requests_only','code_detected_only','ready_no_activity','not_detected','unknown']).optional(),
      historical_article_count:z.number().int().min(0).max(100000).optional(),
      approval_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      historical_count_evidence:z.string().max(1000).optional(),
      evidence_type:z.enum(['api_observed','owner_reported','public_html_observed','editorial_audit']).optional(),
      evidence:z.object({
        source_label:z.string().max(200).optional(),
        source_url:z.string().max(1000).optional(),
        observed_at:z.string().max(40).optional(),
        note:z.string().max(1000).optional(),
        confidence:z.enum(['high','medium','low','unverified']).optional()
      }).optional(),
      request_anonymized_review:z.boolean().optional()
    }
  }, async (input) => {
    requireScope(auth,'editorial:monetization:submit');
    try {
      const {blog,corpus,syncComplete,freshness}=await refreshSelectedCorpus(auth);
      const catalogComplete=syncComplete===true&&freshness.status==='fresh';
      const currentArticles=catalogComplete?corpus.filter(item=>item.document_type==='article').length:null;
      const currentPages=catalogComplete?corpus.filter(item=>item.document_type==='page').length:null;
      const consent=await dbQuery(
        `SELECT consent_version,granted_at FROM editorial_monetization_learning_consents
         WHERE user_id=$1 AND blog_id=$2 AND revoked_at IS NULL LIMIT 1`,
        [auth.userId,auth.blogId]
      );
      const share=Boolean(input.request_anonymized_review===true&&consent.rowCount===1);
      const evidence=input.evidence||{};
      let sourceUrl=null;
      try {
        const parsed=new URL(String(evidence.source_url||''));
        if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password)sourceUrl=parsed.toString();
      } catch {}
      const safeEvidence={
        source_label:String(evidence.source_label||'').replace(/[\u0000-\u001f]/g,'').slice(0,200)||null,
        source_url:sourceUrl,
        observed_at:String(evidence.observed_at||'').slice(0,40)||null,
        note:String(evidence.note||'').replace(/[\u0000-\u001f]/g,'').slice(0,1000)||null,
        confidence:['high','medium','low','unverified'].includes(evidence.confidence)?evidence.confidence:'unverified'
      };
      const hasHistoricalProof=Number.isSafeInteger(input.historical_article_count)&&
        input.historical_article_count>=0&&Boolean(input.approval_date)&&
        Boolean(String(input.historical_count_evidence||'').trim());
      const observationId=randomUUID();
      await dbQuery(
        `INSERT INTO editorial_monetization_observations
          (id,user_id,blog_id,niche_confirmed,niche_confidence,approval_state,ad_serving_state,
           current_article_count,current_page_count,historical_article_count,approval_date,
           historical_count_evidence,evidence_type,evidence,share_anonymized,consent_version,
           consented_at,status)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18)`,
        [
          observationId,auth.userId,auth.blogId,
          String(input.niche||'').replace(/[\u0000-\u001f]/g,'').slice(0,120).toLowerCase()||null,
          input.niche_confidence||'unknown',
          input.approval_state||'unknown',
          input.ad_serving_state||'unknown',
          currentArticles,currentPages,
          hasHistoricalProof?input.historical_article_count:null,
          hasHistoricalProof?input.approval_date:null,
          hasHistoricalProof?String(input.historical_count_evidence).slice(0,1000):null,
          input.evidence_type||'owner_reported',
          JSON.stringify(safeEvidence),
          share,
          share?consent.rows[0].consent_version:null,
          share?consent.rows[0].granted_at:null,
          share?'pending_review':'private'
        ]
      );
      return result({
        saved:true,
        observation_id:observationId,
        blog:{name:blog.name,url:blog.url},
        catalog:{complete:catalogComplete,article_count:currentArticles,page_count:currentPages},
        historical_count_recorded:hasHistoricalProof,
        stored_as:share?'pending_review':'private',
        collective_sharing:share?'owner consent verified; awaiting independent review':'not shared; separate active consent was not found or was not requested',
        note:'No observation is shared automatically. Approval, ad code, ad requests, impressions and revenue remain distinct evidence types.'
      });
    } catch(error) {
      if(error?.code==='42P01'||error?.code==='42703') {
        return result({saved:false,available:false,reason:'monetization_observatory_schema_pending'});
      }
      throw error;
    }
  });

  server.registerTool('get_selected_blog_search_performance', {
    title:'Analyze authorized Blogger growth in Google',
    description:'Reads Search Console clicks, impressions, CTR and average position for the one Blogger approved during OAuth consent. Compares equivalent finalized periods. When GA4 is authorized and mapped, also returns actual page views by article/page. These metrics are read-only and never include other blogs or tenants.',
    inputSchema:{days:z.number().int().min(7).max(90).optional()}
  }, async ({days}) => {
    requireScope(auth,'editorial:performance:read');
    const {blog,corpus,syncComplete,freshness,refreshedAt}=await refreshSelectedCorpus(auth);
    let searchConsole={available:false,reason:'search_console_not_available'};
    try {
      searchConsole=await loadSearchConsolePerformance(auth.userId,blog,days||28);
    } catch(error) {
      searchConsole={
        available:false,
        reason:error?.code==='SEARCH_CONSOLE_SCOPE_REQUIRED'
          ? 'search_console_read_scope_missing'
          : String(error?.code||'search_console_request_failed').slice(0,120)
      };
    }
    if(searchConsole.available) {
      const byUrl=new Map(corpus.map(item=>[
        normalizedEditorialUrl(item.url),
        {title:item.title,document_type:item.document_type}
      ]).filter(([url])=>Boolean(url)));
      searchConsole.pages=searchConsole.pages.map(item=>({
        ...item,
        ...(byUrl.get(normalizedEditorialUrl(item.key))||{})
      }));
    }
    let ga4={available:false,reason:'ga4_data_unavailable',documents:[]};
    const ga4Results=await Promise.allSettled([
      loadGa4Pageviews(auth.userId,String(auth.blogId),'articles'),
      loadGa4Pageviews(auth.userId,String(auth.blogId),'pages')
    ]);
    if(ga4Results.some(item=>item.status==='fulfilled'&&item.value?.available)) {
      const [articleViews,pageViews]=ga4Results.map(item=>
        item.status==='fulfilled'?item.value:{available:false,counts:new Map()});
      const documents=corpus.map(item=>{
        const viewData=item.document_type==='page'?pageViews:articleViews;
        const normalized=normalizeGa4Url(item.url);
        const key=normalized?ga4PageviewKey(normalized.hostName,normalized.pagePath):null;
        return {
          document_type:item.document_type,
          title:item.title,
          url:item.url,
          page_views_28d:viewData.available&&key?(viewData.counts.get(key)??null):null,
          page_views_all_time:viewData.allTime?.available&&key?(viewData.allTime.counts.get(key)??null):null,
          fetched_at:viewData.fetchedAt||null,
          stale:viewData.stale===true
        };
      });
      ga4={
        available:true,
        period:articleViews.period||pageViews.period||'Últimos 28 dias',
        fetched_at:articleViews.fetchedAt||pageViews.fetchedAt||null,
        stale:articleViews.stale===true||pageViews.stale===true,
        all_time_available:articleViews.allTime?.available===true||pageViews.allTime?.available===true,
        documents:documents.sort((a,b)=>(b.page_views_28d??-1)-(a.page_views_28d??-1)).slice(0,50)
      };
    } else if(ga4Results.some(item=>item.status==='rejected')) {
      ga4={available:false,reason:'ga4_report_request_failed',documents:[]};
    }
    const metricsAvailable=searchConsole.available===true||ga4.available===true;
    const metricsFreshForDecision=searchConsole.available===true||(ga4.available===true&&ga4.stale!==true);
    return result({
      available:metricsAvailable,
      blog:{name:blog.name,url:blog.url},
      refreshed_at:refreshedAt,
      freshness,
      sync_complete:syncComplete,
      editorial_decision_safe:metricsFreshForDecision&&freshness.status==='fresh'&&syncComplete,
      warning:!metricsAvailable
        ? 'Search Console e GA4 não forneceram métricas disponíveis. Não invente visualizações nem crescimento.'
        : !metricsFreshForDecision
          ? 'O cache de GA4 está desatualizado e Search Console não está disponível. Atualize as métricas antes de decidir novas pautas.'
          : freshness.status==='fresh'&&syncComplete
            ? 'Compare períodos equivalentes e interprete amostras pequenas com cautela. Cliques do Google e visualizações GA4 são métricas diferentes.'
            : 'O catálogo do Blogger está desatualizado ou a sincronização está incompleta. Use as métricas apenas como observação, não como base para criar novas URLs.',
      search_console:searchConsole,
      ga4,
      catalog_documents:corpus.length
    });
  });

  return server;
}

export async function handleOAuthEditorialMcp(req,res) {
  if(!isEditorialMcpMethodAllowed(req.method)){
    res.setHeader('Allow','POST');
    return res.status(405).json({error:'method_not_allowed'});
  }
  if(!isEditorialMcpOriginAllowed(req.headers.origin)){
    return res.status(403).json({error:'origin_not_allowed'});
  }
  const auth=req.editorialMcpAuth;
  if(!auth?.userId||!auth?.blogId||!auth?.clientId){
    res.setHeader('WWW-Authenticate','Bearer');
    return res.status(401).json({error:'invalid_token'});
  }
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>transport.close());
  try{
    await createSelectedBlogServer(auth).connect(transport);
    await transport.handleRequest(req,res,req.body);
  }catch(error){
    if(error?.code==='EDITORIAL_MCP_INSUFFICIENT_SCOPE'){
      res.setHeader('WWW-Authenticate','Bearer error="insufficient_scope"');
      if(!res.headersSent)return res.status(403).json({error:'insufficient_scope'});
      return;
    }
    console.error('[editorial-mcp-oauth]',error?.code||error?.message||'request_failed');
    if(!res.headersSent)return res.status(500).json({error:'editorial_mcp_internal_error'});
  }
}
