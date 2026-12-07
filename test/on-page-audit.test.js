import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOnPageSeo } from '../src/on-page-audit.js';

test('flags empty titles and empty content', () => {
  const report = analyzeOnPageSeo([{ id: 1, content_type: 'article', title: '', url: 'https://example.com/a', content_html: '', content_text: '' }], 'https://example.com');
  assert.equal(report.checked, 1);
  assert.deepEqual(report.results[0].issues.map(issue => issue.code), ['missing_title', 'empty_content']);
});

test('flags missing image alt and missing contextual internal links', () => {
  const body = '<p>' + 'Useful content for readers. '.repeat(40) + '</p><img src="hero.jpg"><a href="https://other.example/story">External</a>';
  const report = analyzeOnPageSeo([{ id: 2, content_type: 'page', title: 'A sufficiently descriptive page title', url: 'https://example.com/page', content_html: body, content_text: 'Useful content for readers. '.repeat(40) }], 'https://example.com');
  assert.ok(report.results[0].issues.some(issue => issue.code === 'images_missing_alt'));
  assert.ok(report.results[0].issues.some(issue => issue.code === 'no_internal_links'));
});

test('detects duplicate titles and counts articles and pages', () => {
  const items = [
    { id: 1, content_type: 'article', title: 'Same descriptive title', content_text: 'Some text', content_html: '' },
    { id: 2, content_type: 'page', title: 'Same descriptive title', content_text: 'Some text', content_html: '' }
  ];
  const report = analyzeOnPageSeo(items, 'https://example.com');
  assert.equal(report.articles, 1);
  assert.equal(report.pages, 1);
  assert.ok(report.results.every(item => item.issues.some(issue => issue.code === 'duplicate_title')));
});

test('does not flag short-content threshold as a Google requirement', () => {
  const report = analyzeOnPageSeo([{ id: 3, content_type: 'article', title: 'A sufficiently descriptive title', content_text: 'A small amount of useful content.', content_html: '' }], 'https://example.com');
  const issue = report.results[0].issues.find(item => item.code === 'short_content_review');
  assert.match(issue.recommendation, /não é uma exigência do Google/i);
});
