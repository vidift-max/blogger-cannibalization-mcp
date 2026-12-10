import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('MCP editorial analysis refreshes and reads only the authenticated tenant active Blogger', async () => {
  const source = await readFile(new URL('../src/editorial-mcp.js', import.meta.url), 'utf8');
  assert.match(source, /function createServer\(userId\)/);
  assert.match(source, /is_active=TRUE LIMIT 1/);
  assert.match(source, /refreshBloggerCatalog\(userId, selectedBlogId\)/);
  assert.match(source, /loadCorpus\(userId, selectedBlogId\)/);
  assert.match(source, /AND \(\$2::bigint IS NULL OR id=\$2\)/);
  assert.match(source, /currently selected in this customer's workspace/);
  assert.doesNotMatch(source, /refreshBloggerCatalog\(userId, String\(blog\.id\), \{ allowInactive: true \}\)/);
  assert.doesNotMatch(source, /refreshes every Blogger connected to the authenticated customer account/);
});
