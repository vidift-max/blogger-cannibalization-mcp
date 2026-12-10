import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/migration-control.js', import.meta.url), 'utf8');

test('migration readiness requires active Blogger selection migration 025', () => {
  assert.match(source, /active_blogger_selection_ready: false/);
  assert.match(source, /const activeBloggerSelectionReady = migration\.rows\[0\]\?\.active_blogger_selection_ready === true/);
  assert.match(source, /activeBloggerSelectionReady,[\s\S]*?requiresAction:[\s\S]*?!activeBloggerSelectionReady/);
});
