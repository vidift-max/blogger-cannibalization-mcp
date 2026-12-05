import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const blogger = readFileSync(new URL('../src/blogger.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');

test('Blogger workspace loads its responsive navigation assets', () => {
  assert.match(html, /blogger-shell\.css/);
  assert.match(html, /blogger-shell\.js/);
  assert.match(html, /id="blogSelect"/);
  assert.match(html, /id="conteudo"/);
  assert.match(html, /id="paginas"/);
  assert.match(html, /id="estrutura"/);
});

test('workspace uses only synchronization and analysis routes present in the current API', () => {
  assert.match(html, /\/blogs\/'\+encodeURIComponent\(id\)\+'\/sync/);
  assert.doesNotMatch(html, /\/blogs\/sync-all/);
  assert.doesNotMatch(html, /\/sync\/status/);
  assert.match(routes, /router\.post\([\s\S]*?\/blogs\/:blogId\/sync/);
  assert.match(routes, /router\.post\([\s\S]*?\/blogs\/:blogId\/analyze/);
  assert.match(routes, /router\.get\([\s\S]*?\/blogs\/:blogId\/share-feed/);
});

test('blog profile uses real Blogger API metadata and does not claim theme access', () => {
  assert.match(blogger, /export async function getBlog/);
  assert.match(blogger, /api\.blogs\.get\(\{ blogId, view: 'ADMIN' \}\)/);
  assert.match(routes, /router\.get\('\/blogs\/:blogId\/overview'/);
  assert.match(routes, /getBlog\(auth, owned\.rows\[0\]\.blogger_blog_id\)/);
});


test('article editing creates a proposal rather than publishing directly', () => {
  assert.match(html, /class="bi-btn edit-article"/);
  assert.match(html, /openArticleEditor/);
  assert.match(html, /\/posts\/'\+encodeURIComponent\(article\.id\)\+'\/proposals/);
  assert.match(html, /Salvando proposta e backup/);
  assert.match(html, /sandbox=""/);
  assert.match(routes, /router\.post\([\s\S]*?\/posts\/:postId\/proposals/);
  assert.match(routes, /INSERT INTO post_backups/);
  assert.doesNotMatch(html, /updatePost\(/);
});


test('page editing creates a backed-up proposal and requires separate approval', () => {
  assert.match(html, /class="bi-btn edit-page"/);
  assert.match(html, /openPageEditor/);
  assert.match(html, /\/pages\/'\+encodeURIComponent\(page\.blogger_page_id\)\+'\/proposals/);
  assert.match(html, /sandbox=""/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS page_backups/);
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/approve'/);
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/restore'/);
  assert.match(blogger, /export async function getPage/);
  assert.match(blogger, /export async function updatePage/);
});


test('page proposal review exposes explicit approval and guarded backup restore', () => {
  assert.match(html, /Revisar propostas de páginas/);
  assert.match(html, /Aprovar e publicar/);
  assert.match(html, /Restaurar backup/);
  assert.match(html, /confirm\('Aprovar esta proposta e publicar/);
  assert.match(routes, /status='applying'/);
  assert.match(routes, /status='restoring'/);
  assert.match(routes, /blogger_page_changed/);
});


test('page proposal migration allows guarded in-progress states and exposes comparison data', () => {
  assert.match(migration, /status IN \('pending','applying','applied','restoring','restored','rejected'\)/);
  assert.match(routes, /router\.get\('\/page-proposals\/:id'/);
  assert.match(routes, /previous_html,pb\.proposed_html/);
  assert.match(html, /Ver comparação/);
  assert.match(html, /pageOldPreview/);
  assert.match(html, /pageNewPreview/);
  assert.match(html, /sandbox=""/);
});


test('pending page proposals can be explicitly rejected without publishing', () => {
  assert.match(html, /Rejeitar proposta/);
  assert.ok(html.includes("api('/page-proposals/'+encodeURIComponent(btn.dataset.id)+'/reject'"));
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/reject'/);
  assert.match(routes, /status='rejected'/);
});


test('Blogger page update returns the canonical updated resource for version tracking', () => {
  assert.ok(blogger.includes('const response = await api.pages.update({'));
  assert.ok(blogger.includes('return response.data;'));
});

test('page update sends only writable Blogger fields and preserves the current title', () => {
  assert.ok(blogger.includes('requestBody: { title: existing.data.title, content: html }'));
  assert.ok(!blogger.includes('requestBody: { ...existing.data, content: html }'));
});


test('page proposal approval fails closed when either Blogger version timestamp is unavailable', () => {
  assert.ok(routes.includes('if (!Number.isFinite(baseUpdatedAt) || !Number.isFinite(liveUpdatedAt))'));
  assert.ok(routes.includes("error: 'blogger_page_version_unavailable'"));
  assert.ok(routes.includes('if (liveUpdatedAt !== baseUpdatedAt)'));
});

test('page backup restoration compares the exact Blogger version returned by the publish operation', () => {
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS applied_version_updated_at TIMESTAMPTZ'));
  assert.ok(routes.includes('applied_version_updated_at=$3'));
  assert.ok(routes.includes('const appliedVersionUpdatedAt = backup.applied_version_updated_at'));
  assert.ok(routes.includes('if (!Number.isFinite(appliedVersionUpdatedAt) || !Number.isFinite(liveUpdatedAt))'));
  assert.ok(routes.includes('if (liveUpdatedAt !== appliedVersionUpdatedAt)'));
  const restoreStart = routes.indexOf("router.post('/page-proposals/:id/restore'");
  const restoreEnd = routes.indexOf("\nrouter.", restoreStart + 1);
  const pageRestoreRoute = routes.slice(restoreStart, restoreEnd < 0 ? undefined : restoreEnd);
  assert.ok(restoreStart >= 0);
  assert.ok(!pageRestoreRoute.includes('if (liveUpdatedAt > appliedAt)'));
});

test('ambiguous page publish failures remain applying for read-only recovery', () => {
  const publishStart = routes.indexOf('published = await updatePage(auth, proposal.blogger_blog_id');
  const publishCatchEnd = routes.indexOf('const publishedUpdatedAt =', publishStart);
  const persistStart = routes.indexOf("SET status='applied',applied_at=now(),applied_version_updated_at=$3", publishCatchEnd);
  assert.ok(publishStart >= 0 && publishCatchEnd > publishStart && persistStart > publishCatchEnd);
  const publishCatch = routes.slice(publishStart, publishCatchEnd);
  assert.ok(!publishCatch.includes("SET status='pending'"));
  assert.ok(publishCatch.includes("read-only recovery endpoint"));
  assert.ok(!routes.slice(persistStart, persistStart + 250).includes("SET status='pending'"));
});

test('page proposal mutation routes require CSRF and enforce the signed-in owner', () => {
  for (const route of [
    "router.post('/pages/:pageId/proposals', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/reject', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/approve', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/restore', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/recover', currentUser, requireCsrf"
  ]) assert.ok(routes.includes(route), 'Missing protected route: ' + route);
  assert.ok(routes.includes('pb.user_id=$2 AND b.user_id=$2'));
});

test('page proposal UI offers a read-only recovery action for interrupted writes', () => {
  assert.ok(html.includes("item.status==='recovery_required'"));
  assert.ok(html.includes('recover-page-proposal'));
  assert.ok(html.includes("'/page-proposals/'+encodeURIComponent(btn.dataset.id)+'/recover'"));
  assert.ok(html.includes('Esta verificação é somente leitura'));
});

test('page approval and restore serialize against page recovery', () => {
  for (const route of [
    "router.post('/page-proposals/:id/approve'",
    "router.post('/page-proposals/:id/restore'"
  ]) {
    const start = routes.indexOf(route);
    const end = routes.indexOf("\nrouter.", start + 1);
    const body = routes.slice(start, end < 0 ? undefined : end);
    assert.ok(body.includes('pg_advisory_lock'));
    assert.ok(body.includes('pg_advisory_unlock'));
  }
});

test('page proposal recovery is read-only and uses the per-blog lock', () => {
  const start = routes.indexOf("router.post('/page-proposals/:id/recover'");
  const end = routes.indexOf('\nrouter.', start + 1);
  const recovery = routes.slice(start, end < 0 ? undefined : end);
  assert.ok(start >= 0);
  assert.ok(recovery.includes('pg_advisory_lock'));
  assert.ok(recovery.includes('getPage(auth'));
  assert.ok(recovery.includes('classifyInterruptedProposal'));
  assert.ok(!recovery.includes('updatePage('));
  assert.ok(migration.includes('recovery_required'));
  assert.ok(migration.includes('interrupted_operation TEXT'));
});
test('proposal review exposes its state and source version for informed approval', () => {
  assert.ok(routes.includes('pb.status,pb.created_at,pb.base_updated_at,pb.applied_at,pb.restored_at'));
  assert.ok(html.includes('Versão-base:'));
  assert.ok(html.includes('Estado:'));
});

test('article proposals preserve the synchronized Blogger source version', () => {
  assert.ok(migration.includes('base_updated_at TIMESTAMPTZ'));
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS base_updated_at TIMESTAMPTZ'));
  assert.ok(routes.includes('content_html,\n          updated_at\n         FROM posts'));
  assert.ok(routes.includes('base_updated_at\n        )\n        VALUES($1,$2,$3,$4,$5,$6)'));
});

test('article proposal approval claims a pending state and fails closed on unavailable or changed versions', () => {
  for (const fragment of [
    "SET status='applying'",
    "row.base_updated_at ? Date.parse(row.base_updated_at) : NaN",
    "live.updated ? Date.parse(live.updated) : NaN",
    "blogger_post_version_unavailable",
    "liveUpdatedAt !== baseUpdatedAt",
    "status='applied'",
    "status='applying'"
  ]) assert.ok(routes.includes(fragment), 'Missing approval guard: ' + fragment);
});

test('article backup restore compares the exact version returned by Blogger after publication', () => {
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS applied_version_updated_at TIMESTAMPTZ'));
  for (const fragment of [
    "SET status='restoring'",
    "row.applied_version_updated_at",
    "live.updated ? Date.parse(live.updated) : NaN",
    "liveUpdatedAt !== appliedVersionUpdatedAt",
    "status='restored'",
    "O artigo mudou no Blogger depois da aplicação"
  ]) assert.ok(routes.includes(fragment), 'Missing exact-version restore guard: ' + fragment);
  const restoreStart = routes.indexOf("router.post(\n  '/proposals/:id/restore'");
  const restoreEnd = routes.indexOf("\nrouter.", restoreStart + 1);
  const restoreRoute = routes.slice(restoreStart, restoreEnd < 0 ? undefined : restoreEnd);
  assert.ok(restoreStart >= 0);
  assert.ok(!restoreRoute.includes('liveUpdatedAt > appliedAt'));
});

test('article proposal review is available in Settings with isolated side-by-side previews', () => {
  for (const fragment of [
    'id="refreshArticleProposals"',
    'id="articleProposalList"',
    'function openArticleProposalReview',
    'articleOldPreview',
    'articleNewPreview',
    'articleOldHtml',
    'articleNewHtml',
    'Aprovar esta proposta e publicar o HTML no Blogger',
    'Restaurar o HTML original deste artigo no Blogger',
    'loadArticleProposals()'
  ]) assert.ok(html.includes(fragment), 'Missing article review UI: ' + fragment);
});

test('article proposal detail endpoint is authenticated, owner-scoped, and no-store', () => {
  for (const fragment of [
    "router.get('/proposals/:id', currentUser",
    'pb.previous_html,pb.proposed_html,pb.status',
    'pb.base_updated_at,pb.applied_at,pb.restored_at',
    'pb.user_id=$2 AND p.user_id=$2',
    "Cache-Control', 'no-store'"
  ]) assert.ok(routes.includes(fragment), 'Missing article detail contract: ' + fragment);
});

test('article proposals cannot be created without a verified Blogger source timestamp', () => {
  assert.ok(routes.includes("const baseUpdatedAt = r.rows[0].updated_at ? Date.parse(r.rows[0].updated_at) : NaN"));
  assert.ok(routes.includes("error: 'blogger_post_version_unavailable'"));
  assert.ok(routes.includes('Sincronize este artigo com o Blogger antes de criar uma proposta'));
});

test('article approval treats a null base timestamp as unavailable rather than Unix epoch', () => {
  assert.ok(routes.includes("const baseUpdatedAt = row.base_updated_at ? Date.parse(row.base_updated_at) : NaN"));
  assert.ok(routes.includes("const liveUpdatedAt = live.updated ? Date.parse(live.updated) : NaN"));
  assert.ok(routes.includes('if (!Number.isFinite(baseUpdatedAt) || !Number.isFinite(liveUpdatedAt))'));
});

test('pending article proposals can be explicitly rejected without publishing', () => {
  assert.ok(routes.includes("router.post('/proposals/:id/reject', currentUser, requireCsrf"));
  assert.ok(routes.includes("SET status='rejected'"));
  assert.ok(routes.includes("'proposal_rejected'"));
  assert.ok(html.includes('reject-article-proposal'));
  assert.ok(html.includes("'/proposals/'+encodeURIComponent(btn.dataset.id)+'/reject'"));
  assert.ok(html.includes('Rejeitar esta proposta? Ela permanecerá no histórico'));
});

test('article proposal write errors release the applying state for a guarded retry', () => {
  assert.ok(routes.includes('catch (writeError) {'));
  assert.ok(routes.includes("SET status='pending'"));
  assert.ok(routes.includes("WHERE id=$1 AND user_id=$2 AND status='applying'"));
});


test('Blogger post update returns the canonical updated resource', () => {
  assert.ok(blogger.includes('const response = await api.posts.update({'));
  assert.ok(blogger.includes('return response.data;'));
});

test('article approval refreshes the local Blogger version timestamp', () => {
  assert.ok(routes.includes('updatedPost = await updatePost('));
  assert.ok(routes.includes('updated_at=$3'));
  assert.ok(routes.includes('updatedPost?.updated ? new Date(updatedPost.updated) : null'));
});

test('article restore refreshes the local Blogger version timestamp', () => {
  assert.ok(routes.includes('restoredPost = await updatePost('));
  assert.ok(routes.includes('restoredPost?.updated ? new Date(restoredPost.updated) : null'));
});


test('article approval and restore invalidate the local source version if Blogger omits updated', () => {
  const articleRouteStart = routes.indexOf("'/proposals/:id/approve'");
  const articleRestoreStart = routes.indexOf("'/proposals/:id/restore'");
  const recoveryStart = routes.indexOf("'/proposals/:id/recover'");
  const articleRouteEnd = routes.indexOf("\nrouter.", articleRestoreStart + 1);
  const articleRoutes = routes.slice(articleRouteStart, recoveryStart) +
    routes.slice(articleRestoreStart, articleRouteEnd < 0 ? undefined : articleRouteEnd);
  assert.ok(articleRouteStart >= 0 && articleRestoreStart > articleRouteStart);
  assert.equal((articleRoutes.match(/updated_at=\$3/g) || []).length, 3);
  assert.ok(articleRoutes.includes('applied_version_updated_at=$3'));
  assert.ok(!routes.includes('updated_at=COALESCE($3,updated_at)'));
  assert.ok(routes.includes('updatedPost?.updated ? new Date(updatedPost.updated) : null'));
  assert.ok(routes.includes('restoredPost?.updated ? new Date(restoredPost.updated) : null'));
});


test('sidebar navigation tracks panel changes without requiring a page reload', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(html.includes("window.dispatchEvent(new Event('bc:panelchange'))"));
  assert.ok(shell.includes("window.addEventListener('bc:panelchange',markActive)"));
  assert.ok(shell.includes("link.setAttribute('aria-current','page')"));
});

test('mobile navigation exposes its controlled sidebar and restores focus on close', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("sidebar.id='bc-sidebar'"));
  assert.ok(shell.includes('aria-controls="bc-sidebar"'));
  assert.ok(shell.includes("menu.focus()"));
  assert.ok(shell.includes("event.key==='Escape'"));
});

test('page inventory labels distinguish live Blogger reads from locally synchronized articles', () => {
  assert.ok(html.includes('Páginas encontradas no Blogger'));
  assert.ok(html.includes('consultadas diretamente no Blogger'));
  assert.ok(html.includes('não as grava na tabela local de artigos'));
});

test('multi-blog scan reports current progress and locks blog switching during the scan', () => {
  assert.ok(html.includes("$('blogSelect').disabled=true;$('refresh').disabled=true"));
  assert.ok(html.includes("'Examinando blog '+(i+1)+' de '+blogs.length"));
  assert.ok(html.includes("$('blogSelect').disabled=false;$('refresh').disabled=false"));
});

test('failed blog scans show escaped per-blog reasons instead of only an aggregate count', () => {
  assert.ok(html.includes('var errorDetails=Object.keys(blogScanErrors)'));
  assert.ok(html.includes('esc(blogScanErrors[id])'));
  assert.ok(html.includes("failed?'<ul class=\"bi-muted\">'+errorDetails+'</ul>':'"));
});

test('workspace styles retain visible keyboard focus and respect reduced motion preferences', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes(':focus-visible'));
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
  assert.ok(css.includes('.bc-alert-count{animation:none}'));
});


test('global scan summary still displays failures when every blog analysis fails', () => {
  assert.ok(html.includes("if(!entries.length&&!Object.keys(blogScanErrors).length)"));
  assert.ok(html.includes("var failed=Object.keys(blogScanErrors).length"));
  assert.ok(html.includes("failed?'<ul class=\"bi-muted\">'+errorDetails+'</ul>':''"));
});


test('five primary workspace sections implement semantic tab and tabpanel relationships', () => {
  assert.ok(html.includes('role="tablist"'));
  for (const id of ['painel','conteudo','paginas','estrutura','configuracoes']) {
    assert.ok(html.includes('id="tab-'+id+'" role="tab" aria-controls="'+id+'"'));
    assert.ok(html.includes('id="'+id+'" class="bi-panel" role="tabpanel" aria-labelledby="tab-'+id+'"'));
  }
  for (const id of ['dominio','adsense','seo']) assert.ok(html.includes('id="'+id+'" class="bi-panel"'));
});

test('workspace tabs support arrow, Home and End keyboard navigation', () => {
  assert.ok(html.includes("event.key==='ArrowRight'"));
  assert.ok(html.includes("event.key==='ArrowLeft'"));
  assert.ok(html.includes("event.key==='Home'"));
  assert.ok(html.includes("event.key==='End'"));
  assert.ok(html.includes('tabs[next].focus()'));
});

test('only the active workspace tab participates in sequential keyboard navigation', () => {
  assert.ok(html.includes('tab.tabIndex=active?0:-1'));
  assert.ok(html.includes('tabindex="0" data-panel="painel"'));
  assert.ok(html.includes('tabindex="-1" data-panel="conteudo"'));
});

test('blog card actions are disabled and guarded during a multi-blog scan', () => {
  assert.ok(html.includes("var scanInProgress=false"));
  assert.ok(html.includes("(scanInProgress?' disabled':'')"));
  assert.ok(html.includes("if(scanInProgress)return;selectedBlogId=String(btn.dataset.id)"));
  assert.ok(html.includes("scanInProgress=true;$('app').setAttribute('aria-busy','true')"));
});

test('scan completion is announced as an error when any blog failed', () => {
  assert.ok(html.includes("failed?'error':'success'"));
  assert.ok(html.includes("failed?'concluído parcialmente':'concluído'"));
});

test('application exposes busy state during the full scan and clears it afterward', () => {
  assert.ok(html.includes("$('app').setAttribute('aria-busy','true')"));
  assert.ok(html.includes("$('app').removeAttribute('aria-busy')"));
  assert.ok(html.includes('scanInProgress=false'));
});

test('page inventory distinguishes an unsuccessful request from a confirmed empty inventory', () => {
  assert.ok(html.includes('if(!inventory)'));
  assert.ok(html.includes('A consulta de páginas não foi concluída'));
  assert.ok(html.includes('Nenhuma página foi retornada para este blog.'));
});


test('mobile drawer has a dedicated accessible backdrop that closes the menu', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(shell.includes("backdrop.setAttribute('aria-label','Fechar menu')"));
  assert.ok(shell.includes("backdrop.addEventListener('click',()=>closeMenu())"));
  assert.ok(css.includes('.bc-backdrop[hidden]{display:none}'));
  assert.ok(css.includes('background:rgba(16,24,40,.42)'));
});

test('closed mobile drawer is removed from keyboard and accessibility navigation', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes('sidebar.inert=isMobile()'));
  assert.ok(shell.includes('sidebar.inert=false'));
  assert.ok(shell.includes('backdrop.hidden=true'));
});

test('opening the mobile drawer moves focus to its first navigation link', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("const firstLink=sidebar.querySelector('.bc-nav a')"));
  assert.ok(shell.includes('if(firstLink)firstLink.focus()'));
});

test('mobile drawer traps keyboard focus at both ends while open', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("if(event.key==='Tab')"));
  assert.ok(shell.includes('event.shiftKey'));
  assert.ok(shell.includes('event.preventDefault();last.focus()'));
  assert.ok(shell.includes('event.preventDefault();first.focus()'));
});

test('mobile drawer locks background scrolling and restores the previous overflow value', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("previousBodyOverflow=document.body.style.overflow"));
  assert.ok(shell.includes("document.body.style.overflow='hidden'"));
  assert.ok(shell.includes('document.body.style.overflow=previousBodyOverflow'));
});

test('Escape closes the mobile drawer and returns focus to its trigger', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("if(event.key==='Escape'){event.preventDefault();closeMenu();return;}"));
  assert.ok(shell.includes('if(restoreFocus && isMobile())menu.focus()'));
});

test('mobile drawer does not steal focus after a navigation link is selected', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("closeMenu({restoreFocus:false})"));
});

test('responsive navigation removes the mobile drawer state when returning to desktop width', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("if(!isMobile())"));
  assert.ok(shell.includes('sidebar.inert=false'));
  assert.ok(shell.includes('closeMenu({restoreFocus:false})'));
});

test('mobile navigation provides minimum touch target sizes and contained drawer scrolling', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.bc-nav a{min-height:44px}'));
  assert.ok(css.includes('.bc-menu{min-width:44px;min-height:44px}'));
  assert.ok(css.includes('overscroll-behavior:contain'));
});

test('mobile backdrop stays below the drawer and is hidden on desktop layouts', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('z-index:25'));
  assert.ok(css.includes('@media(min-width:1025px){.bc-backdrop{display:none!important}}'));
  assert.ok(css.includes('.bc-sidebar{z-index:30;overscroll-behavior:contain}'));
});


test('proposal review dialog has an explicit focus target and accessible description', () => {
  assert.ok(html.includes('id="modalDialog" class="bi-modal" role="dialog"'));
  assert.ok(html.includes('aria-describedby="modalBody" tabindex="-1"'));
});

test('opening a modal remembers the element that launched it', () => {
  assert.ok(html.includes('modalReturnFocus=document.activeElement'));
  assert.ok(html.includes('modalReturnFocus=null'));
});

test('modal opening makes the application inert until the dialog closes', () => {
  assert.ok(html.includes("$('app').inert=true"));
  assert.ok(html.includes("$('app').inert=modalPreviousAppInert"));
});

test('modal opening hides background application content from assistive technology', () => {
  assert.ok(html.includes("$('app').setAttribute('aria-hidden','true')"));
  assert.ok(html.includes("$('app').removeAttribute('aria-hidden')"));
  assert.ok(html.includes("setAttribute('aria-hidden',modalPreviousAppAriaHidden)"));
});

test('modal prevents background scrolling while preserving the previous body overflow', () => {
  assert.ok(html.includes("modalPreviousOverflow=document.body.style.overflow"));
  assert.ok(html.includes("document.body.style.overflow='hidden'"));
  assert.ok(html.includes("document.body.style.overflow=modalPreviousOverflow"));
});

test('modal traps forward and reverse Tab navigation within its focusable controls', () => {
  assert.ok(html.includes("if(e.key!=='Tab')return"));
  assert.ok(html.includes('e.shiftKey'));
  assert.ok(html.includes('e.preventDefault();last.focus()'));
  assert.ok(html.includes('e.preventDefault();first.focus()'));
});

test('Escape closes only an open modal and prevents its default action', () => {
  assert.ok(html.includes('if(!modalIsOpen())return'));
  assert.ok(html.includes("if(e.key==='Escape'){e.preventDefault();closeModal();return;}"));
  assert.ok(html.includes('if(!modalIsOpen())return;'));
});

test('closing a modal restores focus only to a still-connected opener', () => {
  assert.ok(html.includes('target && target.isConnected'));
  assert.ok(html.includes("typeof target.focus==='function'"));
  assert.ok(html.includes('target.focus()'));
});

test('modal focus fallback remains available when no interactive controls exist', () => {
  assert.ok(html.includes("if(!focusable.length){e.preventDefault();$('modalDialog').focus();return;}"));
  assert.ok(html.includes('function modalFocusable()'));
});

test('proposal review dialog adapts its previews and scrolling to narrow screens', () => {
  assert.ok(html.includes('max-height:85dvh'));
  assert.ok(html.includes('grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))'));
  assert.ok(html.includes('.bi-modal iframe{display:block;max-width:100%}'));
  assert.ok(html.includes('.bi-modal iframe{height:220px!important}'));
});


test('selected Blogger workspace is restored from session storage when still connected', () => {
  assert.ok(html.includes("selectedBlogStorageKey='blogger-intelligence:selected-blog'"));
  assert.ok(html.includes('readSessionPreference(selectedBlogStorageKey)'));
  assert.ok(html.includes('blogs.some(function(b){return String(b.id)===rememberedBlogId;})'));
});

test('unavailable session storage does not prevent workspace initialization', () => {
  assert.ok(html.includes('function readSessionPreference(key){try{'));
  assert.ok(html.includes("catch(error){return '';}"));
  assert.ok(html.includes('function writeSessionPreference(key,value){try{'));
});

test('selected blog preference is cleared when the account has no connected blogs', () => {
  assert.ok(html.includes("selectedBlogId='';writeSessionPreference(selectedBlogStorageKey,'')"));
});

test('selected blog is persisted when chosen from the connected blogs cards', () => {
  assert.ok(html.includes('selectedBlogId=String(btn.dataset.id);writeSessionPreference(selectedBlogStorageKey,selectedBlogId)'));
});

test('selected blog is persisted when changed through the blog selector', () => {
  assert.ok(html.includes("selectedBlogId=this.value;writeSessionPreference(selectedBlogStorageKey,selectedBlogId)"));
});

test('workspace panel navigation creates browser history entries instead of replacing them', () => {
  assert.ok(html.includes('history.pushState(null,\'\',\'#\'+id)'));
  assert.ok(!html.includes("history.replaceState(null,'','#'+id)"));
});

test('browser Back and Forward restore the corresponding workspace panel', () => {
  assert.ok(html.includes("window.addEventListener('popstate',syncPanelFromLocation)"));
  assert.ok(html.includes('function syncPanelFromLocation()'));
});

test('direct hash navigation updates the visible workspace panel', () => {
  assert.ok(html.includes("window.addEventListener('hashchange',syncPanelFromLocation)"));
  assert.ok(html.includes("setPanel(id,{updateHistory:false})"));
});

test('invalid or unknown workspace hashes fall back to the overview panel', () => {
  assert.ok(html.includes("else setPanel('painel',{updateHistory:false})"));
});

test('initial workspace load synchronizes the visible panel with the URL', () => {
  assert.ok(html.includes('syncPanelFromLocation();'));
});


test('Blogger workspace provides a keyboard skip link to the main content', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("skip.className='bc-skip-link'"));
  assert.ok(shell.includes("skip.textContent='Pular para o conteúdo principal'"));
});

test('main workspace content receives a stable target ID when missing', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("if(!content.id)content.id='bc-main-content'"));
  assert.ok(shell.includes("skip.href='#'+content.id"));
});

test('main workspace content can receive keyboard focus from the skip link', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("if(!content.hasAttribute('tabindex'))content.setAttribute('tabindex','-1')"));
  assert.ok(shell.includes('skip.addEventListener(\'click\',event=>{event.preventDefault();content.focus();})'));
});

test('main workspace content has a descriptive accessible label when none exists', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("aria-label','Conteúdo principal do Blogger Intelligence'"));
});

test('workspace navigation announces the active area to assistive technology', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("live.setAttribute('role','status')"));
  assert.ok(shell.includes("live.setAttribute('aria-live','polite')"));
});

test('navigation live region announces the active section name', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("const announcement='Área atual: '+active.label"));
  assert.ok(shell.includes('live.textContent=announcement'));
});

test('topbar section heading follows the active Blogger workspace area', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("strong.textContent=active.label"));
  assert.ok(shell.includes("const heading=top.querySelector('.bc-context')"));
});

test('unknown navigation hashes fall back to the overview item in the sidebar', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("items.find(item=>item.id===hash)||items[0]"));
});

test('active navigation state is refreshed when browser history moves backward or forward', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("window.addEventListener('popstate',markActive)"));
});

test('skip link and live announcements remain visually accessible without shifting the layout', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.bc-skip-link:focus'));
  assert.ok(css.includes('.bc-live{position:absolute!important'));
  assert.ok(css.includes('@media(prefers-reduced-motion:reduce){.bc-skip-link{transition:none}}'));
});


test('decorative workspace brand and navigation glyphs are hidden from screen readers', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes('class="bc-brand-mark" aria-hidden="true"'));
  assert.ok(shell.includes('class="bc-nav-icon" aria-hidden="true"'));
});
test('navigation status declares which live-region changes should be announced', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("live.setAttribute('aria-relevant','additions text')"));
  assert.ok(shell.includes("live.setAttribute('aria-atomic','true')"));
});
test('repeated history events do not re-announce an unchanged workspace section', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("let lastAnnouncedSection=''"));
  assert.ok(shell.includes('if(announcement!==lastAnnouncedSection)'));
});
test('restoring a page from the back-forward cache resynchronizes navigation and closes stale drawers', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("window.addEventListener('pageshow'"));
  assert.ok(shell.includes("markActive();});"));
});
test('leaving a page while the mobile drawer is open releases its scroll lock', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("window.addEventListener('pagehide'"));
  assert.ok(shell.includes("closeMenu({restoreFocus:false})"));
});
test('programmatic focus cannot escape an open mobile navigation drawer', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("document.addEventListener('focusin'"));
  assert.ok(shell.includes("!sidebar.contains(event.target) && event.target!==menu"));
});
test('responsive drawer state follows tablet and mobile media-query changes including orientation and viewport transitions', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("const mobileQuery=typeof window.matchMedia==='function'?window.matchMedia('(max-width: 1024px)'):null"));
  assert.ok(shell.includes("mobileQuery.addEventListener('change',handleViewportChange)"));
  assert.ok(shell.includes("mobileQuery.addListener(handleViewportChange)"));
});
test('responsive drawer still handles browsers that dispatch resize without media-query change', () => {
  const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes("window.addEventListener('resize',handleViewportChange)"));
});
test('workspace navigation preserves visible focus cues in forced-colors mode', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('@media(forced-colors:active)'));
  assert.ok(css.includes('outline:2px solid Highlight'));
});
test('forced-colors mode retains a visible boundary for the mobile drawer backdrop', () => {
  const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.bc-backdrop{border:1px solid CanvasText}'));
});


test('workspace shell uses the dynamic viewport height on modern mobile browsers',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-shell{min-height:100dvh}'));});
test('sidebar height follows the dynamic viewport instead of the legacy fixed viewport',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-sidebar{height:100dvh}'));});
test('workspace respects device safe areas above and below the content',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('env(safe-area-inset-top)'));assert.ok(css.includes('env(safe-area-inset-bottom)'));});
test('mobile workspace content respects left and right display cutouts',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('env(safe-area-inset-left)'));assert.ok(css.includes('env(safe-area-inset-right)'));});
test('topbar can wrap its context instead of overflowing narrow tablet layouts',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-topbar{flex-wrap:wrap}'));});
test('topbar context text can shrink and wrap long labels',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-context{min-width:0;overflow-wrap:anywhere}'));});
test('navigation labels can wrap without forcing horizontal overflow',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-nav a{min-width:0;overflow-wrap:anywhere}'));});
test('navigation glyphs retain a stable width when labels wrap',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-nav-icon{flex:0 0 20px}'));});
test('hover decoration is limited to devices that actually support precise hover',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('@media(hover:hover) and (pointer:fine)'));});
test('forced-colors mode preserves visible boundaries around sidebar and content cards',()=>{const css=readFileSync(new URL('../public/blogger-shell.css',import.meta.url),'utf8');assert.ok(css.includes('.bc-sidebar,.bc-content .card{border:1px solid CanvasText}'));});


test('Blogger action buttons provide at least a 44px touch target',()=>{assert.ok(html.includes('.bi-btn,.bi-tab,.bi-select{min-height:44px}'));});
test('workspace tabs center their labels inside a stable touch target',()=>{assert.ok(html.includes('.bi-tab{display:inline-flex;align-items:center;justify-content:center}'));});
test('blog selector meets the minimum touch height on tablets',()=>{assert.ok(html.includes('.bi-btn,.bi-tab,.bi-select{min-height:44px}'));});
test('modal close control meets the 44px touch target guideline',()=>{assert.ok(html.includes('.bi-modal-close{width:44px;height:44px;min-width:44px;min-height:44px}'));});
test('primary action buttons expose a high-visibility keyboard focus outline',()=>{assert.ok(html.includes('.bi-btn:focus-visible,.bi-tab:focus-visible,.bi-select:focus-visible,.bi-modal-close:focus-visible'));});
test('workspace tabs expose a high-visibility keyboard focus outline',()=>{assert.ok(html.includes('.bi-tab:focus-visible'));});
test('blog selector exposes a high-visibility keyboard focus outline',()=>{assert.ok(html.includes('.bi-select:focus-visible'));});
test('long status and helper text wraps without horizontal overflow',()=>{assert.ok(html.includes('.bi-muted,.bi-note,.bi-empty,.bi-status{overflow-wrap:anywhere;word-break:normal}'));});
test('forced-colors mode preserves recognizable action and close buttons',()=>{assert.ok(html.includes('.bi-btn,.bi-btn.secondary,.bi-modal-close{border:1px solid ButtonText;background:ButtonFace;color:ButtonText}'));});
test('forced-colors mode distinguishes the selected workspace tab and form controls',()=>{assert.ok(html.includes('.bi-tab[aria-selected=true]{outline:2px solid Highlight;outline-offset:1px}'));assert.ok(html.includes('.bi-select{border:1px solid ButtonText;background:Field;color:FieldText}'));});


test('stale blog profile responses cannot overwrite the currently selected blog',()=>{assert.ok(html.includes('var requestVersion=++profileLoadVersion'));assert.ok(html.includes('String(selectedBlogId)!==String(id)'));});
test('stale selected-blog analysis and inventory responses are ignored after switching blogs',()=>{assert.ok(html.includes('var requestVersion=++selectedBlogLoadVersion'));assert.ok(html.includes('var isCurrent=function(){return requestVersion===selectedBlogLoadVersion&&String(selectedBlogId)===id;}'));});
test('older article proposal refreshes cannot overwrite a newer result',()=>{assert.ok(html.includes('var requestVersion=++articleProposalLoadVersion'));assert.ok(html.includes('if(requestVersion!==articleProposalLoadVersion)return;'));});
test('older page proposal refreshes cannot overwrite a newer result',()=>{assert.ok(html.includes('var requestVersion=++pageProposalLoadVersion'));assert.ok(html.includes('if(requestVersion!==pageProposalLoadVersion)return;'));});
test('initialization waits for both proposal lists to finish loading',()=>{assert.ok(html.includes('await Promise.all([loadPageProposals(),loadArticleProposals()])'));});
test('workspace refresh and full scan cannot overlap in either start order',()=>{assert.ok(html.includes('if(refreshInProgress||scanInProgress)return;'));assert.ok(html.includes('if(scanInProgress||refreshInProgress)return;'));assert.ok(html.includes("$('scan').disabled=true;$('refresh').setAttribute('aria-busy','true')"));});
test('workspace refresh exposes and clears its accessible busy state',()=>{assert.ok(html.includes("$('refresh').setAttribute('aria-busy','true')"));assert.ok(html.includes("$('refresh').removeAttribute('aria-busy')"));});
test('full scan exposes a busy state on the scan action and clears it on completion',()=>{assert.ok(html.includes("$('scan').setAttribute('aria-busy','true')"));assert.ok(html.includes("$('scan').removeAttribute('aria-busy')"));});
test('scan status updates are announced as complete atomic messages',()=>{assert.ok(html.includes("el.setAttribute('aria-atomic','true')"));});
test('article and page proposal lists announce loading and result changes accessibly',()=>{assert.ok(html.includes('id="articleProposalList" class="bi-empty" role="status" aria-live="polite" aria-atomic="true"'));assert.ok(html.includes('id="pageProposalList" class="bi-empty" role="status" aria-live="polite" aria-atomic="true"'));});

test('backup and recovery is discoverable inside Settings and uses the protected admin page', () => {
  assert.ok(html.includes('<section id="configuracoes"'));
  assert.ok(html.includes('<h2>Backup e recuperação</h2>'));
  assert.ok(html.includes('href="/api/admin-backup/page"'));
  assert.ok(html.includes('Abrir Backup e recuperação'));
});


test('sidebar follows Blogger core navigation and groups supplemental tools beneath settings',()=>{
  const shell=readFileSync(new URL('../public/blogger-shell.js',import.meta.url),'utf8');
  assert.ok(shell.includes("items.filter(item=>item.group==='main')"));
  assert.ok(shell.includes("items.filter(item=>item.group==='settings')"));
  assert.ok(shell.includes("items.filter(item=>item.group==='action')"));
  assert.ok(shell.includes('bc-nav-group'));
  assert.ok(shell.includes('bc-nav-subitem'));
  assert.ok(shell.indexOf("items.filter(item=>item.group==='action')")<shell.indexOf("items.filter(item=>item.group==='main')"));
  assert.ok(shell.indexOf("items.filter(item=>item.group==='main')")<shell.indexOf("items.filter(item=>item.group==='settings')"));
});


test('nested settings destinations retain Settings as their parent navigation context',()=>{
  const shell=readFileSync(new URL('../public/blogger-shell.js',import.meta.url),'utf8');
  assert.ok(shell.includes("if(active.group==='settings')"));
  assert.ok(shell.includes("settingsLink.setAttribute('aria-current','location')"));
});


test('standalone visual demo is offline, clearly fictional, and exposes the requested areas',()=>{
  const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
  for(const id of ['painel','artigos','paginas','tema','configuracoes','dominio','adsense','seo']) assert.match(demo,new RegExp('id="'+id+'"'));
  assert.match(demo,/MODO DEMONSTRAÇÃO/);
  assert.match(demo,/dados fictícios/);
  assert.match(demo,/Backup e recuperação/);
  assert.doesNotMatch(demo,/<script[^>]+src=/i);
  assert.doesNotMatch(demo,/fetch\s*\(|XMLHttpRequest|\/api\//i);
  assert.doesNotMatch(demo,/googleapis|blogger\.googleapis|client_secret|access_token/i);
});


test('standalone demo drawer keeps keyboard focus contained and hidden sidebar inert',()=>{
  const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
  assert.match(demo,/side\.inert=innerWidth<=1024/);
  assert.match(demo,/e\.key==='Escape'/);
  assert.match(demo,/e\.key==='Tab'/);
  assert.match(demo,/document\.activeElement===last/);
  assert.match(demo,/addEventListener\('resize'/);
});


test('standalone demo drawer locks background scrolling and restores the previous focus target',()=>{
  const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
  assert.match(demo,/document\.body\.style\.overflow='hidden'/);
  assert.match(demo,/document\.body\.style\.overflow=previousOverflow/);
  assert.match(demo,/returnFocus&&returnFocus\.isConnected\?returnFocus:hamb/);
  assert.match(demo,/document\.addEventListener\('focusin'/);
});

test('standalone demo drawer releases its scroll lock when the page is hidden',()=>{
  const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
  assert.match(demo,/addEventListener\('pagehide'/);
  assert.match(demo,/if\(app\.classList\.contains\('open'\)\)close\(false\)/);
});


test('standalone demo provides a skip link, named main landmark, and controlled drawer button',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/<a class="skip-link" href="#main-content">/);
 assert.match(demo,/<main class="main" id="main-content" tabindex="-1"(?: aria-label="[^"]+")?>/);
 assert.match(demo,/<button[^>]*class="hamb"[^>]*id="hamb"[^>]*aria-controls="sidebar"/);
});

test('standalone demo updates the document title when its active section changes',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/document\.title=names\[id\]\+' — Demonstração Blogger SEO Intelligence'/);
});

test('standalone demo has visible keyboard focus and forced-colors support',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/\.skip-link:focus/);
 assert.match(demo,/a:focus-visible,button:focus-visible/);
 assert.match(demo,/@media\(forced-colors:active\)/);
});

test('standalone demo section IDs are unique and navigation uses fragment references',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 const ids=[...demo.matchAll(/\sid="([^"]+)"/g)].map(match=>match[1]);
 assert.equal(ids.length,new Set(ids).size);
 for(const id of ['painel','artigos','paginas','tema','configuracoes','dominio','adsense','seo']) assert.ok(demo.includes('href="#'+id+'"'));
});


test('standalone demo closes the mobile drawer and moves focus to the selected panel after navigation',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/if\(innerWidth<=1024&&app\.classList\.contains\('open'\)\)close\(false\)/);
 assert.match(demo,/addEventListener\('hashchange',\(\)=>nav\(true\)\)/);
 assert.match(demo,/if\(moveFocus\)document\.getElementById\(id\)\.focus\(\)/);
 assert.match(demo,/<main class="main" id="main-content" tabindex="-1"(?: aria-label="[^"]+")?>/);
});


test('standalone demo panels are programmatically focusable for accessible section navigation',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 for(const id of ['painel','artigos','paginas','tema','configuracoes','dominio','adsense','seo']){
  assert.match(demo,new RegExp('<section class="panel" id="'+id+'" tabindex="-1"'));
 }
});

test('standalone demo moves focus to the selected panel after fragment navigation',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/addEventListener\('hashchange',\(\)=>nav\(true\)\)/);
 assert.match(demo,/if\(moveFocus\)document\.getElementById\(id\)\.focus\(\)/);
 assert.doesNotMatch(demo,/side\.addEventListener\('click',e=>\{if\(e\.target\.closest\('a'\)\)setTimeout\(nav,0\)\}\)/);
});

test('standalone demo normalizes unknown URL fragments to the overview panel',()=>{
 const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');
 assert.match(demo,/if\(!names\[id\]\)\{id='painel';if\(location\.hash&&location\.hash!=='#painel'\)history\.replaceState\(null,'','#painel'\)\}/);
});

test('mobile layout accounts for Android safe-area insets',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\.main\{padding:calc\(22px \+ env\(safe-area-inset-top\)\)/);});

test('demo prevents long unbroken text from causing horizontal overflow',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/body\{margin:0;overflow-wrap:anywhere(?:;-webkit-font-smoothing:antialiased)?\}/);});

test('compact phones receive tighter card and statistic spacing',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(max-width:380px\)\{\.card\{padding:13px\}/);});

test('short landscape screens keep the drawer content scrollable',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(orientation:landscape\) and \(max-height:500px\)\{aside\{overflow-y:auto/);});

test('reduced-motion preference disables nonessential transitions and animations',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{/);});

test('navigation landmark describes its purpose',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<nav class="nav" aria-label="Navegação" aria-describedby="nav-hint">/);assert.match(demo,/<p id="nav-hint" class="muted">/);});

test('each demo navigation link identifies its controlled panel',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');for(const id of ['painel','artigos','paginas','tema','configuracoes','dominio','adsense','seo'])assert.ok(demo.includes('data-id="'+id+'" aria-controls="'+id+'"'));});

test('main landmark has an explicit accessible name',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<main class="main" id="main-content" tabindex="-1" aria-label="Conteúdo da demonstração">/);});

test('current section title is announced to assistive technology',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<strong id="context" aria-live="polite" aria-atomic="true">/);});

test('demo status message announces complete updates',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="msg" class="banner" role="status" aria-live="polite" aria-atomic="true" hidden/);});


test('standalone demo viewport supports edge-to-edge mobile safe areas',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">/);});
test('standalone demo declares a concise search and sharing description',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<meta name="description" content="[^"]+">/);});
test('standalone demo browser chrome uses its neutral page theme color',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<meta name="theme-color" content="#f7f8fa">/);});
test('standalone demo explicitly declares its supported light color scheme',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/:root\{color-scheme:light;/);});
test('standalone demo prevents mobile text autosizing from breaking layout',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/html\{-webkit-text-size-adjust:100%;text-size-adjust:100%/);});
test('standalone demo applies legible font rendering without external assets',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/body\{margin:0;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased\}/);});
test('standalone demo section headings retain a visible scroll offset',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\.panel h1,\.panel h2\{scroll-margin-top:18px\}/);});
test('standalone demo disabled actions have a recognizable visual state',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\.btn:disabled\{opacity:\.55;cursor:not-allowed\}/);});
test('standalone demo print mode hides navigation and preserves readable content',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media print\{aside,\.hamb,\.overlay,\.tag,\.btn,\.skip-link\{display:none!important\}/);assert.match(demo,/@page\{margin:14mm\}/);});
test('standalone demo print layout avoids splitting cards across pages',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\.card\{break-inside:avoid;border:1px solid #999/);});


test('demo grid children can shrink without forcing horizontal overflow',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.app>\*\{min-width:0\}/);});
test('demo content container fills narrow viewports without exceeding its parent',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.content\{width:100%;min-width:0\}/);});
test('demo cards and statistics safely wrap long content',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.card,.stat\{min-width:0;overflow-wrap:anywhere\}/);});
test('demo touch controls avoid delayed gesture handling on tablets',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.btn,.hamb,.overlay\{touch-action:manipulation\}/);});
test('demo pointer controls expose an interactive cursor',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.btn,.hamb\{cursor:pointer\}/);});
test('demo active navigation item is distinguished by weight as well as color',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/.nav a\[aria-current=page\]\{font-weight:700\}/);});
test('demo hover effects are restricted to devices with precise pointers',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(hover:hover\) and \(pointer:fine\)\{\.btn:hover/);});
test('demo offers stronger boundaries and text contrast when requested by the OS',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(prefers-contrast:more\)\{\.card,.stat,.note,.banner,.nav a\{border:2px solid currentColor\}/);});
test('demo cards and disabled controls retain boundaries in forced-colors mode',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(forced-colors:active\)\{\.card,.stat,.note,.banner\{border:1px solid CanvasText\}/);});
test('demo adapts header and content spacing to narrow and short landscape screens',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/@media\(max-width:600px\)\{\.top\{align-items:flex-start\}/);assert.match(demo,/@media\(max-height:420px\) and \(max-width:1024px\)/);});


test('standalone demo article search has an explicitly associated accessible label and controlled list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="articleSearch">/);assert.match(demo,/id="articleSearch" type="search"[^>]*aria-controls="articleList"/);});
test('standalone demo article search reports filtered counts and sort order through live status',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="articleSearchStatus" class="muted" role="status" aria-live="polite" aria-atomic="true"/);assert.match(demo,/status\.textContent=filtered\?ordered\.length\+' de '\+items\.length/);assert.match(demo,/Ordem alfabética crescente/);});
test('standalone demo article search filters only its own example items',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="articleList"[^>]*>[\s\S]*?data-search-item/);assert.match(demo,/setupFilter\('articleSearch','articleList'/);});
test('standalone demo article search exposes a clear control that returns focus to the field',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="clearArticleSearch" type="button"/);assert.match(demo,/clear\.addEventListener\('click',\(\)=>\{input\.value='';category\.value='all';statusFilter\.value='all';apply\(\);input\.focus\(\)\}\)/);});
test('standalone demo article search supports Escape to clear the query',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/event\.key==='Escape'&&\(input\.value\|\|category\.value!=='all'\|\|statusFilter\.value!=='all'\)/);});
test('standalone demo page search has an explicitly associated accessible label and controlled list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="pageSearch">/);assert.match(demo,/id="pageSearch" type="search"[^>]*aria-controls="pageList"/);});
test('standalone demo page search reports result counts through an atomic live region',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="pageSearchStatus" class="muted" role="status" aria-live="polite" aria-atomic="true"/);assert.match(demo,/setupFilter\('pageSearch','pageList'/);});
test('standalone demo page search filters its own example items and exposes an empty state',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="pageList"[^>]*>[\s\S]*?data-search-item/);assert.match(demo,/id="pageNoResults" class="muted" role="status" aria-live="polite" aria-atomic="true" hidden/);});
test('standalone demo page search clear control is keyboard operable and restores focus',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="clearPageSearch" type="button"/);assert.match(demo,/clear\.addEventListener\('click',\(\)=>\{input\.value='';category\.value='all';statusFilter\.value='all';apply\(\);input\.focus\(\)\}\)/);});
test('standalone demo search normalizes accents and case before matching sample titles',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/normalize\('NFD'\)/);assert.match(demo,/toLocaleLowerCase\('pt-BR'\)/);});


test('standalone demo article list exposes a labelled sort selector',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="articleSort">/);assert.match(demo,/id="articleSort" aria-controls="articleList"/);});
test('standalone demo article sort provides original, ascending and descending choices',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');const select=demo.match(/<select id="articleSort"[\s\S]*?<\/select>/)?.[0]||'';for(const value of ['original','asc','desc'])assert.match(select,new RegExp('value="'+value+'"'));});
test('standalone demo article sort uses locale-aware accent-insensitive title comparison',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/localeCompare\(normalizeSearch\(b\.textContent\),'pt-BR'\)/);});
test('standalone demo article sort retains original order as an explicit option',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/originalOrder\.get\(a\)-originalOrder\.get\(b\)/);});
test('standalone demo article sort announces the selected order in its live status',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/sort\.addEventListener\('change',\(\)=>apply\(\)\)/);assert.match(demo,/Ordem alfabética crescente/);});
test('standalone demo page list exposes a labelled sort selector',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="pageSort">/);assert.match(demo,/id="pageSort" aria-controls="pageList"/);});
test('standalone demo page sort provides original, ascending and descending choices',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');const select=demo.match(/<select id="pageSort"[\s\S]*?<\/select>/)?.[0]||'';for(const value of ['original','asc','desc'])assert.match(select,new RegExp('value="'+value+'"'));});
test('standalone demo page sort updates its own list without mixing article items',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/setupFilter\('pageSearch','pageList','pageSearchStatus','pageNoResults','clearPageSearch','pageSort'/);});
test('standalone demo sorting preserves the current filtered result set while reordering',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/const query=normalizeSearch\(input\.value\),mode=sort\.value/);assert.match(demo,/let matches=items\.filter\(item=>normalizeSearch\(item\.textContent\)\.includes\(query\)/);assert.match(demo,/ordered\.forEach\(\(item,index\)=>\{list\.append\(item\);item\.hidden=index<start\|\|index>=end\}/);});
test('standalone demo sorting remains independent for article and page controls',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/setupFilter\('articleSearch','articleList','articleSearchStatus','articleNoResults','clearArticleSearch','articleSort'/);assert.match(demo,/setupFilter\('pageSearch','pageList','pageSearchStatus','pageNoResults','clearPageSearch','pageSort'/);});

test('standalone demo dashboard identifies its sample blog and marks it fictional',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<h2>Blog selecionado<\/h2>[\s\S]*?State Side Money[\s\S]*?Blog fictício/);});
test('standalone demo dashboard provides a shortcut to the article section',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<a class="btn alt quick-link" href="#artigos">Abrir artigos<\/a>/);});
test('standalone demo dashboard provides a shortcut to the pages section',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<a class="btn alt quick-link" href="#paginas">Abrir páginas<\/a>/);});
test('standalone demo dashboard provides a shortcut to settings',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<a class="btn alt quick-link" href="#configuracoes">Configurações<\/a>/);});
test('standalone demo quick navigation links have a visible keyboard focus treatment',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\.quick-link:focus-visible\{outline:3px solid/);});
test('standalone demo recent activity uses a semantic list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<h2>Atividade recente<\/h2><ul class="activity">[\s\S]*?<\/ul>/);});
test('standalone demo recent activity marks its example date with a machine-readable time',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<time datetime="2026-12-04">04\/12\/2026<\/time>/);});
test('standalone demo article results expose a named semantic list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<div id="articleList" role="list" aria-label="Artigos de exemplo">/);assert.match(demo,/id="articleList"[\s\S]*?role="listitem"/);});
test('standalone demo page results expose a named semantic list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<div id="pageList" role="list" aria-label="Páginas de exemplo">/);assert.match(demo,/id="pageList"[\s\S]*?role="listitem"/);});
test('standalone demo empty search states announce when no results match',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/id="articleNoResults" class="muted" role="status" aria-live="polite" aria-atomic="true" hidden/);assert.match(demo,/id="pageNoResults" class="muted" role="status" aria-live="polite" aria-atomic="true" hidden/);});

test('demo backup panel labels its disabled state clearly',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<h2>Backup e recuperação<\/h2><span class="pill warn">Operações desativadas<\/span>/);});
test('demo backup explains that it creates no real files or restores',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/Nenhum arquivo é criado, enviado ou restaurado nesta prévia/);});
test('demo backup identifies articles pages and settings as its illustrative scope',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/Artigos, páginas e configurações/);});
test('demo backup workflow presents four ordered safety steps',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<ol class="backup-steps" aria-label="Etapas previstas para backup e recuperação">[\s\S]*?Criar cópia[\s\S]*?Validar arquivo[\s\S]*?Revisar recuperação[\s\S]*?Aprovar operação[\s\S]*?<\/ol>/);});
test('demo backup create control is disabled and explains why',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<button class="btn alt" type="button" disabled aria-describedby="backup-disabled-note">Criar backup<\/button>/);});
test('demo backup validation control is disabled',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<button class="btn alt" type="button" disabled aria-describedby="backup-disabled-note">Validar arquivo<\/button>/);});
test('demo recovery preview control is disabled',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<button class="btn alt" type="button" disabled aria-describedby="backup-disabled-note">Pré-visualizar recuperação<\/button>/);});
test('demo backup disabled explanation is programmatically associated with controls',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<p id="backup-disabled-note" class="note" role="note">/);assert.equal((demo.match(/aria-describedby="backup-disabled-note"/g)||[]).length,3);});
test('demo recovery rules require validation and review before approval',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<ul class="backup-rules">[\s\S]*?Validar o backup[\s\S]*?Revisar a prévia[\s\S]*?aprovação explícita/);});
test('demo backup safety copy states that backup does not publish content',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/backup não publica conteúdo/);});

test('demo SEO panel labels its diagnostic as illustrative',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<h2>Diagnóstico ilustrativo<\/h2><span class="pill warn">2 alertas simulados<\/span>/);});
test('demo SEO panel explicitly says its sample is not a real blog analysis',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/Não é uma análise real do seu blog/);});
test('demo SEO overlap shows two separately identified sample articles',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<span class="seo-label">Artigo A · exemplo<\/span>[\s\S]*?Como organizar um orçamento mensal[\s\S]*?<span class="seo-label">Artigo B · exemplo<\/span>[\s\S]*?Guia de planejamento financeiro/);});
test('demo SEO article cards explain the distinct editorial focus of article A',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/planejamento mensal e controle de despesas/);});
test('demo SEO article cards explain the distinct editorial focus of article B',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/metas financeiras e planejamento de longo prazo/);});
test('demo SEO diagnosis identifies a possible shared search term',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/Termo próximo:<\/strong> planejamento financeiro/);});
test('demo SEO diagnosis explains the possible search-intent overlap',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/podem disputar uma intenção de busca semelhante/);});
test('demo SEO diagnosis recommends differentiating monthly budget from long-term goals',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/separar orçamento mensal de metas financeiras de longo prazo/);});
test('demo SEO correction workflow includes backup and human approval',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<ol class="seo-checks">[\s\S]*?Fazer backup e solicitar aprovação antes de aplicar/);});
test('demo SEO panel warns that all recommendations are fictional and no article is changed',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/Nenhum título, descrição ou artigo é alterado nesta demonstração[\s\S]*?são fictícias e exigem revisão humana/);});

test('demo article category filter is labelled and controls the article list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="articleCategory">/);assert.match(demo,/id="articleCategory" aria-controls="articleList"/);});
test('demo article examples declare distinct budget planning and saving categories',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');for(const category of ['budget','planning','saving'])assert.match(demo,new RegExp('data-category="'+category+'"'));});
test('demo page type filter is labelled and controls the page list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="pageCategory">/);assert.match(demo,/id="pageCategory" aria-controls="pageList"/);});
test('demo page examples declare institutional contact and legal types',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');for(const category of ['about','contact','legal'])assert.match(demo,new RegExp('data-category="'+category+'"'));});
test('demo search category and status filters are combined with AND semantics',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/items\.filter\(item=>normalizeSearch\(item\.textContent\)\.includes\(query\)&&\(selectedCategory==='all'\|\|item\.dataset\.category===selectedCategory\)&&\(selectedStatus==='all'\|\|item\.dataset\.status===selectedStatus\)\)/);});
test('demo category changes refresh the corresponding visible results',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/category\.addEventListener\('change',\(\)=>apply\(\)\)/);});
test('demo result status reports filtered counts without changing the sample inventory',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/ordered\.length\+' de '\+items\.length\+' '\+label\+' encontrados\./);assert.match(demo,/const filtered=Boolean\(query\)\|\|selectedCategory!=='all'\|\|selectedStatus!=='all'/);});
test('demo empty state responds to combined search category and status filters',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/empty\.hidden=ordered\.length!==0/);});
test('demo clear controls reset both search text and selected category',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/input\.value='';category\.value='all';statusFilter\.value='all';apply\(\);input\.focus\(\)/);});
test('demo Escape key resets active search and category filters',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/event\.key==='Escape'&&\(input\.value\|\|category\.value!=='all'\|\|statusFilter\.value!=='all'\)/);});

test('demo article status filter is labelled and controls the article list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="articleStatus">/);assert.match(demo,/id="articleStatus" aria-controls="articleList"/);});
test('demo article samples cover published draft and scheduled states',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');for(const state of ['published','draft','scheduled'])assert.match(demo,new RegExp('data-status="'+state+'"'));});
test('demo page status filter is labelled and controls the page list',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/<label for="pageStatus">/);assert.match(demo,/id="pageStatus" aria-controls="pageList"/);});
test('demo page samples declare published and draft states',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');for(const state of ['published','draft'])assert.match(demo,new RegExp('data-status="'+state+'"'));});
test('demo status filtering participates in the combined AND predicate',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/\(selectedStatus==='all'\|\|item\.dataset\.status===selectedStatus\)/);assert.match(demo,/\(selectedCategory==='all'\|\|item\.dataset\.category===selectedCategory\)/);});
test('demo status filter changes immediately update matching results',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/statusFilter\.addEventListener\('change',\(\)=>apply\(\)\)/);});
test('demo result counts include active status filtering',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/selectedStatus!=='all'/);assert.match(demo,/ordered\.length\+' de '\+items\.length\+' '\+label\+' encontrados\./);});
test('demo empty states account for status-filtered results',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/empty\.hidden=ordered\.length!==0/);});
test('demo clear buttons reset category and status filters together',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/input\.value='';category\.value='all';statusFilter\.value='all';apply\(\);input\.focus\(\)/);});
test('demo Escape key clears text category and status filters',()=>{const demo=readFileSync(new URL('../public/demo.html',import.meta.url),'utf8');assert.match(demo,/event\.key==='Escape'&&\(input\.value\|\|category\.value!=='all'\|\|statusFilter\.value!=='all'\)/);});

test('selecting a blog synchronizes its current Blogger articles before analyzing the local catalog', () => {
  const start = html.indexOf('async function loadSelectedBlogData(force)');
  const end = html.indexOf('\n  function openProblem', start);
  const selectedLoader = html.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const sync = selectedLoader.indexOf("'/blogs/'+encodeURIComponent(id)+'/sync'");
  const analyze = selectedLoader.indexOf("'/blogs/'+encodeURIComponent(id)+'/analyze'");
  assert.ok(sync >= 0, 'Selected blog must be synchronized before analysis.');
  assert.ok(analyze > sync, 'Analysis must run only after synchronization succeeds.');
  assert.ok(selectedLoader.includes('if(!isCurrent())return;'));
});

test('refresh button reloads the selected blog from Blogger and refreshes its analysis', () => {
  const handler = html.slice(html.indexOf("$('refresh').onclick="), html.indexOf("$('scan').onclick=scanAll"));
  assert.ok(handler.includes('await loadBlogs();'));
  assert.ok(handler.includes('await loadSelectedBlogData(true);'));
  assert.ok(handler.includes('await loadStatus();'));
  assert.ok(handler.includes("status('Blog atualizado e análise concluída."));
});
test('scan success count is incremented only after sync, profile, analysis, and feed all succeed', () => {
  const start = html.indexOf('async function scanAll()');
  const end = html.indexOf('\n  async function init()', start);
  const scan = html.slice(start, end);
  const increment = scan.indexOf('succeeded++;');
  const sync = scan.indexOf("'/blogs/'+encodeURIComponent(id)+'/sync'");
  const profile = scan.indexOf("'/blogs/'+encodeURIComponent(id)+'/overview'");
  const analyze = scan.indexOf("'/blogs/'+encodeURIComponent(id)+'/analyze'");
  const feed = scan.indexOf("'/blogs/'+encodeURIComponent(id)+'/share-feed'");
  assert.ok(increment > feed && sync < profile && profile < analyze && analyze < feed);
});
