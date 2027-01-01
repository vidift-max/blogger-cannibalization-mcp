import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('editorial creation uses one visible page at a time with ordered stages', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const wizard = await readFile(new URL('../public/editorial-create-wizard.js', import.meta.url), 'utf8');
  assert.match(html, /editorial-create-wizard\.js/);
  assert.match(html, /id="contentType" type="hidden"/);
  assert.doesNotMatch(html, /<select id="contentType"/);
  for (const id of ['htmlArchitectureLibrary','researchSetupPanel','chatgptPromptPanel','editorialMediaPanel','briefPanel','claudeProductionPanel','previewPanel','draftLibraryPanel']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(wizard, /const labels = \[/);
  assert.match(wizard, /Modelo HTML/);
  assert.match(wizard, /ChatGPT/);
  assert.match(wizard, /Claude/);
  assert.match(wizard, /page\.hidden = index \+ 1 !== currentStep/);
  assert.match(wizard, /Voltar/);
  assert.match(wizard, /Avançar/);
  assert.match(wizard, /sessionStorage/);
  assert.match(wizard, /Rascunho #\\d\+ salvo/);
});

test('image preparation is selectable before Claude and uses the saved architecture width', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const wizard = await readFile(new URL('../public/editorial-create-wizard.js', import.meta.url), 'utf8');
  assert.match(html, /id="imagePlan"/);
  assert.match(html, /value="hero-inline"/);
  assert.doesNotMatch(html, /id="heroImageFile"[^>]*disabled/);
  assert.doesNotMatch(html, /id="inlineImageFile"[^>]*disabled/);
  assert.match(app, /window\.editorialActiveArchitecture = activeArchitectures/);
  assert.match(wizard, /activeArchitecture\.inventory\?\.image_slots/);
  assert.match(wizard, /createImageBitmap/);
  assert.match(wizard, /file\.size > 1024 \* 1024/);
});

test('Claude receives one consolidated package that already contains the ChatGPT research result', async () => {
  const app = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const start = app.indexOf("$('copyBothPrompts').addEventListener");
  const end = app.indexOf("$('validateResponse').addEventListener", start);
  const handler = app.slice(start, end);
  assert.match(handler, /writeText\(claude\)/);
  assert.match(handler, /Pacote único copiado/);
  assert.doesNotMatch(handler, /PROMPT 1|PROMPT 2|const chatgpt/);
  assert.match(app, /researchIsInClaudeBrief/);
  assert.match(app, /button\.disabled = !\(\$\('claudePrompt'\)\?\.value\.trim\(\) && researchIsInClaudeBrief\)/);
});

test('editorial wizard exposes an accessible live step label and native progress indicator', async () => {
  const wizard = await readFile(new URL('../public/editorial-create-wizard.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../public/editorial-create-wizard.css', import.meta.url), 'utf8');
  assert.match(wizard, /editorial-wizard-overview/);
  assert.match(wizard, /editorial-wizard-progress-label/);
  assert.match(wizard, /aria-live', 'polite'/);
  assert.match(wizard, /progressBar\.max = labels\.length/);
  assert.match(wizard, /progressBar\.value = currentStep/);
  assert.match(wizard, /aria-valuetext/);
  assert.match(css, /\.editorial-wizard-progress-bar/);
  assert.match(css, /@media\(max-width:680px\)/);
});
