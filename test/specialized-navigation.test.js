import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('main navigation separates editorial, technical, and correction workflows', async () => {
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  for (const label of ['Inteligência Editorial', 'Inteligência Técnica', 'Central de Correções']) {
    assert.ok(shell.includes("label:'" + label + "'"), 'missing navigation group: ' + label);
  }
  assert.ok(shell.includes('/articles.html#auditTitle'));
  assert.ok(shell.includes('/pages.html#auditTitle'));
  assert.ok(shell.includes('/analysis.html#feedMonitorCard'));
  assert.ok(shell.includes('/theme.html#themeAudit'));
  assert.ok(shell.includes('/theme.html#html-root'));
  assert.ok(shell.includes('/blogger-settings.html'));
  assert.ok(shell.includes('/proposals.html'));
});

test('specialized navigation targets existing tablet-friendly sections', async () => {
  const read = async path => readFile(new URL('../public/' + path, import.meta.url), 'utf8');
  const [theme, settings, analysis, performance, indexing] = await Promise.all([
    read('theme.html'), read('blogger-settings.html'), read('analysis.html'),
    read('performance.html'), read('indexing.html')
  ]);
  for (const [source, id] of [
    [theme, 'themeAudit'], [theme, 'html-root'],
    [analysis, 'feedMonitorCard'], [performance, 'mobileRun'],
    [performance, 'desktopRun'], [indexing, 'inspectButton'],
    [indexing, 'sitemapButton'], [indexing, 'adsenseMonitoringToggle'],
    [indexing, 'adsenseSafeModeToggle']
  ]) assert.ok(source.includes('id="' + id + '"'), 'missing navigation target: ' + id);
  assert.ok(settings.includes('Definições do Blogger'));
});
