import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClaudeEditorialPackage, validateClaudeEditorialResponse } from '../src/claude-editorial.js';

test('gera pacote de briefing para Claude sem tema, CSS ou scripts', () => {
  const result = buildClaudeEditorialPackage({
    topic: 'Como comparar contas digitais',
    contentType: 'article',
    blogs: [{ id: 1, name: 'Finance', url: 'https://example.com' }],
    brief: { relevant_documents: [{ id: 1, blog_id: 1, blog_name: 'Finance', title: 'Contas digitais', score: 4, matched_terms: ['contas'], excerpt: 'Guia existente' }], cannibalization_findings: [], occupied_topics: [] }
  });
  assert.match(result.prompt_for_claude, /BRIEFING JSON/);
  assert.doesNotMatch(result.prompt_for_claude, /<script|<style|BEGIN PRIVATE KEY/i);
  assert.equal(result.copy_only_this_to_claude, true);
});

test('aceita conteúdo editorial estruturado com HTML semântico', () => {
  const result = validateClaudeEditorialResponse({
    content_type: 'article', title: 'Título', meta_description: 'Descrição',
    slug_suggestion: 'titulo', excerpt: 'Resumo',
    sections: [{ id: 'intro', heading: 'Introdução', body_html: '<p>Texto <strong>útil</strong>.</p>' }],
    faq: [], conclusion: '<p>Fim.</p>', sources: [], internal_link_suggestions: []
  });
  assert.equal(result.valid, true);
});

test('rejeita scripts, handlers, CSS inline e URLs javascript', () => {
  const base = { content_type: 'article', title: 'T', meta_description: 'D', slug_suggestion: 't', excerpt: 'E',
    sections: [{ id: 'x', heading: 'X', body_html: '<p onclick="x()">texto</p>' }] };
  assert.equal(validateClaudeEditorialResponse(base).valid, false);
  base.sections[0].body_html = '<script>alert(1)</script>';
  assert.equal(validateClaudeEditorialResponse(base).valid, false);
  base.sections[0].body_html = '<a href="javascript:alert(1)">link</a>';
  assert.equal(validateClaudeEditorialResponse(base).valid, false);
});
