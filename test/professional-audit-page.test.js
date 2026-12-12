import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/professional-audit.html', import.meta.url), 'utf8');
const inlineScripts = [...html.matchAll(/<script>([\\s\\S]*?)<\\/script>/gi)].map(match => match[1]);

test('professional audit page has syntactically valid inline JavaScript', () => {
  assert.ok(inlineScripts.length > 0, 'expected an inline application script');
  for (const source of inlineScripts) assert.doesNotThrow(() => new vm.Script(source));
});

test('professional audit page wires provider choice to saved manual AI review', () => {
  assert.match(html, /Preparar auditoria aprofundada com IA/);
  assert.match(html, /auditProvider\.value/);
  assert.match(html, /\/audit\/ai-review/);
  assert.match(html, /contentHash/);
});

test('correction actions create proposals but do not auto-publish', () => {
  assert.match(html, /Corrigir automaticamente/);
  assert.match(html, /Salvar proposta com backup SHA-256/);
  assert.match(html, /published:false/);
  assert.match(html, /nada foi publicado no Blogger/i);
});

test('read-only MCP endpoint is displayed without claiming OAuth is connected', () => {
  assert.match(html, /location\.origin\+'\/mcp'/);
  assert.match(html, /ainda precisa ser configurada e validada/);
});
