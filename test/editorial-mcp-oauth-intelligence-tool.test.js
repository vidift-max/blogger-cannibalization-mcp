import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('OAuth MCP transmits only approved anonymized knowledge for the selected Blogger', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_intelligence'");
  const end = server.indexOf("server.registerTool('get_selected_blog_search_performance'", start);
  assert.ok(start >= 0 && end > start, 'intelligence delivery tool must be registered');
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:catalog:read'\)/);
  assert.match(tool, /status='approved' AND visibility='shared_anonymized'/);
  assert.match(tool, /cardinality\(niches\)=0 OR \$1=ANY\(niches\)/);
  assert.match(tool, /refreshSelectedCorpus\(auth\)/);
  assert.match(tool, /catalogSchemaComplete===true/);
  assert.match(tool, /buildExistingResourceInventory/);
  assert.match(tool, /decryptSecret/);
  assert.match(tool, /editorial_intelligence_delivery_events/);
  assert.match(tool,/FROM editorial_monetization_cohorts/);
  assert.match(tool,/status='approved' AND cohort_size>=5/);
  assert.match(tool,/COUNT\(DISTINCT observation\.blog_id\)/);
  assert.match(tool,/consent\.revoked_at IS NULL/);
  assert.match(tool,/visibility:'shared_anonymized'/);
  assert.match(tool,/cohortKnowledge/);
  assert.match(tool,/monetizationCohortsAvailable=false/);
  assert.match(tool,/error\?\.code!=='42P01'&&error\?\.code!=='42703'/);


  assert.match(tool, /editorial_intelligence_schema_pending/);
  assert.doesNotMatch(tool, /inputSchema:\{[^}]*blog_id/);
});

test('shared knowledge is not included in tenant exports and delivery logs are owner-scoped', async () => {
  const exporter = await readFile(new URL('../src/data-export.js', import.meta.url), 'utf8');
  assert.match(exporter, /'editorial_intelligence_knowledge'/);
  assert.match(exporter, /editorial_intelligence_delivery_events: 'SELECT \* FROM editorial_intelligence_delivery_events WHERE user_id=\$1 AND id>\$2 ORDER BY id LIMIT \$3'/);
});

test('the intelligence module never authorizes publication or existing-content edits', async () => {
  const moduleSource = await readFile(new URL('../src/editorial-intelligence.js', import.meta.url), 'utf8');
  assert.match(moduleSource, /publication_authorized: false/);
  assert.match(moduleSource, /existing_content_modification_authorized: false/);
  assert.match(moduleSource, /JavaScript insertion is blocked/);
});

test('monetization observations are owner-scoped, consent-gated and pending independent review', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('submit_monetization_observation'");
  const end = server.indexOf('\n  return server;', start);
  assert.ok(start >= 0 && end > start, 'monetization observation tool must be registered');
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:monetization:submit'\)/);
  assert.match(tool, /refreshSelectedCorpus\(auth\)/);
  assert.match(tool, /WHERE user_id=\$1 AND blog_id=\$2 AND revoked_at IS NULL/);
  assert.match(tool, /request_anonymized_review===true&&consent\.rowCount===1/);
  assert.match(tool, /share\?'pending_review':'private'/);
  assert.match(tool, /historical_count_recorded/);
  assert.match(tool, /editorial_monetization_observations/);
  assert.doesNotMatch(tool, /'approved_for_aggregation'/);
  assert.doesNotMatch(tool, /inputSchema:\{[^}]*blog_id/);
});

test('AdSense status MCP checks only the selected tenant blog and separates readiness from report activity', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_adsense_status'");
  const end = server.indexOf("server.registerTool('submit_monetization_observation'", start);
  assert.ok(start >= 0 && end > start, 'AdSense status tool must be registered');
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:monetization:read'\)/);
  assert.match(tool, /FROM editorial_adsense_assistance_consents/);
  assert.match(tool, /adsense_assistance_consent_required/);
  assert.match(server, /owner also enabled private AdSense assistance/);
  assert.match(tool, /loadSelectedBlog\(auth\)|refreshSelectedCorpus\(auth\)/);
  assert.match(tool, /authForAdsenseUser/);
  assert.match(tool, /accounts\.sites\.list/);
  assert.match(tool, /accounts\.reports\.generate/);
  assert.match(tool, /OWNED_SITE_DOMAIN_NAME/);
  assert.match(tool, /classifyAdsenseApproval/);
  assert.match(tool, /classifyAdServingEvidence/);
  assert.match(tool, /historical_article_count_at_actual_approval:null/);
  assert.match(tool,/replace\(\/\^www\\\.\//);
  assert.match(tool,/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$/);

  assert.match(tool, /approval_transition_observed_at/);
  assert.doesNotMatch(tool, /inputSchema:\{[^}]*blog_id/);
});
