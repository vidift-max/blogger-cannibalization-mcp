import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('corrections center links article and page findings to their real correction workflows', async () => {
  const [script, page] = await Promise.all([
    readFile(new URL('../public/corrections-center.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/corrections-center.html', import.meta.url), 'utf8')
  ]);
  assert.match(script,/item\.contentType==='article'/);
  assert.match(script,/new URL\('\/professional-audit\.html'/);
  assert.match(script,/searchParams\.set\('contentType','article'\)/);
  assert.match(script,/Abrir auditoria profissional e opções de correção deste artigo/);
  assert.match(script,/new URL\('\/page-corrections\.html'/);
  assert.match(script,/Abrir correção individual desta página/);
  assert.match(page,/Preparar checklist selecionado/);
  assert.match(page,/auditoria individual/);
});
