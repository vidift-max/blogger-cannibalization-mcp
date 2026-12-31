import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('AdSense assistance and collective-learning consent are separate controls', async () => {
  const html=await readFile(new URL('../public/settings.html',import.meta.url),'utf8');
  const js=await readFile(new URL('../public/settings.js',import.meta.url),'utf8');
  assert.match(html,/id="adsenseAssistanceEnabled"/);
  assert.match(html,/id="adsenseCollectiveLearningEnabled"/);
  assert.match(html,/id="connectAdsenseAccount"/);
  assert.match(html,/id="revokeAdsenseConnection"/);
  assert.match(js,/\/adsense\/assistance-consent/);
  assert.match(js,/mcpRequest\('\/api\/adsense\/assistance-consent/);
  assert.match(js,/\/integrations\/google\/adsense\/authorize/);
  assert.match(js,/\/integrations\/google\/adsense\/revoke/);
  assert.match(js,/\/integrations\/google\/adsense\/learning-consent/);
  assert.match(js,/Código de anúncio ou status READY/);
});

test('AdSense account connection is disabled until private consent is active', async () => {
  const js=await readFile(new URL('../public/settings.js',import.meta.url),'utf8');
  assert.match(js,/connect.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted/);
  assert.match(js,/if (!selectedAdsenseBlogId || !adsenseAssistanceGranted)/);
});
