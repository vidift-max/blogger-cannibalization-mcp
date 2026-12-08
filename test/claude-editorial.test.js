import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClaudeEditorialPackage, normalizeEditorialSources, validateClaudeEditorialResponse } from '../src/claude-editorial.js';

const validResponse = () => ({
  content_type: 'article', title: 'Título', meta_description: 'Descrição',
  slug_suggestion: 'titulo', excerpt: 'Resumo',
  sections: [{ id: 'intro', heading: 'Introdução', body_html: '<p>Texto <strong>útil</strong>.</p>' }],
  faq: [], conclusion: '<p>Fim.</p>', sources: [], internal_link_suggestions: []
});

test('gera pacote com fontes verificáveis e recomenda o blog de maior aderência', () => {
  const result = buildClaudeEditorialPackage({
    topic: 'Como comparar contas digitais',
    blogs: [{ id: 1, name: 'Blog A', url: 'https://a.example' }, { id: 2, name: 'Blog B', url: 'https://b.example' }],
    brief: { relevant_documents: [
      { blog_id: 1, blog_name: 'Blog A', title: 'Conta digital', score: 12 },
      { blog_id: 2, blog_name: 'Blog B', title: 'Outro assunto', score: 2 }
    ], cannibalization_findings: [], occupied_topics: [] },
    sources: [{ title: 'Banco Central', publisher: 'BCB', url: 'https://www.bcb.gov.br/', published_at: '2026-12-01' }]
  });
  assert.equal(result.recommended_blog.name, 'Blog A');
  assert.equal(result.external_sources.length, 1);
  assert.match(result.prompt_for_claude, /Banco Central/);
});

test('não inventa recomendação quando o catálogo não tem conteúdo relacionado', () => {
  const result = buildClaudeEditorialPackage({ topic: 'Tema novo', blogs: [{ id: 1, name: 'A' }], brief: { relevant_documents: [] } });
  assert.equal(result.recommended_blog, null);
});

test('aceita apenas fontes HTTPS estruturadas', () => {
  assert.equal(normalizeEditorialSources([{ title: 'Fonte', publisher: 'Org', url: 'https://example.org' }]).length, 1);
  assert.throws(() => normalizeEditorialSources([{ title: 'Fonte', publisher: 'Org', url: 'javascript:alert(1)' }]));
  assert.throws(() => normalizeEditorialSources([{ title: 'Fonte', publisher: 'Org', url: 'http://example.org' }]));
});

test('aceita conteúdo editorial estruturado com HTML semântico', () => {
  assert.equal(validateClaudeEditorialResponse(validResponse()).valid, true);
});

test('rejeita scripts, SVG, handlers, CSS inline, src e URLs javascript', () => {
  const response = validResponse();
  for (const html of [
    '<script>alert(1)</script>', '<svg onload="x()">x</svg>',
    '<p onclick="x()">texto</p>', '<p style="color:red">texto</p>',
    '<img src="https://example.org/a.png">', '<a href="javascript:alert(1)">link</a>'
  ]) {
    response.sections[0].body_html = html;
    assert.equal(validateClaudeEditorialResponse(response).valid, false, html);
  }
});

test('rejeita FAQ e fontes em formato inválido', () => {
  const response = validResponse();
  response.faq = 'pergunta';
  assert.equal(validateClaudeEditorialResponse(response).valid, false);
  response.faq = [];
  response.sources = [{ title: 'Fonte', publisher: 'Org', url: 'http://inseguro.test' }];
  assert.equal(validateClaudeEditorialResponse(response).valid, false);
});
