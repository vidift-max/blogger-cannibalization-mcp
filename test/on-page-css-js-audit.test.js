import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOnPageSeo } from '../src/on-page-audit.js';

const audit = content_html => analyzeOnPageSeo([{
  id: 1, content_type: 'article', title: 'A sufficiently descriptive article title',
  url: 'https://example.com/article', content_html, content_text: 'Useful article content '.repeat(30)
}], 'https://example.com').results[0].issues;

test('flags an unclosed inline style block as a source-level CSS issue', () => {
  const issues = audit('<style>.card { color: red;');
  assert.ok(issues.some(issue => issue.code === 'possibly_truncated_style'));
});

test('flags unbalanced braces inside a closed inline CSS block', () => {
  const issues = audit('<style>.card { color: red;</style>');
  assert.ok(issues.some(issue => issue.code === 'css_unbalanced_braces'));
});

test('does not flag balanced CSS braces or comment braces', () => {
  const issues = audit('<style>/* { ignored } */ .card { color: red; }</style>');
  assert.ok(!issues.some(issue => issue.code === 'css_unbalanced_braces'));
});

test('continues to flag an unclosed JavaScript script block', () => {
  const issues = audit('<script>const value = 1;');
  assert.ok(issues.some(issue => issue.code === 'possibly_truncated_script'));
});

test('SEO findings include bounded HTML evidence for image and script diagnostics', () => {
  const imageIssues = audit('<img src="hero.jpg">').filter(issue => issue.code === 'images_missing_alt');
  assert.ok(imageIssues[0]?.evidence?.[0]?.snippet.includes('<img'));
  assert.ok(imageIssues[0].evidence[0].snippet.length <= 500);
  const scriptIssues = audit('<script>const value = 1;').filter(issue => issue.code === 'possibly_truncated_script');
  assert.ok(scriptIssues[0]?.evidence?.[0]?.snippet.includes('<script'));
});
