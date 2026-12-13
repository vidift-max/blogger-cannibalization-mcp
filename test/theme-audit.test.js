import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeBloggerThemeXml } from '../public/theme-audit.js';

const sample = `<?xml version="1.0"?>
<html>
<head>
<title>Example theme</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="Theme description">
<link rel="canonical" href="https://example.com/">
<script type="application/ld+json">{}</script>
<style>.x{color:red}@media(max-width:600px){.x{color:blue}}</style>
<b:skin><![CDATA[.x{color:red}]]></b:skin>
</head>
<body>
<b:section id="main"><b:widget id="Blog1" type="Blog"/></b:section>
<img src="https://example.com/a.jpg" alt="Example">
</body></html>`;

test('statically inspects Blogger XML, widgets, metadata and responsive rules', () => {
  const report = analyzeBloggerThemeXml(sample);
  assert.equal(report.counts.bloggerSections, 1);
  assert.equal(report.counts.bloggerWidgets, 1);
  assert.equal(report.counts.mediaQueries, 1);
  assert.equal(report.counts.jsonLdBlocks, 1);
  assert.ok(report.findings.some(item => item.title === 'Meta viewport' && item.status === 'ok'));
  assert.ok(report.findings.some(item => item.title === 'Widgets/gadgets' && item.status === 'ok'));
  assert.ok(report.summary.total > 0);
});

test('flags risky scripts, HTTP resources, noindex and missing image ALT', () => {
  const risky = `<html><head><meta name="robots" content="noindex"><script>eval("1");document.write("x")</script></head><body><img src="http://example.com/a.jpg"><a href="javascript:alert(1)" onclick="run()">x</a></body></html>`;
  const report = analyzeBloggerThemeXml(risky);
  const titles = report.findings.filter(item => item.status === 'warning').map(item => item.title);
  assert.ok(titles.includes('Diretiva noindex'));
  assert.ok(titles.includes('Execução dinâmica/document.write'));
  assert.ok(titles.includes('URL javascript:'));
  assert.ok(titles.includes('Manipuladores inline'));
  assert.ok(titles.includes('Recursos HTTP'));
  assert.ok(titles.includes('Imagens sem ALT'));
});

test('detects repeated IDs and does not claim that static checks prove live theme state', () => {
  const report = analyzeBloggerThemeXml('<div id="same"></div><span id="same"></span>');
  assert.equal(report.counts.duplicateIds, 1);
  assert.ok(report.findings.some(item => item.title === 'Execução e envio' && item.status === 'ok'));
});

test('rejects empty and oversized theme input', () => {
  assert.throws(() => analyzeBloggerThemeXml('  '), /Cole o XML/);
  assert.throws(() => analyzeBloggerThemeXml('x'.repeat(2_000_001)), /2 MB/);
});

test('theme analyzer remains local and never executes supplied XML or sends it to a server', async () => {
  const source = await readFile(new URL('../public/theme-audit.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /\bXMLHttpRequest\b/);
  assert.doesNotMatch(source, /^\s*eval\s*\(/m);
  assert.doesNotMatch(source, /^\s*new Function\b/m);
  assert.match(source, /textContent/);
  assert.match(source, /Nenhum script foi executado/);
});
