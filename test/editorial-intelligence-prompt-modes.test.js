import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatGptEditorialPrompt } from '../src/chatgpt-editorial.js';
import { buildClaudeEditorialPackage } from '../src/claude-editorial.js';

test('ChatGPT prompt carries the selected advanced mode and article/page type to MCP', () => {
  const result = buildChatGptEditorialPrompt({
    blogName: 'Finance Blog',
    blogUrl: 'https://finance.example',
    topic: 'Budgeting',
    intelligenceMode: 'advanced',
    editorialContentType: 'page',
    contentType: 'guide'
  });
  assert.equal(result.selections.intelligence_mode, 'advanced');
  assert.equal(result.selections.editorial_content_type, 'page');
  assert.match(result.prompt_for_chatgpt, /get_selected_blog_intelligence/);
  assert.match(result.prompt_for_chatgpt, /mode="advanced"/);
  assert.match(result.prompt_for_chatgpt, /content_type="page"/);
  assert.match(result.prompt_for_chatgpt, /Do not duplicate existing features/);
});

test('ChatGPT standard mode keeps baseline safety and does not request per-article JavaScript', () => {
  const result = buildChatGptEditorialPrompt({
    blogName: 'Finance Blog',
    intelligenceMode: 'standard',
    editorialContentType: 'article'
  });
  assert.equal(result.selections.intelligence_mode, 'standard');
  assert.match(result.prompt_for_chatgpt, /Do not add new per-article JavaScript/);
});

test('Claude brief carries advanced mode and requires MCP evidence before drafting', () => {
  const result = buildClaudeEditorialPackage({
    topic: 'Budgeting guide',
    contentType: 'article',
    targetBlog: { id: '1', name: 'Finance Blog', url: 'https://finance.example' },
    blogs: [{ id: '1', name: 'Finance Blog', url: 'https://finance.example' }],
    brief: { relevant_documents: [], cannibalization_findings: [], occupied_topics: [] },
    intelligenceMode: 'advanced'
  });
  assert.equal(result.intelligence_mode, 'advanced');
  assert.equal(result.topic, 'Budgeting guide');
  assert.match(result.prompt_for_claude, /MODO DE INTELIGÊNCIA: advanced/);
  assert.match(result.prompt_for_claude, /get_selected_blog_intelligence/);
  assert.match(result.prompt_for_claude, /Se faltar inventário, não inclua script/);
});

test('Claude standard mode does not add special scripts automatically', () => {
  const result = buildClaudeEditorialPackage({
    topic: 'About this blog',
    contentType: 'page',
    targetBlog: { id: '2', name: 'Finance Blog', url: 'https://finance.example' },
    blogs: [{ id: '2', name: 'Finance Blog', url: 'https://finance.example' }],
    brief: { relevant_documents: [], cannibalization_findings: [], occupied_topics: [] },
    intelligenceMode: 'standard'
  });
  assert.match(result.prompt_for_claude, /Não acrescente scripts JavaScript especiais/);
});
