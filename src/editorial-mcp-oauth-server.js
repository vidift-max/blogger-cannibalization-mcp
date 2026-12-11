import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { query as dbQuery } from './db.js';
import { buildEditorialBrief } from './editorial-brief.js';
import { selectEditorialContext } from './editorial-context.js';
import { refreshBloggerCatalog } from './routes.js';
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
              content_text,labels,updated_at,published_at
       FROM posts WHERE user_id=$1 AND blog_id=$2${postFilter}`,
      [auth.userId, auth.blogId]
    ),
    pageTable.rowCount ? dbQuery(
      `SELECT id,blog_id,blogger_page_id AS blogger_document_id,title,url,
              content_text,updated_at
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
  return { blog, corpus, sync, syncComplete, freshness, refreshedAt:new Date().toISOString() };
}

function createSelectedBlogServer(auth) {
  const server = new McpServer(
    { name:'blogger-editorial-central', version:'2.2.0' },
    {
      capabilities:{ tools:{} },
      instructions:'This connection is permanently scoped to exactly one Blogger selected and approved by its owner during OAuth consent. Never ask for or accept a blog_id. All tools read only this authorized Blogger. Do not publish, edit, delete, change settings, or access other blogs. Before external topic research, call get_selected_blog_editorial_brief and proceed only when editorial_decision_safe is true.'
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
