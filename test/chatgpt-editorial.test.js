import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatGptEditorialPrompt } from '../src/chatgpt-editorial.js';

test('builds a ChatGPT prompt with editorial choices and mandatory MCP gate', () => {
  const result = buildChatGptEditorialPrompt({
    blogName: 'Smart Travel Finance', blogUrl: 'https://smarttravelfinance.com',
    dateMode: 'specific', date: '2026-12-09', language: 'English',
    category: 'Finance', contentType: 'analysis', market: 'United States', topic: 'Compare no-fee checking accounts'
  });
  assert.equal(result.selections.specific_date, '2026-12-09');
  assert.equal(result.selections.topic_or_question, 'Compare no-fee checking accounts');
  assert.match(result.prompt_for_chatgpt, /Research focus: use the user topic\/question/);
  assert.match(result.prompt_for_chatgpt, /Compare no-fee checking accounts/);
  assert.match(result.prompt_for_chatgpt, /get_selected_blog_editorial_brief/);
  assert.doesNotMatch(result.prompt_for_chatgpt, /get_editorial_brief with blog_id/);
  assert.match(result.prompt_for_chatgpt, /articles AND pages/);
  assert.deepEqual(result.selections.selected_blogger, { name: 'Smart Travel Finance', url: 'https://smarttravelfinance.com' });
  assert.match(result.prompt_for_chatgpt, /does NOT accept blog_id/);
  assert.match(result.prompt_for_chatgpt, /OAuth connection itself is already bound/);
  assert.match(result.prompt_for_chatgpt, /brief\.relevant_documents/);
  assert.match(result.prompt_for_chatgpt, /brief\.occupied_topics/);
  assert.match(result.prompt_for_chatgpt, /brief\.cannibalization_findings/);
  assert.doesNotMatch(result.prompt_for_chatgpt, /related_documents/);
  assert.match(result.prompt_for_chatgpt, /total_documents/);
  assert.match(result.prompt_for_chatgpt, /PROMPT FINAL PARA CLAUDE/);
  assert.match(result.prompt_for_chatgpt, /saved global CSS and JavaScript/);
  assert.match(result.prompt_for_chatgpt, /2026-12-09/);
});

test('requires a valid date for specific-date mode', () => {
  assert.throws(() => buildChatGptEditorialPrompt({ blogName: 'Smart Travel Finance', dateMode: 'specific', date: '09/12/2026' }), /specific_date_required/);
});

test('rejects impossible calendar dates in specific-date mode', () => {
  assert.throws(() => buildChatGptEditorialPrompt({
    blogName: 'Smart Travel Finance',
    dateMode: 'specific', date: '2026-02-31'
  }), /specific_date_required/);
  assert.throws(() => buildChatGptEditorialPrompt({
    blogName: 'Smart Travel Finance',
    dateMode: 'specific', date: '2026-13-01'
  }), /specific_date_required/);
});

test('uses safe defaults for unsupported modes and content types', () => {
  const result = buildChatGptEditorialPrompt({ blogName: 'Smart Travel Finance', dateMode: 'unexpected', contentType: 'script', extraInstructions: '<bad>' });
  assert.equal(result.selections.date_mode, 'today');
  assert.equal(result.selections.content_type, 'news');
  assert.match(result.prompt_for_chatgpt, /Additional user instructions: <bad>/);
});

test('requires a selected Blogger for research prompts', () => {
  assert.throws(() => buildChatGptEditorialPrompt({}), /blog_selection_required/);
});


test('supports an inclusive and validated research date range', () => {
  const result = buildChatGptEditorialPrompt({
    blogName: 'Stateside Money', dateMode: 'range',
    dateStart: '2026-12-01', dateEnd: '2026-12-11', language: 'English',
    category: 'Technology', contentType: 'news', market: 'United States'
  });
  assert.equal(result.selections.date_start, '2026-12-01');
  assert.equal(result.selections.date_end, '2026-12-11');
  assert.match(result.prompt_for_chatgpt, /from 2026-12-01 through 2026-12-11 inclusive/);
});

test('rejects missing, impossible, and reversed research date ranges', () => {
  assert.throws(() => buildChatGptEditorialPrompt({ blogName: 'Stateside Money', dateMode: 'range', dateStart: '', dateEnd: '2026-12-11' }), /date_range_required/);
  assert.throws(() => buildChatGptEditorialPrompt({ blogName: 'Stateside Money', dateMode: 'range', dateStart: '2026-02-31', dateEnd: '2026-03-01' }), /date_range_required/);
  assert.throws(() => buildChatGptEditorialPrompt({ blogName: 'Stateside Money', dateMode: 'range', dateStart: '2026-12-12', dateEnd: '2026-12-11' }), /date_range_required/);
});
