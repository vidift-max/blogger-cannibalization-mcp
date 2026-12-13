import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('advanced editorial and technical tools remain reachable beneath the compact primary menu', async () => {
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  for (const label of ['Visão geral','Artigos','Páginas','Central Editorial','Tema','Configurações']) {
    assert.ok(shell.includes("label:'" + label + "'"), 'missing primary navigation item: ' + label);
  }
  for (const path of [
    '/articles.html#auditTitle','/pages.html#auditTitle','/analysis.html#feedMonitorCard',
    '/theme.html#themeAudit','/theme.html#html-root','/domain-guide.html',
    '/blogger-settings.html','/proposals.html','/performance.html','/indexing.html'
  ]) assert.ok(shell.includes(path), 'missing specialized destination: ' + path);
  for (const label of ['Criação com Claude','Biblioteca de arquiteturas','Histórico de rascunhos','Central de Correções']) {
    assert.ok(shell.includes(label), 'missing Central Editorial destination: ' + label);
  }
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
