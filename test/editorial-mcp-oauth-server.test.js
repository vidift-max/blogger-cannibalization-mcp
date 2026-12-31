import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('OAuth MCP server exposes only read-only tools for the authorized single Blogger', async () => {
  const source = await read('../src/editorial-mcp-oauth-server.js');
  for (const tool of [
    'get_selected_blog_status',
    'get_selected_blog_sync_status',
    'get_selected_blog_catalog_summary',
    'search_selected_blog_catalog',
    'get_selected_document',
    'get_selected_blog_editorial_brief',
    'create_external_ai_research_question',
    'submit_external_ai_monetization_case',
    'list_my_external_ai_research_questions',
    'list_my_external_ai_monetization_submissions',
    'get_approved_external_ai_monetization_findings',
    'list_external_ai_monetization_cases_for_review',
    'review_external_ai_monetization_case'
  ]) assert.ok(source.includes(tool), 'missing selected-blog tool: ' + tool);
  for (const forbidden of [
    "registerTool('list_blogs'",
    "registerTool('refresh_blog'",
    "registerTool('search_editorial_catalog'",
    "registerTool('publish",
    "registerTool('update",
    "registerTool('delete"
  ]) assert.ok(!source.includes(forbidden), 'forbidden multi-blog or mutation tool found: ' + forbidden);
  assert.ok(!source.includes('inputSchema:{blog_id'));
  assert.ok(source.includes('WHERE id=$1 AND user_id=$2'));
  assert.ok(source.includes('WHERE user_id=$1 AND blog_id=$2'));
  assert.ok(source.includes('const auth=req.editorialMcpAuth'));
  assert.ok(source.includes('isEditorialIntelligenceAdmin(auth.userId,process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS)'));
  assert.ok(source.includes("WHERE review_status='pending_review'"));
  assert.ok(source.includes("WHERE id=$1 AND review_status='pending_review'"));
  assert.ok(source.includes('WHERE j.user_id=$1 AND j.blog_id=$2'));
  assert.ok(source.includes('WHERE submitted_by_user_id=$1 AND submitted_for_blog_id=$2'));
  assert.ok(source.includes("event_date:z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional()"));
});

test('Express mounts the OAuth bearer gate before the selected-blog MCP handler', async () => {
  const source = await read('../src/index.js');
  assert.ok(source.includes('createEditorialMcpBearerAuth'));
  assert.ok(source.includes('validateAccessToken: args => editorialMcpTokenStore.validateAccessToken(args)'));
  assert.ok(source.includes("app.post('/mcp', editorialMcpBearerAuth, handleOAuthEditorialMcp)"));
  assert.ok(!source.includes("app.post('/mcp', handleEditorialMcp)"));
});

test('OAuth MCP handler fails closed without request-scoped authorization', async () => {
  const source = await read('../src/editorial-mcp-oauth-server.js');
  assert.ok(source.includes('const auth=req.editorialMcpAuth'));
  assert.ok(source.includes("return res.status(401).json({error:'invalid_token'})"));
  assert.ok(source.includes("res.setHeader('WWW-Authenticate','Bearer')"));
});


test('OAuth consent explains external research read and submit scopes independently', async () => {
  const source = await read('../src/editorial-mcp-oauth-routes.js');
  assert.ok(source.includes('consultar achados externos aprovados'));
  assert.ok(source.includes('criar perguntas de pesquisa e registrar relatos públicos'));
  assert.ok(source.includes('não permite acessar conversas privadas de terceiros'));
});
