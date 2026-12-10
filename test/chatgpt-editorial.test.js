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


test('manual catalog mode embeds a tenant-owned snapshot and does not require MCP', () => {
  const result = buildChatGptEditorialPrompt({
    accessMode: 'manual',
    topic: 'Consumer credit',
    targetBlog: 'Stateside Money',
    outputType: 'article',
    catalogContext: {
      snapshot_at: '2026-12-10T12:00:00.000Z',
      total_blogs: 2,
      total_documents: 149,
      blogs: [{ name: 'Stateside Money', url: 'https://statesidemoney.com', related_documents: 3 }],
      relevant_documents: [{ blog_name: 'Stateside Money', type: 'article', title: 'Existing credit guide', url: 'https://statesidemoney.com/existing', excerpt: 'Existing topic excerpt.' }],
      cannibalization_findings: [],
      occupied_topics: ['consumer credit']
    }
  });
  assert.equal(result.selections.catalog_access_mode, 'manual');
  assert.match(result.prompt_for_chatgpt, /MANUAL SNAPSHOT/);
  assert.match(result.prompt_for_chatgpt, /Existing credit guide/);
  assert.match(result.prompt_for_chatgpt, /2026-12-10T12:00:00.000Z/);
  assert.doesNotMatch(result.prompt_for_chatgpt, /REQUIRED FIRST ACTION.*get_editorial_brief/);
});

test('manual catalog mode rejects a missing or oversized snapshot', () => {
  assert.throws(() => buildChatGptEditorialPrompt({ accessMode: 'manual' }), /catalog_context_required/);
  assert.throws(() => buildChatGptEditorialPrompt({
    accessMode: 'manual',
    catalogContext: {
      total_blogs: 1,
      blogs: [{ name: 'Blog', url: 'https://example.com' }],
      relevant_documents: Array.from({ length: 40 }, () => ({ title: 'x'.repeat(300), url: 'https://example.com/' + 'x'.repeat(900), excerpt: 'y'.repeat(500) }))
    }
  }), /catalog_context_too_large/);
});


test('page destination asks for evergreen reference-page concepts rather than news stories', () => {
  const result = buildChatGptEditorialPrompt({
    topic: 'How U.S. credit scores work',
    outputType: 'page',
    accessMode: 'manual',
    catalogContext: {
      total_blogs: 1,
      blogs: [{ blog_name: 'Example', blog_url: 'https://example.com' }],
      relevant_documents: [],
      cannibalization_findings: [],
      occupied_topics: []
    }
  });
  assert.match(result.prompt_for_chatgpt, /durable reference-page opportunities/);
  assert.match(result.prompt_for_chatgpt, /3 to 5 differentiated page concepts/);
  assert.doesNotMatch(result.prompt_for_chatgpt, /Return 5 to 10 differentiated candidate stories/);
});
