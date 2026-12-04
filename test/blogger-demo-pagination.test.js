import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/demo.html', import.meta.url), 'utf8');

test('demo inventory generates the remaining 51 article examples for a total of 54', () => {
  assert.match(html, /for\(let i=0;i<51;i\+\+\)/);
  assert.match(html, /id="articleList"/);
  assert.match(html, /Artigos de exemplo/);
});

test('demo inventory generates seven additional pages for a total of ten', () => {
  assert.match(html, /for\(let i=0;i<7;i\+\+\)/);
  assert.match(html, /id="pageList"/);
});

test('generated article examples use the supported category values', () => {
  assert.match(html, /categories=\['budget','planning','saving'\]/);
  assert.match(html, /item\.dataset\.category=categories\[i%categories\.length\]/);
});

test('generated article examples use published draft and scheduled states', () => {
  assert.match(html, /statuses=\['published','draft','scheduled'\]/);
  assert.match(html, /item\.dataset\.status=statuses\[i%statuses\.length\]/);
});

test('generated page examples use institutional contact and legal types', () => {
  assert.match(html, /types=\['about','contact','legal'\]/);
  assert.match(html, /item\.dataset\.category=types\[i%types\.length\]/);
});

test('article and page lists paginate in groups of ten', () => {
  assert.equal((html.match(/pageSize=10/g) || []).length, 1);
  assert.equal((html.match(/setupFilter\('/g) || []).length, 2);
});

test('pagination controls have explicit previous and next labels', () => {
  assert.match(html, /previous\.textContent='Anterior'/);
  assert.match(html, /next\.textContent='Próxima'/);
});

test('pagination announces the current page and result count accessibly', () => {
  assert.match(html, /pageInfo\.setAttribute\('role','status'\)/);
  assert.match(html, /pageInfo\.setAttribute\('aria-live','polite'\)/);
  assert.match(html, /Página '\+page\+' de '\+pages/);
});

test('pagination disables previous and next at their respective boundaries', () => {
  assert.match(html, /previous\.disabled=page===1/);
  assert.match(html, /next\.disabled=page===pages/);
});

test('changing search and filters resets pagination to the first page', () => {
  assert.match(html, /function apply\(resetPage=true\)\{if\(resetPage\)page=1/);
  assert.match(html, /input\.addEventListener\('input',\(\)=>apply\(\)\)/);
  assert.match(html, /category\.addEventListener\('change',\(\)=>apply\(\)\)/);
  assert.match(html, /statusFilter\.addEventListener\('change',\(\)=>apply\(\)\)/);
});
