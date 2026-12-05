import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');

test('primary navigation follows the Blogger workspace order', () => {
  const labels = ['Visão geral','Postagens','Estatísticas','Comentários','Ganhos','Páginas','Layout','Tema','Configurações','Lista de leitura','Ver blog'];
  let cursor = -1;
  for (const label of labels) {
    const next = shell.indexOf(`label:'${label}'`);
    assert.ok(next > cursor, `Expected ${label} after the preceding Blogger section`);
    cursor = next;
  }
});

test('new post is a highlighted primary action rather than a settings submenu', () => {
  assert.match(shell, /label:'Nova postagem'.*group:'action'/);
  assert.match(shell, /https:\/\/www\.blogger\.com\/blog\/posts\//);
  assert.match(css, /\.bc-nav a\.bc-nav-primary/);
});

test('layout and theme are distinct navigation destinations', () => {
  assert.match(shell, /label:'Layout'.*id:'layout'/);
  assert.match(shell, /label:'Tema'.*id:'tema'/);
  assert.match(shell, /panel\.id=id/);
  assert.match(shell, /panelDescriptions/);
});

test('unsupported Blogger sections explain their real integration limits instead of fabricating data', () => {
  for (const id of ['estatisticas','comentarios','ganhos','layout','tema','lista-leitura']) {
    assert.ok(shell.includes(id==='lista-leitura' ? "'lista-leitura':" : id+':'), `Missing destination ${id}`);
  }
  assert.match(shell, /Nenhum número será inventado/);
  assert.match(shell, /não estão conectadas nesta aplicação/);
  assert.match(shell, /não estão disponíveis nesta conexão/);
  assert.match(shell, /não está integrada ao catálogo desta aplicação/);
});

test('view blog resolves the selected blog public URL from the synchronized blog list', () => {
  assert.match(shell, /link\.dataset\.section==='view-blog'/);
  assert.match(shell, /document\.getElementById\('blogSelect'\)/);
  assert.match(shell, /document\.querySelectorAll\('\.choose-blog'\)/);
  assert.match(shell, /new URL\(url\)/);
  assert.match(shell, /parsed\.protocol==='http:'\|\|parsed\.protocol==='https:'/);
});

test('new post opens the selected blog dashboard without pretending the app has a native editor', () => {
  assert.match(shell, /link\.dataset\.section==='new-post'/);
  assert.match(shell, /https:\/\/www\.blogger\.com\/blog\/posts\//);
  assert.match(shell, /Selecione um blog antes de abrir o painel para criar uma postagem/);
});

test('settings-only tools remain grouped below the main Blogger navigation', () => {
  assert.match(shell, /group:'settings'/);
  assert.match(shell, /Ferramentas adicionais/);
  assert.match(shell, /items\.filter\(item=>item\.group==='settings'\)/);
});

test('the shell exposes one primary navigation surface and retains tablet-friendly touch targets', () => {
  assert.match(css, /\.bc-content \.bi-tabs\{display:none!important\}/);
  assert.match(css, /\.bc-nav a\.bc-nav-primary/);
  assert.match(css, /\.bc-nav a\{min-height:44px\}/);
});

test('dynamically created Blogger destinations are semantic panels and do not claim live API access', () => {
  assert.match(shell, /panel\.setAttribute\('role','tabpanel'\)/);
  assert.match(shell, /panel\.tabIndex=-1/);
  assert.match(shell, /panel\.hidden=true/);
  assert.match(shell, /Disponibilidade: não integrada nesta versão/);
});

test('legacy settings destinations still mark Settings as the active parent', () => {
  assert.match(shell, /if\(active\.group==='settings'\)/);
  assert.match(shell, /settingsLink\.setAttribute\('aria-current','location'\)/);
});
