import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Blogger-native menus are internal workspace links, not external dashboard shortcuts', async () => {
  const shell = await read('../public/blogger-shell.js');
  const workspace = await read('../public/blogger-workspace.js');
  assert.ok(shell.includes('Painel Blogger original'));
  assert.ok(shell.includes('data-bc-internal-link'));
  assert.ok(shell.includes("workspaceScript.src='/blogger-workspace.js'"));
  assert.ok(shell.includes('sidebar.querySelectorAll(\'.bc-nav a:not([data-bc-internal-link])\')'));
  assert.ok(!shell.includes('window.open(\'https://www.blogger.com/'));
  assert.ok(!shell.includes('bloggerLoginWindow.location.href'));
  assert.ok(!shell.includes('https://www.blogger.com/blog/'));
  assert.ok(workspace.includes("sidebar.addEventListener('click'"));
  assert.ok(workspace.includes('event.preventDefault()'));
  assert.ok(workspace.includes("posts: { title: 'Artigos'"));
  assert.ok(workspace.includes("pages: { title: 'Páginas'"));
  assert.ok(workspace.includes("comments: { title: 'Comentários'"));
});

test('Google authorization uses the platform session while the third native action opens Blogger directly', async () => {
  const shell = await read('../public/blogger-shell.js');
  assert.ok(shell.includes('Conecte sua conta Google à plataforma uma única vez'));
  assert.ok(shell.includes("href:'https://www.blogger.com/',label:'Entrar no Blogger'"));
  assert.ok(shell.includes('target=\"_blank\" rel=\"noopener noreferrer\"'));
  assert.ok(!shell.includes('bloggerLoginWindow'));
  assert.ok(!shell.includes('bloggerLoginPendingReturn'));
});

test('unsupported Blogger-native areas remain inside the workspace and explain API limits', async () => {
  const workspace = await read('../public/blogger-workspace.js');
  for (const key of ['earnings','layout','theme','theme-html']) {
    assert.ok(workspace.includes(key), 'missing internal fallback for ' + key);
  }
  assert.ok(workspace.includes('A API oficial do Blogger não disponibiliza'));
  assert.ok(workspace.includes('A API oficial do Blogger não oferece'));
  assert.ok(workspace.includes('Nenhuma alteração foi feita'));
  assert.ok(workspace.includes("frame.setAttribute('sandbox', '')"));
  assert.ok(!workspace.includes("frame.setAttribute('allow'"));
});
