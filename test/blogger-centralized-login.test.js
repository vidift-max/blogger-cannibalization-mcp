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


test('Blogger sign-in flow detects the first return to the app tab exactly once', async () => {
  const shell = await read('../public/blogger-shell.js');
  assert.ok(shell.includes('let bloggerLoginPendingReturn=false'));
  assert.ok(shell.includes('let bloggerLoginReturnHandled=false'));
  assert.ok(shell.includes("document.addEventListener('visibilitychange'"));
  assert.ok(shell.includes("window.addEventListener('focus',detectBloggerReturn)"));
  assert.ok(shell.includes('if(!bloggerLoginPendingReturn || bloggerLoginReturnHandled || document.visibilityState===\'hidden\') return'));
  assert.ok(shell.includes("sidebar.dataset.bcBloggerLoginReturned='true'"));
  assert.ok(shell.includes('Você voltou à plataforma.'));
  assert.ok(shell.includes('Ao voltar para esta aba, ela reconhecerá seu retorno uma vez'));
  assert.ok(shell.includes('Browsers do not expose Blogger\'s cross-origin sign-in state'));
});
test('login window is closed when the user returns to the app tab', async () => {
  const shell = await read('../public/blogger-shell.js');
  assert.ok(shell.includes('let bloggerLoginWindow=null'));
  assert.ok(shell.includes('if(bloggerLoginWindow && !bloggerLoginWindow.closed) bloggerLoginWindow.close()'));
  assert.ok(shell.includes('bloggerLoginWindow=opened'));
  assert.ok(shell.includes('A janela de login foi fechada quando o navegador permitiu'));
  assert.ok(shell.includes('Google sign-in state itself is cross-origin'));
});
