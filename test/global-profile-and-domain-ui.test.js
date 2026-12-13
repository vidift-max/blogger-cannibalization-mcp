import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('global profile screen exposes scan, evidence, and user confirmation controls',async()=>{
 const [html,js,shell]=await Promise.all([read('../public/blog-profile.html'),read('../public/blog-profile.js'),read('../public/blogger-shell.js')]);
 for(const id of ['scan','language','niche','audience','purpose','save','evidence'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/profile\/scan/);
 assert.match(js,/method:'PUT'/);
 assert.match(js,/selectedBlogId/);
 assert.match(js,/credentials:'same-origin'/);
 assert.ok(shell.includes('/blog-profile.html'));
 assert.ok(shell.includes('Perfil global do blog'));
});

test('profile preparation is non-blocking and syncs only the persisted active Blogger',async()=>{
 const shell=await read('../public/blogger-shell.js');
 assert.match(shell,/profileRequest\('\/api\/blogs\/'.*'\/profile'\)/);
 assert.match(shell,/profileRequest\('\/api\/blogs\/'.*'\/sync'/);
 assert.match(shell,/profile\/scan/);
 assert.match(shell,/data\.selectedBlogId/);
});

test('domain assistant explains custom DNS safely without fabricating Blogger CNAME values',async()=>{
 const [html,js]=await Promise.all([read('../public/domain-guide.html'),read('../public/domain-guide.js')]);
 for(const phrase of ['Domínio personalizado','CNAMEs específicos','registros A','HTTPS','Não apague registros de e-mail'])assert.ok(html.includes(phrase));
 assert.match(js,/\.test\(domain\)/);
 assert.match(js,/Nenhum registro foi alterado/);
 const scripts=[...html.matchAll(/<script src="\/domain-guide\.js"/g)];
 assert.ok(scripts.length===1);
 assert.doesNotThrow(()=>new vm.Script(js));
});

test('correction UI distinguishes proposal preparation from explicit Blogger write authorization',async()=>{
 const html=await read('../public/professional-audit.html');
 assert.match(html,/Preparar correção automática segura/);
 assert.match(html,/Autorizo gravar esta proposta no Blogger original após 5 minutos/);
 assert.match(html,/backup, verificará se o original não mudou e relerá o documento depois de salvar/);
 assert.match(html,/correctionLevel/);
 assert.match(html,/Geral/);
 assert.match(html,/Normal/);
 assert.match(html,/Profissional/);
 assert.match(html,/Extremamente profissional/);
 assert.match(html,/JSON\.stringify\(report\.profileContext/);
});
