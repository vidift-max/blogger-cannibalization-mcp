import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatGptEditorialPrompt } from '../src/chatgpt-editorial.js';

test('builds a ChatGPT prompt with editorial choices and mandatory MCP gate', () => {
  const result = buildChatGptEditorialPrompt({
    topic: 'US consumer credit trends', targetBlog: 'Smart Travel Finance', targetBlogUrl: 'https://smarttravelfinance.com', outputType: 'page',
    dateMode: 'specific', date: '2026-12-09', language: 'English',
    category: 'Finance', contentType: 'analysis', market: 'United States'
  });
  assert.equal(result.selections.specific_date, '2026-12-09');
  assert.equal(result.selections.topic, 'US consumer credit trends');
  assert.equal(result.selections.target_blog, 'Smart Travel Finance');
  assert.equal(result.selections.destination_content_type, 'page');
  assert.match(result.prompt_for_chatgpt, /DESTINATION CONTENT TYPE: page/);
  assert.match(result.prompt_for_chatgpt, /get_editorial_brief/);
  assert.match(result.prompt_for_chatgpt, /articles AND pages/);
  assert.match(result.prompt_for_chatgpt, /brief\.relevant_documents/);
  assert.match(result.prompt_for_chatgpt, /brief\.occupied_topics/);
  assert.match(result.prompt_for_chatgpt, /brief\.cannibalization_findings/);
  assert.match(result.prompt_for_chatgpt, /do not expect a related_documents field/);
  assert.match(result.prompt_for_chatgpt, /PROMPT FINAL PARA CLAUDE/);
  assert.match(result.prompt_for_chatgpt, /platform, not Claude, owns the saved HTML architecture/);
  assert.match(result.prompt_for_chatgpt, /TOPIC TO INVESTIGATE: US consumer credit trends/);
  assert.match(result.prompt_for_chatgpt, /DESTINATION BLOG: Smart Travel Finance/);
  assert.match(result.prompt_for_chatgpt, /2026-12-09/);
});

test('requires a valid date for specific-date mode', () => {
  assert.throws(() => buildChatGptEditorialPrompt({ dateMode: 'specific', date: '09/12/2026' }), /specific_date_required/);
});

test('uses safe defaults for unsupported modes and content types', () => {
  const result = buildChatGptEditorialPrompt({ dateMode: 'unexpected', contentType: 'script', extraInstructions: '<bad>' });
  assert.equal(result.selections.date_mode, 'today');
  assert.equal(result.selections.content_type, 'news');
  assert.match(result.prompt_for_chatgpt, /Additional user instructions: <bad>/);
});
