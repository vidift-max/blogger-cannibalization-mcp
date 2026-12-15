import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('editorial issue lifecycle is tenant and selected-blog scoped',async()=>{
 const [migration,routes]=await Promise.all([
  read('../db/migrations/033_editorial_issue_states.sql'),
  read('../src/routes.js')
 ]);
 assert.match(migration,/PRIMARY KEY/);
 assert.match(migration,/FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
 assert.match(migration,/UNIQUE\(user_id,blog_id,document_type,document_id,issue_code,source\)/);
 assert.match(routes,/router\.get\('\/blogs\/:blogId\/issues'/);
 assert.match(routes,/requireSelectedProfileBlog\(req,res\)/);
 assert.match(routes,/state='resolved',resolved_at=now\(\),verified_at=now\(\)/);
 assert.match(routes,/state='pending',evidence=EXCLUDED\.evidence/);
 assert.match(routes,/document_type=ANY\(\$3::text\[\]\)/);
});

test('a new complete audit reopens recurring issues and resolves absent findings only for audited documents',async()=>{
 const routes=await read('../src/routes.js');
 const start=routes.indexOf('async function persistEditorialIssueStates');
 const end=routes.indexOf("router.get('/blogs/:blogId/issues'",start);
 const block=routes.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.match(block,/ON CONFLICT\(user_id,blog_id,document_type,document_id,issue_code,source\) DO UPDATE SET/);
 assert.match(block,/state='pending'/);
 assert.match(block,/resolved_at=NULL,verified_at=NULL/);
 assert.match(block,/EXISTS\([\s\S]*auditedDocuments|EXISTS\([\s\S]*jsonb_to_recordset/);
 assert.match(block,/NOT EXISTS\([\s\S]*issue_code/);
});

test('cached complete audits also hydrate the editorial issue lifecycle before returning',async()=>{
 const routes=await read('../src/routes.js');
 const cached=routes.indexOf('if(cached.rowCount&&cached.rows[0].result)');
 const end=routes.indexOf('const issueLifecycle=await persistEditorialIssueStates(req.user.id,blogId,contentType,report,contentHash);',cached);
 const block=routes.slice(cached,end);
 assert.ok(cached>=0&&end>cached);
 assert.match(block,/persistEditorialIssueStates\(req\.user\.id,blogId,contentType,cachedReport,contentHash\)/);
 assert.match(block,/issueLifecycle,cached:true/);
});

test('correction center displays verified issues in green without capping visible markers',async()=>{
 const [center,visuals]=await Promise.all([read('../public/corrections-center.js'),read('../public/issue-visuals.js')]);
 assert.match(center,/\/api\/blogs\/'.*'\/issues'/);
 assert.match(center,/Correções verificadas/);
 assert.match(center,/state:'resolved'/);
 assert.doesNotMatch(center,/markerCount<5/);
 assert.match(center,/const lifecycleState='pending'/);
 assert.match(center,/Mostrar todas as/);
 assert.match(visuals,/bc-issue-panel/);
 assert.match(visuals,/dot\.type='button'/);
});

test('automatic Blogger apply triggers a second full audit before green status',async()=>{
 const html=await read('../public/professional-audit.html');
 assert.match(html,/verifyAfterApply\(\)/);
 assert.match(html,/api\('\/audit\/on-page'/);
 assert.match(html,/api\('\/audit\/latest/);
 assert.match(html,/Todos os alertas desta auditoria foram resolvidos/);
 assert.match(html,/O documento continua vermelho/);
 assert.match(html,/setDocumentState\(card,remaining\.map/);
});

test('article and page cannibalization are compared separately with cross-format hints kept distinct',async()=>{
 const routes=await read('../src/routes.js');
 assert.match(routes,/attachSameTypeCannibalizationIssues\(articleReport,articles\.rows,'article'\)/);
 assert.match(routes,/attachSameTypeCannibalizationIssues\(pageReport,pages\.rows,'page'\)/);
 assert.match(routes,/const articleFindings=allFindings\.filter/);
 assert.match(routes,/const pageFindings=allFindings\.filter/);
 assert.match(routes,/const crossTypeFindings=allFindings\.filter/);
 assert.match(routes,/crossTypeFindings,/);
 assert.match(routes,/source='editorial_audit'/);
});

test('professional audit highlights the exact available evidence snippet, not only the issue card',async()=>{
 const html=await read('../public/professional-audit.html');
 assert.match(html,/issue-source-snippet/);
 assert.match(html,/entry\?\.snippet/);
 assert.match(html,/source\.textContent=String\(snippet\)\.slice\(0,1200\)/);
 assert.match(html,/issueMarkers\.push\(\{code:issue\.code,element:markerTarget\}\)/);
 assert.doesNotMatch(html,/reportMarkerCount<5/);
});

test('page auto-apply runs a second page-only editorial audit before declaring the page verified',async()=>{
 const html=await read('../public/page-corrections.html');
 assert.match(html,/async function verifyPageAfterApply/);
 assert.match(html,/api\('\/audit\/on-page'/);
 assert.match(html,/contentType:'page'/);
 assert.match(html,/api\('\/audit\/latest/);
 assert.match(html,/Todos os alertas desta auditoria foram resolvidos/);
 assert.match(html,/watchPageAutoApply/);
 assert.match(html,/\['pending','applying'\]\.includes\(p\.status\)/);
 assert.match(html,/latest\.status==='applied'/);
 assert.match(html,/sem confirmação editorial verde/);
});


test('page correction screen renders selected-page editorial issue markers and only verified green states',async()=>{
 const html=await read('../public/page-corrections.html');
 assert.match(html,/<script src="\/issue-visuals\.js"><\/script>/);
 assert.match(html,/id="editorialIssues"/);
 assert.match(html,/async function loadEditorialIssues/);
 assert.match(html,/\/blogs\/'\+encodeURIComponent\(blogId\)\+'\/issues/);
 assert.match(html,/item\.document_type==='page'/);
 assert.match(html,/String\(item\.document_id\)===pageId/);
 assert.match(html,/issue\.state==='resolved'&&Boolean\(issue\.verified_at\)/);
 assert.match(html,/BloggerIssueVisuals\.mark\(card/);
 assert.match(html,/BloggerIssueVisuals\.mark\(snippet/);
 assert.match(html,/await loadEditorialIssues\(\)/);
});


test('page issue panel links back to the selected page editor and ignores stale issue responses',async()=>{
 const html=await read('../public/page-corrections.html');
 assert.match(html,/editorialIssueRequest=0/);
 assert.match(html,/const requestId=\+\+editorialIssueRequest/);
 assert.match(html,/requestId!==editorialIssueRequest/);
 assert.match(html,/blogId!==String\(\$\('blog'\)\.value\|\|''\)/);
 assert.match(html,/pageId!==String\(\$\('page'\)\.value\|\|''\)/);
 assert.match(html,/#loadPage/);
});


test('professional audit issue panel links to the matching article or page correction tools',async()=>{
 const html=await read('../public/professional-audit.html');
 assert.match(html,/correctionUrl:item\.contentType==='page'\?/);
 assert.match(html,/page-corrections\.html\?blogId=/);
 assert.match(html,/contentType=article&postId=/);
 assert.match(html,/postUrl=/);
 assert.match(html,/controls\.id='correction-tools-'\+item\.contentType\+'-'\+item\.id/);
 assert.match(html,/correctionLabel:'Abrir ferramentas de correção deste documento'/);
});


test('page correction deep links prefer the stable internal page ID over a possibly stale URL',async()=>{
 const [page,audit,catalog]=await Promise.all([read('../public/page-corrections.html'),read('../public/professional-audit.html'),read('../public/catalog.js')]);
 assert.match(page,/requestedPageId=pageParams\.get\('pageId'\)/);
 assert.match(page,/pages\.find\(p=>String\(p\.id\)===requestedPageId\)/);
 assert.match(page,/requestedUrl\?pages\.find\(p=>p\.url===requestedUrl\)/);
 assert.match(audit,/pageId='\+encodeURIComponent\(item\.id\)/);
 assert.match(catalog,/pageId='\+encodeURIComponent\(item\.id\)/);
});


test('automatic apply re-reads Blogger and refreshes local article/page HTML before marking the job applied',async()=>{
 const processor=await read('../src/auto-apply-processor.js');
 assert.match(processor,/const verified = type === 'article'[\s\S]*?await getPost[\s\S]*?await getPage/);
 assert.match(processor,/verified\?\.content !== row\.proposed_html/);
 const articleWrite=processor.indexOf('UPDATE posts SET content_html=$1,content_text=$2');
 const pageWrite=processor.indexOf('UPDATE pages SET content_html=$1,content_text=$2');
 const jobApplied=processor.indexOf("UPDATE editorial_auto_apply_jobs SET status='applied'");
 assert.ok(articleWrite>=0&&pageWrite>=0&&jobApplied>=0);
 assert.ok(articleWrite<jobApplied);
 assert.ok(pageWrite<jobApplied);
 assert.match(processor,/!identityMatches\(type, row, verified\)/);
});
test('server-side SEO audit refreshes the selected live Blogger before reading or resolving issues',async()=>{
 const routes=await read('../src/routes.js');
 const start=routes.indexOf("router.post('/audit/on-page'");
 const end=routes.indexOf("router.post('/pages/:pageId/labels'",start);
 const block=routes.slice(start,end);
 const sync=block.indexOf('await refreshBloggerCatalog(req.user.id,owned.rows[0].blogger_blog_id)');
 const articleReadIndex=block.indexOf('FROM posts WHERE user_id=$1 AND blog_id=$2');
 const pageRead=block.indexOf('FROM pages WHERE user_id=$1 AND blog_id=$2');
 assert.ok(sync>=0&&articleReadIndex>sync&&pageRead>sync);
 assert.match(block,/syncResult\?\.skipped/);
 assert.match(block,/syncedBlog\.status!=='success'/);
 assert.match(block,/error: 'blog_sync_incomplete'/);
 assert.match(block,/JOIN editorial_selected_blogs selected/);
});

