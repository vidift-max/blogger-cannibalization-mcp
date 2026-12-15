import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { processDueAutoApplyJobs } from '../src/auto-apply-processor.js';
import { createProposalBackupIntegrityFields } from '../src/proposal-backup-integrity.js';
import { validateLivePageIdentity } from '../src/page-identity.js';
import { validatePageContentIdentity } from '../src/page-content-identity.js';

const migration = readFileSync(new URL('../db/migrations/031_editorial_auto_apply_queue.sql', import.meta.url), 'utf8');
const articleBackupStatusMigration = readFileSync(new URL('../db/migrations/037_post_backup_verification_failed.sql', import.meta.url), 'utf8');
const queueSource = readFileSync(new URL('../src/auto-apply-queue.js', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../public/professional-audit.html', import.meta.url), 'utf8');
const afSource = readFileSync(new URL('../public/page-corrections.html', import.meta.url), 'utf8');
const articleRoutes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const pageRoutes = readFileSync(new URL('../src/page-proposals.js', import.meta.url), 'utf8');
const workerSource = readFileSync(new URL('../cloudflare/editorial-sync/wrangler.toml', import.meta.url), 'utf8');

test('queue schema persists ownership, five-minute delay, cancellation and due index', () => {
  assert.match(migration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(migration, /due_at >= approved_at \+ interval '5 minutes'/);
  assert.match(migration, /WHERE status='scheduled'/);
  assert.match(migration, /status IN \('scheduled','applying'\)/);
  assert.match(queueSource, /SET status='cancelled',cancelled_at=now\(\)/);
});

test('approval UI starts unchecked and uses server schedule and cancellation endpoints', () => {
  assert.match(pageSource, /approvalCheckbox\.checked=false/);
  assert.match(pageSource, /\/auto-apply\//);
  assert.match(pageSource, /Cancelar edição agendada/);
  assert.match(pageSource, /Tempo restante:/);
  assert.match(pageSource, /O servidor mantém o agendamento/);
});

test('Cloudflare Free cron runs processor each minute and preserves daily sync', () => {
  assert.match(workerSource, /"\* \* \* \* \*"/);
  assert.match(workerSource, /"17 8 \* \* \*"/);
});

test('processor exits cleanly when there are no due jobs', async () => {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) return { rowCount: 0, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  const pool = { async connect() { return client; } };
  const result = await processDueAutoApplyJobs({
    pool, query: async () => ({ rowCount: 0, rows: [] }),
    authForUser: async () => { throw new Error('must not be called'); },
    getPost: async () => null, updatePost: async () => {},
    getPage: async () => null, updatePage: async () => {}, stripHtml: value => value
  });
  assert.deepEqual(result, { claimed: 0, applied: 0, blocked: 0, failed: 0, uncertain: 0 });
  assert.ok(statements.some(sql => /LIMIT 1 FOR UPDATE SKIP LOCKED/.test(sql)));
});

test('processor applies only a matching approved article proposal and verifies read-back', async () => {
  const original = '<p>Original body</p>';
  const proposed = '<p>Corrected body</p>';
  const hashes = createProposalBackupIntegrityFields(original, proposed);
  const job = { id: 91, user_id: 7, blog_id: 12, document_type: 'article',
    document_id: 33, proposal_id: 44, original_html_sha256: hashes.previousHtmlSha256 };
  const proposal = { ...hashes, previous_html: original, proposed_html: proposed,
    integrity_version: 1, blogger_post_id: 'post-33', title: 'Test article',
    url: 'https://example.com/test', local_updated_at: null, blogger_blog_id: 'blog-12' };
  let remoteHtml = original;
  const claimStatements = [];
  const finalStatements = [];
  let dueReturned = false;
  const claimClient = {
    async query(sql) {
      claimStatements.push(sql);
      if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) { if (dueReturned) return { rowCount: 0, rows: [] }; dueReturned = true; return { rowCount: 1, rows: [job] }; }
      if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [proposal] };
      if (sql.includes('SELECT scopes FROM oauth_tokens')) return { rowCount: 1, rows: [{ scopes: ['https://www.googleapis.com/auth/blogger'] }] };
      if (sql.includes('UPDATE post_backups SET status=') && sql.includes('RETURNING id')) return { rowCount: 1, rows: [{ id: 44 }] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const finalClient = {
    async query(sql) {
      finalStatements.push(sql);
      if (sql.includes('UPDATE editorial_auto_apply_jobs SET status=') && sql.includes('RETURNING id')) return { rowCount: 1, rows: [{ id: 91 }] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  let connections = 0;
  const pool = { async connect() { connections += 1; return connections === 1 ? claimClient : finalClient; } };
  const result = await processDueAutoApplyJobs({
    pool,
    query: async () => ({ rowCount: 1, rows: [] }),
    authForUser: async () => ({ userId: 7 }),
    getPost: async () => ({ id: 'post-33', title: 'Test article', url: 'https://example.com/test', content: remoteHtml }),
    updatePost: async (_auth, _blogId, _postId, html) => { remoteHtml = html; },
    getPage: async () => null, updatePage: async () => {},
    stripHtml: html => html.replace(/<[^>]+>/g, ''), maxJobs: 1
  });
  assert.deepEqual(result, { claimed: 1, applied: 1, blocked: 0, failed: 0, uncertain: 0 });
  assert.equal(remoteHtml, proposed);
  assert.ok(claimStatements.some(sql => sql.includes('FOR UPDATE SKIP LOCKED')));
  assert.ok(finalStatements.some(sql => sql.includes("status='applied'")));
});


test('article and page review screens schedule per-document five-minute jobs with cancellation', () => {
  const articleReview = readFileSync(new URL('../public/proposals.html', import.meta.url), 'utf8');
  assert.match(articleReview, /auto-apply\/article\//);
  assert.match(articleReview, /auto-apply\?documentType=article/);
  assert.match(articleReview, /Cancelar edição agendada/);
  assert.match(articleReview, /Tempo restante:/);
  assert.match(afSource, /auto-apply\/page\//);
  assert.match(afSource, /auto-apply\?documentType=page/);
  assert.match(afSource, /Cancelar agendamento/);
});


test('legacy immediate approval endpoints cannot bypass the five-minute queue', () => {
  assert.match(articleRoutes, /five_minute_schedule_required/);
  assert.match(pageRoutes, /five_minute_schedule_required/);
  assert.doesNotMatch(articleRoutes.slice(articleRoutes.indexOf("'/proposals/:id/approve'"), articleRoutes.indexOf("'/proposals/:id/restore'")), /updatePost\(/);
  assert.doesNotMatch(pageRoutes.slice(pageRoutes.indexOf("'/page-proposals/:id/approve'"), pageRoutes.indexOf("'/page-proposals/:id/restore'")), /updatePage\(/);
});


test('processor applies a matching approved page proposal and verifies Blogger read-back', async () => {
  const original = '<p>Original static page</p>';
  const proposed = '<p>Corrected static page</p>';
  const hashes = createProposalBackupIntegrityFields(original, proposed);
  const job = { id: 92, user_id: 7, blog_id: 12, document_type: 'page', document_id: 55, proposal_id: 66, original_html_sha256: hashes.previousHtmlSha256 };
  const proposal = { ...hashes, previous_html: original, proposed_html: proposed, integrity_version: 1,
    blogger_page_id: 'page-55', title: 'About', url: 'https://example.com/p/about.html',
    local_updated_at: null, availability_status: 'available', blogger_blog_id: 'blog-12' };
  const catalogIdentity = { blogger_page_id:'page-55', title:'About', url:'https://example.com/p/about.html', content_html:original, availability_status:'available' };
  const liveIdentity = { id:'page-55', title:'About', url:'https://example.com/p/about.html', content:original };
  assert.equal(validateLivePageIdentity(catalogIdentity,liveIdentity).matches,true);
  assert.equal(validatePageContentIdentity(catalogIdentity,liveIdentity).matches,true);
  let remoteHtml = original;
  let dueReturned = false;
  const claimClient = { async query(sql) {
    if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) { if (dueReturned) return {rowCount:0,rows:[]}; dueReturned=true; return {rowCount:1,rows:[job]}; }
    if (sql.includes('SELECT pb.*')) return {rowCount:1,rows:[proposal]};
    if (sql.includes('SELECT scopes FROM oauth_tokens')) return {rowCount:1,rows:[{scopes:['https://www.googleapis.com/auth/blogger']}]};
    return {rowCount:1,rows:[]};
  }, release(){} };
  const finalClient = { async query(sql) {
    if (sql.includes('UPDATE editorial_auto_apply_jobs SET status=') && sql.includes('RETURNING id')) return {rowCount:1,rows:[{id:92}]};
    return {rowCount:1,rows:[]};
  }, release(){} };
  let connections=0;
  const pool={async connect(){connections++;return connections===1?claimClient:finalClient;}};
  const result=await processDueAutoApplyJobs({
    pool, query:async()=>({rowCount:1,rows:[]}), authForUser:async()=>({userId:7}),
    getPost:async()=>null, updatePost:async()=>{},
    getPage:async()=>({id:'page-55',title:'About',url:'https://example.com/p/about.html',content:remoteHtml}),
    updatePage:async(_auth,_blog,_page,html)=>{remoteHtml=html;},
    stripHtml:html=>html.replace(/<[^>]+>/g,''), maxJobs:1
  });
  assert.deepEqual(result,{claimed:1,applied:1,blocked:0,failed:0,uncertain:0});
  assert.equal(remoteHtml,proposed);
});


test('page backup restoration blocks external Blogger edits before restoring the original HTML', () => {
  const start = pageRoutes.indexOf("'/page-proposals/:id/restore'");
  const restore = pageRoutes.slice(start);
  assert.ok(start >= 0, 'page restore route must exist');
  assert.ok(restore.indexOf('verifyProposalBackupIntegrity(row)') < restore.indexOf('updatePage('));
  assert.ok(restore.indexOf('validatePagePayload({') < restore.indexOf('updatePage('));
  assert.ok(restore.indexOf('compareProposalRemoteHtml(live?.content,row.proposed_html)') < restore.indexOf('updatePage('));
  assert.ok(restore.indexOf("blogger_write_scope_required") < restore.indexOf('updatePage('));
  assert.match(restore, /blogger_page_changed/);
  assert.match(restore, /Restauração bloqueada para não sobrescrever alterações novas/);
});


test('processor blocks scheduled Blogger writes when the user has not granted write scope', async () => {
  const original = '<p>Original</p>';
  const proposed = '<p>Proposed</p>';
  const hashes = createProposalBackupIntegrityFields(original, proposed);
  const job = { id: 93, user_id: 7, blog_id: 12, document_type: 'article', document_id: 33,
    proposal_id: 44, original_html_sha256: hashes.previousHtmlSha256 };
  const proposal = { ...hashes, previous_html: original, proposed_html: proposed,
    integrity_version: 1, blogger_post_id: 'post-33', title: 'Test',
    url: 'https://example.com/test', local_updated_at: null, blogger_blog_id: 'blog-12' };
  let dueReturned = false;
  const statements = [];
  const client = { async query(sql) {
    statements.push(sql);
    if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) {
      if (dueReturned) return { rowCount: 0, rows: [] };
      dueReturned = true; return { rowCount: 1, rows: [job] };
    }
    if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [proposal] };
    if (sql.includes('SELECT scopes FROM oauth_tokens')) return { rowCount: 1, rows: [{ scopes: ['https://www.googleapis.com/auth/blogger.readonly'] }] };
    return { rowCount: 1, rows: [] };
  }, release() {} };
  const result = await processDueAutoApplyJobs({
    pool: { async connect() { return client; } },
    query: async () => ({ rowCount: 0, rows: [] }),
    authForUser: async () => { throw new Error('must not access Blogger without write scope'); },
    getPost: async () => null, updatePost: async () => {},
    getPage: async () => null, updatePage: async () => {},
    stripHtml: value => value, maxJobs: 1
  });
  assert.deepEqual(result, { claimed: 1, applied: 0, blocked: 1, failed: 0, uncertain: 0 });
  assert.ok(statements.some(sql => sql.includes("failure_code='blogger_write_scope_required'")));
});



test('article backup restoration requires Blogger write scope before remote update', () => {
  const start = articleRoutes.indexOf("'/proposals/:id/restore'");
  const restore = articleRoutes.slice(start);
  assert.ok(start >= 0, 'article restore route must exist');
  assert.ok(restore.indexOf('bloggerWriteGrant') < restore.indexOf('updatePost('));
  assert.match(restore, /blogger_write_scope_required/);
});


test('article backup schema permits the processor verification_failed state after uncertain remote read-back', async () => {
  assert.match(articleBackupStatusMigration, /'verification_failed'/);
  const original = '<p>Original article</p>';
  const proposed = '<p>Proposed article</p>';
  const hashes = createProposalBackupIntegrityFields(original, proposed);
  const job = { id: 101, user_id: 7, blog_id: 12, document_type: 'article',
    document_id: 33, proposal_id: 44, original_html_sha256: hashes.previousHtmlSha256 };
  const proposal = { ...hashes, previous_html: original, proposed_html: proposed,
    integrity_version: 1, blogger_post_id: 'post-33', title: 'Test article',
    url: 'https://example.com/test', local_updated_at: null, blogger_blog_id: 'blog-12' };
  let dueReturned = false;
  const claimStatements = [];
  const claimClient = {
    async query(sql) {
      claimStatements.push(sql);
      if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) {
        if (dueReturned) return { rowCount: 0, rows: [] };
        dueReturned = true; return { rowCount: 1, rows: [job] };
      }
      if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [proposal] };
      if (sql.includes('SELECT scopes FROM oauth_tokens')) return {
        rowCount: 1, rows: [{ scopes: ['https://www.googleapis.com/auth/blogger'] }]
      };
      if (sql.includes("UPDATE post_backups SET status='applying'")) return { rowCount: 1, rows: [{ id: 44 }] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const outerStatements = [];
  let liveReads = 0;
  const result = await processDueAutoApplyJobs({
    pool: { async connect() { return claimClient; } },
    query: async sql => { outerStatements.push(sql); return { rowCount: 1, rows: [] }; },
    authForUser: async () => ({ userId: 7 }),
    getPost: async () => {
      liveReads += 1;
      return {
        id: 'post-33', title: 'Test article', url: 'https://example.com/test',
        content: liveReads === 1 ? original : '<p>Unexpected remote content</p>'
      };
    },
    updatePost: async () => {},
    getPage: async () => null, updatePage: async () => {},
    stripHtml: value => value, maxJobs: 1
  });
  assert.deepEqual(result, { claimed: 1, applied: 0, blocked: 0, failed: 0, uncertain: 1 });
  assert.ok(outerStatements.some(sql => sql.includes("UPDATE post_backups SET status='verification_failed'")));
  assert.ok(outerStatements.some(sql => sql.includes("failure_code='remote_verification_failed'")));
  assert.equal(liveReads, 2);
});
