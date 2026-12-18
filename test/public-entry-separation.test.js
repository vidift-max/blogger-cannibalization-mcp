import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const entry = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../public/app.html', import.meta.url), 'utf8');

test('public entry contains only the Google sign-in surface, not dashboard content', () => {
  assert.match(entry, /Entrar com Google/);
  assert.match(entry, /href="\/api\/auth\/google"/);
  assert.match(entry, /fetch\('\/api\/me'/);
  assert.match(entry, /location\.replace\('\/app\.html'\)/);
  for (const internalLabel of [
    'Auditoria profissional',
    'Examinar e corrigir canibalização',
    'Seus blogs',
    'Visão geral',
    'Central Editorial',
    'Configurações originais do Blogger'
  ]) {
    assert.equal(entry.includes(internalLabel), false, `public entry must not expose ${internalLabel}`);
  }
});

test('authenticated dashboard remains in its separate protected HTML file', () => {
  assert.match(dashboard, /id="app"/);
  assert.match(dashboard, /Auditoria profissional/);
  assert.match(dashboard, /Examinar e corrigir canibalização/);
  assert.match(dashboard, /\/blogger-shell\.js/);
});
