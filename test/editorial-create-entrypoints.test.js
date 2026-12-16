import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const articles = readFileSync(new URL('../public/articles.html', import.meta.url), 'utf8');
const pages = readFileSync(new URL('../public/pages.html', import.meta.url), 'utf8');
const create = readFileSync(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');

test('floating create action exists only on the article and page catalogs with the matching content type', () => {
  assert.match(articles, /class="catalog-create-fab"[^>]+href="\/editorial-create\.html\?type=article"/);
  assert.match(articles, /aria-label="Criar novo artigo"/);
  assert.match(pages, /class="catalog-create-fab"[^>]+href="\/editorial-create\.html\?type=page"/);
  assert.match(pages, /aria-label="Criar nova página"/);
  assert.doesNotMatch(shell, /catalog-create-fab/);
});

test('editorial creation preserves the requested article or page type from the entry point', () => {
  assert.match(create, /id="contentType"/);
  const script = readFileSync(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /get\('type'\)/);
  assert.match(script, /requestedCreateType/);
  assert.match(script, /contentType.*value.*requestedCreateType/s);
});

test('MCP instructions explain Free-plan and Android limitations and preserve a manual ChatGPT route', () => {
  assert.match(create, /Business e Enterprise\/Edu/);
  assert.match(create, /plano Free/);
  assert.match(create, /aplicativo Android/);
  assert.match(create, /fluxo manual e o prompt para ChatGPT/);
  assert.match(create, /id="chatgptPrompt"/);
});
