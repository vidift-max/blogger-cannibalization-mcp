import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('migration persists a constrained CSS placement with final as backward-compatible default', async () => {
  const sql = await readFile(new URL('../db/migrations/028_editorial_draft_css_position.sql', import.meta.url), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS custom_css_position TEXT NOT NULL DEFAULT 'final'/);
  assert.match(sql, /CHECK \(custom_css_position IN \('start', 'below_hero', 'final'\)\)/);
});

test('draft routes validate, persist, snapshot and export the CSS placement', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(routes, /customCssPosition = req\.body\?\.customCssPosition \?\? 'final'/);
  assert.match(routes, /invalid_editorial_css_position/);
  assert.match(routes, /custom_css_position=\$13/);
  assert.match(routes, /custom_css_position:customCssPosition/);
  assert.match(routes, /d\.custom_css_position/);
  assert.match(routes, /css_position_ready/);
});

test('CSS placement is optional and explicitly kept out of the Claude workflow', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  assert.match(html, /Este CSS adicional não é enviado ao Claude/);
  assert.match(html, /CSS global compartilhado continua separado/);
});
