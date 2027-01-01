import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatGptEditorialPrompt } from './chatgpt-editorial.js';

test('ChatGPT research prompt includes saved architecture and actual image generation instructions', () => {
  const result = buildChatGptEditorialPrompt({
    blogName: 'Example Finance',
    blogUrl: 'https://example.org',
    topic: 'Economic indicators',
    imagePlan: 'hero-inline',
    architectureVersion: '7',
    architectureOutline: '<article>\r\n  <section class="trend-chart">\r\n</section>',
    architectureInventory: { has_trend: true, has_timeline: true, image_slots: [{ role: 'hero' }, { role: 'inline' }] }
  });
  assert.equal(result.selections.image_plan, 'hero-inline');
  assert.equal(result.selections.architecture_version, '7');
  assert.match(result.prompt_for_chatgpt, /SAVED HTML ARCHITECTURE OUTLINE/);
  assert.match(result.prompt_for_chatgpt, /DETECTED ARCHITECTURE INVENTORY/);
  assert.match(result.prompt_for_chatgpt, /use the available image-generation tool to create the actual original image file/);
  assert.match(result.prompt_for_chatgpt, /one Hero image and one distinct contextual inline image/);
  assert.match(result.prompt_for_chatgpt, /section_id/);
  assert.doesNotMatch(result.prompt_for_chatgpt, /\r/);
});

test('ChatGPT prompt defaults to a single Hero image when no second image is selected', () => {
  const result = buildChatGptEditorialPrompt({ blogName: 'Example Finance', blogUrl: 'https://example.org' });
  assert.equal(result.selections.image_plan, 'hero');
  assert.match(result.prompt_for_chatgpt, /create exactly one Hero image/);
});
