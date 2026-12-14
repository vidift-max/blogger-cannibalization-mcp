import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Blogger domain configuration guide is navigable one step at a time', async () => {
  const html = await readFile(new URL('../public/blogger-settings.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/blogger-settings.js', import.meta.url), 'utf8');
  assert.match(html, /id="domainGuideSteps"/);
  assert.match(html, /id="domainGuidePrevious"/);
  assert.match(html, /id="domainGuideNext"/);
  assert.match(script, /domainGuideSteps\.forEach\(\(step,index\)=>\{step\.hidden=index!==domainGuideIndex;\}\)/);
  assert.match(script, /Etapa '\+\(domainGuideIndex\+1\)\+' de '\+domainGuideSteps\.length/);
});
