import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOnPageSeo } from '../src/on-page-audit.js';

test('flags empty titles and empty content', () => {
  const report = analyzeOnPageSeo([{ id: 1, content_type: 'article', title: '', url: 'https://example.com/a', content_html: '', content_text: '' }], 'https://example.com');
  assert.equal(report.checked, 1);
  assert.deepEqual(report.results[0].issues.map(issue => issue.code), ['missing_title', 'empty_content']);
});

test('flags missing image alt and missing contextual internal links in articles', () => {
  const body = '<p>' + 'Useful content for readers. '.repeat(40) + '</p><img src="hero.jpg"><a href="https://other.example/story">External</a>';
  const report = analyzeOnPageSeo([{ id: 2, content_type: 'article', title: 'A sufficiently descriptive article title', url: 'https://example.com/article', content_html: body, content_text: 'Useful content for readers. '.repeat(40) }], 'https://example.com');
  assert.ok(report.results[0].issues.some(issue => issue.code === 'images_missing_alt'));
  assert.ok(report.results[0].issues.some(issue => issue.code === 'no_internal_links'));
});

test('does not flag an intentionally empty alt attribute or data-alt as an alt attribute', () => {
  const html = '<img src="decorative.png" alt=""><img src="missing.png" data-alt="not the alt attribute">';
  const report = analyzeOnPageSeo([{ id: 3, content_type: 'article', title: 'A sufficiently descriptive article title', content_text: 'Useful content '.repeat(30), content_html: html }], 'https://example.com');
  const issue = report.results[0].issues.find(item => item.code === 'images_missing_alt');
  assert.match(issue.diagnosis, /^1 imagem/);
});

test('does not flag utility page titles, short contact pages, or static pages without body links', () => {
  const items = [
    { id: 4, content_type: 'page', title: 'Terms of Use', content_text: 'Legal information '.repeat(20), content_html: '' },
    { id: 5, content_type: 'page', title: 'Privacy Policy', content_text: 'Legal information '.repeat(20), content_html: '' },
    { id: 6, content_type: 'page', title: 'Contact', content_text: 'Contact information for readers.', content_html: '' },
    { id: 7, content_type: 'page', title: 'About Us', content_text: 'About our publication '.repeat(20), content_html: '' }
  ];
  const report = analyzeOnPageSeo(items, 'https://example.com');
  assert.ok(report.results.every(item => !item.issues.some(issue => ['short_title','short_content_review','no_internal_links'].includes(issue.code))));
});

test('uses a conservative title-length review threshold', () => {
  const shortButClear = analyzeOnPageSeo([{ id: 8, content_type: 'article', title: 'Flight booking strategy for families', content_text: 'Useful content '.repeat(30), content_html: '<a href="/related">Related</a>' }], 'https://example.com');
  assert.ok(!shortButClear.results[0].issues.some(issue => issue.code === 'long_title'));
  const veryLong = analyzeOnPageSeo([{ id: 9, content_type: 'article', title: 'This is an unusually long editorial headline that keeps adding details and context well beyond what a reader needs in a search result or article listing', content_text: 'Useful content '.repeat(30), content_html: '<a href="/related">Related</a>' }], 'https://example.com');
  assert.ok(veryLong.results[0].issues.some(issue => issue.code === 'long_title'));
});

test('detects duplicate titles and counts articles and pages', () => {
  const items = [
    { id: 10, content_type: 'article', title: 'Same descriptive title', content_text: 'Some text', content_html: '' },
    { id: 11, content_type: 'page', title: 'Same descriptive title', content_text: 'Some text', content_html: '' }
  ];
  const report = analyzeOnPageSeo(items, 'https://example.com');
  assert.equal(report.articles, 1);
  assert.equal(report.pages, 1);
  assert.ok(report.results.every(item => item.issues.some(issue => issue.code === 'duplicate_title')));
});

test('does not flag short-content threshold as a Google requirement', () => {
  const report = analyzeOnPageSeo([{ id: 12, content_type: 'article', title: 'A sufficiently descriptive title', content_text: 'A small amount of useful content.', content_html: '' }], 'https://example.com');
  const issue = report.results[0].issues.find(item => item.code === 'short_content_review');
  assert.match(issue.recommendation, /não é uma exigência do Google/i);
});


test('detects structural HTML, truncated scripts, and invalid JSON-LD', () => {
  const html = '<div><h1>Main title</h1><h3>Skipped level</h3><script>const broken = true;<script type="application/ld+json">{ invalid json }</script><a>Missing destination</a><script>broken');
  const report = analyzeOnPageSeo([{
    id: 13,
    content_type: 'article',
    title: 'A sufficiently descriptive technical article title',
    content_text: 'Useful content '.repeat(30),
    content_html: html
  }], 'https://example.com');
  const codes = report.results[0].issues.map(issue => issue.code);
  assert.ok(codes.includes('heading_hierarchy'));
  assert.ok(codes.includes('possibly_truncated_script'));
  assert.ok(codes.includes('invalid_json_ld'));
  assert.ok(codes.includes('anchor_without_href'));
});

test('does not infer a missing H1 when the synchronized HTML is empty', () => {
  const report = analyzeOnPageSeo([{
    id: 14, content_type: 'article', title: '', content_text: '', content_html: ''
  }], 'https://example.com');
  assert.deepEqual(report.results[0].issues.map(issue => issue.code), ['missing_title', 'empty_content']);
});
