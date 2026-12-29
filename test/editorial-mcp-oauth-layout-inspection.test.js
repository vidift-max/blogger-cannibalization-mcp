import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('subscriber MCP exposes only read-only Layout companion status for the OAuth-selected blog', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_layout_inspection_status'");
  const end = server.indexOf("\n  server.registerTool('get_selected_blog_sync_status'", start);
  assert.ok(start >= 0 && end > start, 'Layout status tool must be registered');
  const tool = server.slice(start, end);
  assert.match(tool, /requireScope\(auth,'editorial:catalog:read'\)/);
  assert.match(tool, /await loadSelectedBlog\\(auth\\)/, 'must revalidate current selected-blog ownership before returning status');
  assert.match(tool, /WHERE r\.user_id=\$1 AND r\.blog_id=\$2 AND r\.status='active'/);
  assert.match(tool, /guided_layout_capture_companion_controls/);
  assert.match(tool, /COALESCE\(c\.state,'running'\)/);
  assert.match(tool, /control_revision/);
  assert.match(tool, /read_only:true/);
  assert.match(tool, /layout_companion_schema_pending/);
  assert.doesNotMatch(tool, /inputSchema:\{[^}]*blog_id/i);
  assert.doesNotMatch(tool, /SELECT[^`]*mission_payload/is, 'query must not select mission payloads');
  assert.doesNotMatch(tool, /SELECT[^`]*(?:token_hash|handoff_code_hash)/is, 'query must not select credentials');
  assert.doesNotMatch(tool, /server\.registerTool\('(?!get_selected_blog_layout_inspection_status)[^']*(?:start|execute|publish|edit|delete)/i);
});

test('Layout companion status is documented as status-only and cannot mutate Blogger content', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_layout_inspection_status'");
  const end = server.indexOf("\n  server.registerTool('get_selected_blog_sync_status'", start);
  const tool = server.slice(start, end);
  assert.match(tool, /Returns only the latest active capture run/);
  assert.match(tool, /It cannot start browser actions or change Blogger content/);
});
