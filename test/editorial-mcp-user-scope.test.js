import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('MCP handlers use the authenticated createServer user and analyze all blogs in that tenant', async () => {
  const source = await readFile(new URL('../src/editorial-mcp.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*const userId\s*=\s*userId\s*;/m);
  assert.match(source, /function createServer\(userId\)/);
  assert.match(source, /refreshBloggerCatalog\(userId, String\(blog\.id\), \{ allowInactive: true \}\)/);
  assert.match(source, /FROM blogs WHERE user_id=\$1 ORDER BY name ASC/);
  assert.doesNotMatch(source, /FROM blogs WHERE user_id=\$1 AND is_active=TRUE/);
});
