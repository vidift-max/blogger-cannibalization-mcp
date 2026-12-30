import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('subscriber OAuth MCP exposes growth metrics only behind its read-only performance scope', async () => {
  const server = await readFile(new URL('../src/editorial-mcp-oauth-server.js', import.meta.url), 'utf8');
  const primitives = await readFile(new URL('../src/editorial-mcp-oauth-primitives.js', import.meta.url), 'utf8');
  const start = server.indexOf("server.registerTool('get_selected_blog_search_performance'");
  const nextTool = server.indexOf("server.registerTool('submit_monetization_observation'", start + 1);
  const end = nextTool > start ? nextTool : server.indexOf('\\n  return server;', start);
  assert.ok(start >= 0 && end > start, 'growth tool must be registered on the OAuth MCP server');
  const tool = server.slice(start, end);
  assert.match(primitives, /'editorial:performance:read'/);
  assert.match(tool, /requireScope\(auth,'editorial:performance:read'\)/);
  assert.match(tool, /loadSearchConsolePerformance/);
  assert.match(tool, /loadGa4Pageviews/);
  assert.match(tool, /metricsFreshForDecision/);
  assert.match(tool, /ga4\.stale!==true/);
  assert.doesNotMatch(tool, /blog_id/);
  assert.match(server, /never invent competitor traffic/i);
});
