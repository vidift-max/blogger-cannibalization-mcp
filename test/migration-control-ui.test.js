import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('integrated workspace keeps database maintenance out of the user-facing dashboard', () => {
  assert.doesNotMatch(html, /id="apply-migration"/);
  assert.doesNotMatch(html, /id="migration-status"/);
  assert.doesNotMatch(html, /\/internal\/migrations\/apply/);
});

test('integrated workspace scans every connected blog and shows a central alert summary', () => {
  assert.match(html, /\/blogs\/sync-all/);
  assert.match(html, /analysesByBlog/);
  assert.match(html, /for\(var i=0;i<blogs\.length;i\+\+\)/);
  assert.match(html, /renderGlobalSummary/);
  assert.match(html, /\/share-feed/);
});

test('integrated workspace uses contextual floating details instead of report downloads', () => {
  assert.match(html, /modalBackdrop/);
  assert.match(html, /open-problem/);
  assert.doesNotMatch(html, /window\.location\.href='\/analysis\.html'/);
});

test('workspace reads real Blogger profile metadata and labels unavailable areas honestly', () => {
  assert.match(html, /\/overview/);
  assert.match(html, /blogProfile/);
  assert.match(html, /Idioma \/ país/);
  assert.match(html, /Tema e esquema/);
  assert.match(html, /verificação manual necessária/);
});

test('inline workspace JavaScript parses before deployment', () => {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start, 'inline application script exists');
  const source = html.slice(start + '<script>'.length, end);
  assert.doesNotThrow(() => new Script(source));
});
