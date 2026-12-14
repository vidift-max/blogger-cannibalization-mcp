import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('advanced editorial and technical tools remain reachable beneath the compact primary menu', async () => {
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  for (const label of ['Visão geral','Artigos','Páginas','Central Editorial','Arquitetura e Gadgets','Configurações do Blogger','Configurações da plataforma']) {
    assert.ok(shell.includes("label:'" + label + "'"), 'missing primary navigation item: ' + label);
  }
  for (const path of [
    '/articles.html#auditTitle','/pages.html#auditTitle','/analysis.html#feedMonitorCard',
    '/theme.html','/theme.html#layout','/blogger-settings.html',
    '/domain-guide.html','/proposals.html','/performance.html','/indexing.html'
  ]) assert.ok(shell.includes(path), 'missing specialized destination: ' + path);
  for (const label of ['Criação com Claude','Biblioteca de arquiteturas','Histórico de rascunhos','Visão geral da Central Editorial']) {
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
    [theme, 'xml-required'], [theme, 'themeXmlFile'], [theme, 'layout'],
    [theme, 'themeArchitectureInventory'], [analysis, 'feedMonitorCard'],
    [performance, 'mobileRun'], [performance, 'desktopRun'],
    [indexing, 'inspectButton'], [indexing, 'sitemapButton'],
    [indexing, 'adsenseMonitoringToggle'], [indexing, 'adsenseSafeModeToggle']
  ]) assert.ok(source.includes('id="' + id + '"'), 'missing navigation target: ' + id);
  assert.ok(settings.includes('Configurações do Blogger'));
  assert.ok(settings.includes('Guia especial: comprar e conectar um domínio próprio'));
});

test('the Blogger original panel exposes only article, page and official dashboard actions', async () => {
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  const nativeStart = shell.indexOf('const nativeItems = [');
  const nativeEnd = shell.indexOf('const shell=', nativeStart);
  const native = shell.slice(nativeStart, nativeEnd);
  for (const label of ['Artigos','Páginas','Acessar Blogger original']) assert.ok(native.includes("label:'" + label + "'"));
  for (const label of ['Estatísticas','Comentários','Ganhos','Esquema e gadgets','Tema','Configurações','Ver blog']) assert.ok(!native.includes("label:'" + label + "'"));
});
