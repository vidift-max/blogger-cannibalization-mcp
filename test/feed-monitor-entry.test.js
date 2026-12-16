import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('feed monitor is shown at the platform entry point', () => {
  assert.match(html, /id="feedMonitorCard"[^>]*hidden/);
  assert.match(html, /id="feedMonitorEnabled"[^>]*type="checkbox"[^>]*checked[^>]*disabled/);
  assert.match(html, /id="feedMonitorStatus"/);
});

test('loading the selected blog automatically checks and enables feed monitoring', () => {
  assert.match(html, /await initializeFeedMonitor\(data\.selectedBlogId, selectedBlog\)/);
  assert.match(html, /api\('\/blogs\/'\+encodeURIComponent\(blogId\)\+'\/feed-monitor'/);
  assert.match(html, /body:JSON\.stringify\(\{enabled:true\}\)/);
  assert.match(html, /checkbox\.checked=result\.enabled===true/);
});

test('feed monitor reports recognized article and page counts and never claims success on error', () => {
  assert.match(html, /counts\.articles\+' artigos e '\+counts\.pages\+' páginas reconhecidos/);
  assert.match(html, /Não foi possível confirmar a ativação do feed/);
  assert.match(html, /checkbox\.checked=false/);
});


test('feed monitor discloses that checks use the Blogger API catalog and not the public Atom or RSS URL', () => {
  assert.match(html, /catálogo atualizado pela sincronização com a API do Blogger/);
  assert.match(html, /não consulta diretamente o endereço público Atom\/RSS/);
  assert.match(html, /conferência depende da sincronização do catálogo/);
});
