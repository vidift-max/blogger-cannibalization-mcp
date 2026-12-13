import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('server exposes separate article/page audit modes and keeps both scoped to active tenant blog',async()=>{
 const routes=await read('../src/routes.js');
 const start=routes.indexOf("router.post('/audit/on-page'");
 const end=routes.indexOf("router.post('/pages/:pageId/labels'",start);
 const block=routes.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.match(block,/contentType=String\(req\.body\?\.contentType\|\|'both'\)/);
 assert.match(block,/\['article','page','both'\]/);
 assert.match(block,/analyzeOnPageSeo\(articles\.rows/);
 assert.match(block,/analyzePageEditorialQuality\(pages\.rows/);
 assert.match(block,/editorial_selected_blogs/);
 assert.match(block,/user_id=\$2/);
 assert.match(block,/deterministic_professional_audit_v2/);
});

test('article and page catalog buttons request their own audit type',async()=>{
 const script=await read('../public/catalog.js');
 assert.match(script,/contentType:type==='pages'\?'page':'article'/);
 assert.match(script,/contentType='\+\(type==='pages'\?'page':'article'\)/);
 assert.match(script,/Examinando as páginas estáticas conforme sua função/);
 assert.match(script,/Examinando os artigos/);
});

test('professional audit report loads and returns to the matching content catalog',async()=>{
 const html=await read('../public/professional-audit.html');
 const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(m=>m[1]);
 assert.ok(scripts.length);
 for(const script of scripts)assert.doesNotThrow(()=>new vm.Script(script));
 assert.match(html,/contentType=params\.get\('contentType'\)/);
 assert.match(html,/contentType==='page'\?'\/pages\.html':'\/articles\.html'/);
 assert.match(html,/&contentType='/);
});

test('page analyzer never applies article-only internal-link and blog-post conventions',async()=>{
 const module=await read('../src/page-editorial-audit.js');
 assert.match(module,/roleFor\(page\)/);
 assert.match(module,/privacy_page_depth_review/);
 assert.match(module,/contact_method_missing/);
 assert.match(module,/faq_question_structure/);
 assert.doesNotMatch(module,/no_internal_links/);
});
