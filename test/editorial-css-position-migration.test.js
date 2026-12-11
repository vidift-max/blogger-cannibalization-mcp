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

test('the optional per-draft CSS is not part of the Claude prompt payload', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /customCss: \$\('customCss'\)\.value/);
  assert.match(script, /customCssPosition: \$\('customCssPosition'\)\.value/);
  assert.doesNotMatch(script.slice(script.indexOf('function buildClaudePrompt'), script.indexOf('function buildClaudePrompt') + 12000), /customCssPosition/);
});
