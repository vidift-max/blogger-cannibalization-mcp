import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('MCP handlers use the authenticated createServer user without shadowing it in a TDZ', async () => {
  const source = await readFile(new URL('../src/editorial-mcp.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*const userId\s*=\s*userId\s*;/m);
  assert.match(source, /function createServer\(userId\)/);
  assert.match(source, /refreshBloggerCatalog\(userId, blog_id \|\| null\)/);
  assert.match(source, /WHERE user_id=\$1 AND is_active=TRUE/);
});
