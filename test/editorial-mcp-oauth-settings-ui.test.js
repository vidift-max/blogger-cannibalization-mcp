import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const routes = readFileSync(new URL('../src/editorial-mcp-oauth-routes.js', import.meta.url), 'utf8');
const adsenseRoutes = readFileSync(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../public/settings.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../public/settings.js', import.meta.url), 'utf8');

test('OAuth consent offers only the currently selected owned Blogger and requires CSRF', () => {
  assert.match(routes, /<select id="blog_id" name="blog_id" required>/);
  assert.match(routes, /name="transaction"/);
  assert.match(routes, /id="csrfToken"/);
  assert.match(routes, /document\.cookie\.match/);
  assert.match(routes, /JOIN editorial_selected_blogs selected/);
  assert.match(routes, /selected\.blog_id=b\.id/);
  assert.match(routes, /WHERE b\.user_id=\$1 ORDER BY b\.name ASC/);
  assert.match(routes, /router\.post\('\/oauth\/authorize\/approve', authenticateUser, requireCsrf,/);
});

test('settings expose MCP opt-in and connection revocation without showing endpoint', () => {
  assert.match(settings, /id="mcpExternalEnabled"/);
  assert.doesNotMatch(settings, /id="mcpEndpoint"|Endereço MCP/);
  assert.match(settings, /id="mcpConnections"/);
  assert.match(script, /method: 'POST'/);
  assert.match(script, /oauth\/settings/);
  assert.match(script, /method: 'DELETE'/);
  assert.match(script, /oauth\/connections/);
  assert.doesNotMatch(script, /copyMcpEndpoint|mcpEndpoint/);
});

test('connection settings and revocation endpoints are session and CSRF protected', () => {
  assert.match(routes, /router\.post\('\/oauth\/settings', authenticateUser, requireCsrf,/);
  assert.match(routes, /router\.delete\('\/oauth\/connections\/:clientId', authenticateUser, requireCsrf,/);
  assert.match(routes, /WHERE user_id=\$1 AND client_id=\$2/);
  assert.match(routes, /FROM editorial_mcp_refresh_tokens WHERE user_id=\$1/);
  assert.match(routes, /active_refresh_tokens/);
  assert.match(script, /active_refresh_tokens/);
});

test('AdSense assistance consent is explicit, per selected blog and separate from collective sharing', () => {
  assert.match(settings, /id="adsenseAssistanceEnabled"/);
  assert.match(settings, /conformidade com as políticas do Google AdSense/);
  assert.match(settings, /não garante aprovação, monetização, receita ou permanência/);
  assert.match(settings, /compartilhamento de aprendizados anonimizados.*autorização separada e opcional/);
  assert.match(settings, /id="connectAdsenseAccount"/);
  assert.match(settings, /id="loadAdsenseReport"/);
  assert.match(settings, /id="revokeAdsenseConnection"/);
  assert.match(script, /integrations\/google\/adsense\/authorize/);
  assert.match(script, /integrations\/google\/adsense\/reports/);
  assert.match(script, /integrations\/google\/adsense\/revoke/);
  assert.match(script, /selectedAdsenseBlogId/);
  assert.match(script, /adsense\/assistance-consent/);
  assert.match(routes, /router\.post\('\/adsense\/assistance-consent', authenticateUser, requireCsrf/);
  assert.match(routes, /JOIN blogs b ON b\.id=s\.blog_id AND b\.user_id=s\.user_id/);
  assert.match(routes, /blog: \{ id: String\(row\.id\), name: row\.name, url: row\.url \}/);
  assert.match(routes, /revoked_at=COALESCE\(revoked_at,now\(\)\)/);
});

test('collective monetization learning has a separate optional per-blog consent and revocation UI', () => {
  assert.match(settings,/id="adsenseCollectiveLearningEnabled"/);
  assert.match(settings,/pelo menos cinco blogs distintos do mesmo nicho/);
  assert.match(script,/adsense\/learning-consent\?blogId=/);
  assert.match(script,/adsense\/learning-consent/);
  assert.match(script,/affected_cohorts_requeued|coortes afetadas foram reavaliadas/);
  assert.match(adsenseRoutes,/router\.post\('\/integrations\/google\/adsense\/learning-consent',currentUser,requireCsrf/);
});

test('monetization admin panel uses restricted review APIs and safe text rendering', () => {
  assert.match(settings,/id="monetizationAdminPanel" hidden/);
  assert.match(settings,/id="curateMonetizationCohorts"/);
  assert.match(script,/admin\/monetization\/observations/);
  assert.match(script,/admin\/monetization\/cohorts\/draft/);
  assert.match(script,/createElement\('article'\)/);
  assert.match(script,/textContent=String\(textValue/);
  assert.match(script,/if\(queue\.response\.status===403\)\{panel\.hidden=true;return;\}/);
  assert.match(script,/Contagem histórica declarada \\(não verificada\\)/);
});
