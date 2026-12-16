import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');

test('Blogger theme guide explains how to download and upload the theme backup', () => {
  assert.match(html, /menu lateral do Blogger, toque em <strong>Tema<\/strong>/);
  assert.match(html, /Escolha <strong>Backup<\/strong>/);
  assert.match(html, /Fazer o download/);
  assert.match(html, /Selecionar arquivo/);
  assert.match(html, /support\.google\.com\/blogger\/answer\/41387/);
});

test('Blogger theme guide provides a direct HTML paste box and background analysis', () => {
  assert.match(html, /Editar HTML/);
  assert.match(html, /Selecionar tudo/);
  assert.match(html, /id="themeHtmlPasteInput"/);
  assert.match(html, /id="analyzePastedThemeHtml"/);
  assert.match(html, /source\.value=pasted/);
  assert.doesNotMatch(html, /navigator\.clipboard\.readText\(\)/);
  assert.match(html, /themeXmlInput[^>]*hidden/);
});

test('customer view does not expose technical XML inventories or illustrative diagrams', () => {
  assert.match(html, /id="themeArchitectureInventory"[^>]*hidden/);
  assert.match(html, /id="themeLayoutMap"[^>]*hidden/);
  assert.match(html, /id="themeGadgetRecommendations"[^>]*hidden/);
  assert.doesNotMatch(html, /<svg class="guide-visual"/);
  assert.match(html, /Capturar HTML público do blog/);
});

test('HTML capture is explained as public rendered HTML, distinct from the theme backup', () => {
  assert.match(html, /HTML que os visitantes realmente recebem/);
  assert.match(html, /não é o XML original do tema/i);
  assert.match(html, /captura automática do HTML público/i);
});
