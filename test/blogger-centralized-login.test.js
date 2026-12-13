import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('original Blogger panel has one explicit login entry and keeps the app tab available', async () => {
  const shell = await read('../public/blogger-shell.js');
  const css = await read('../public/blogger-shell.css');
  assert.ok(shell.includes('data-bc-blogger-login'));
  assert.ok(shell.includes('Entrar no Blogger'));
  assert.ok(shell.includes("window.open('https://www.blogger.com/','bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"));
  assert.ok(shell.includes('bloggerLoginStatus'));
  assert.ok(shell.includes('A plataforma permanece aberta'));
  assert.ok(shell.includes('Permita pop-ups'));
  assert.match(css, /\.bc-blogger-login-button/);
  assert.match(css, /\.bc-blogger-login-help/);
});

test('all native Blogger menu links reuse the same named browsing context', async () => {
  const shell = await read('../public/blogger-shell.js');
  assert.ok(shell.includes("window.open(link.href,'bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"));
  assert.ok(shell.includes('data-bc-original-link'));
  assert.ok(shell.includes('data-bc-active-blog'));
});
