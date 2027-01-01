import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('shared MCP exposes read-only Layout companion status for the OAuth-selected Blogger', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_layout_inspection_status'");
  const end = server.indexOf("\n  server.registerTool('get_selected_blog_sync_status'", start);
  assert.ok(start >= 0 && end > start, 'Layout status tool must be registered');
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:catalog:read'\)/);
  assert.match(tool, /await loadSelectedBlog\(auth\)/);
  assert.match(tool, /WHERE r\.user_id=\$1 AND r\.blog_id=\$2 AND r\.status='active'/);
  assert.match(tool, /guided_layout_capture_companion_controls/);
  assert.match(tool, /COALESCE\(c\.state,'running'\)/);
  assert.match(tool, /control_revision/);
  assert.match(tool, /read_only:true/);
  assert.match(tool, /layout_companion_schema_pending/);
  assert.doesNotMatch(tool, /inputSchema:\{[^}]*blog_id/i);
  assert.doesNotMatch(tool, /mission_payload|token_hash|handoff_code_hash/i);
  assert.doesNotMatch(tool, /UPDATE\s+(?:blogs|posts|pages)|publish|delete/i);
});

test('Layout status tool handles an unapplied companion schema without weakening authorization', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_layout_inspection_status'");
  const end = server.indexOf("\n  server.registerTool('get_selected_blog_sync_status'", start);
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:catalog:read'\)/);
  assert.match(tool, /error\?\.code==='42P01'\|\|error\?\.code==='42703'/);
  assert.match(tool, /available:false,active:false,reason:'layout_companion_schema_pending'/);
});


test('Layout control OAuth consent describes session-only scope and guarded local inspection', async () => {
  const routes = await readFile(new URL('../src/editorial-mcp-oauth-routes.js', import.meta.url), 'utf8');
  assert.match(routes, /PAUSAR, RETOMAR e PARAR somente a sessão/);
  assert.match(routes, /não concede autorização para navegar, clicar, digitar ou alterar o Blogger/);
  assert.match(routes, /bloqueiam ações de publicação, edição e exclusão/);
});
