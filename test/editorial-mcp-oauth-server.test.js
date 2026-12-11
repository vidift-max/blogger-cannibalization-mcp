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
    'get_selected_blog_editorial_brief'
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
});

test('Express mounts the OAuth bearer gate before the selected-blog MCP handler', async () => {
  const source = await read('../src/index.js');
  assert.ok(source.includes('createEditorialMcpBearerAuth'));
  assert.ok(source.includes('validateAccessToken: args => editorialMcpTokenStore.validateAccessToken(args)'));
  assert.ok(source.includes("app.post('/mcp', editorialMcpBearerAuth, handleOAuthEditorialMcp)"));
  assert.ok(!source.includes("app.post('/mcp', handleEditorialMcp)"));
});

test('OAuth MCP handler fails closed without request-scoped authorization', async () => {
  const { handleOAuthEditorialMcp } = await import('../src/editorial-mcp-oauth-server.js');
  const headers = {};
  const res = {
    headersSent: false,
    setHeader(name,value){headers[name]=value;},
    status(code){this.statusCode=code;return this;},
    json(value){this.body=value;return this;}
  };
  await handleOAuthEditorialMcp({method:'POST',headers:{},body:{}},res);
  assert.equal(res.statusCode,401);
  assert.equal(res.body.error,'invalid_token');
  assert.equal(headers['WWW-Authenticate'],'Bearer');
});
