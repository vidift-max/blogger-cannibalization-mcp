import test from 'node:test';
import assert from 'node:assert/strict';
import {
  proposeFigureCaptionAlt,
  proposeExternalLinkNoopener,
  proposeImageDecodingAsync,
  proposeArticleCorrections
} from '../src/automatic-correction-rules.js';

test('proposes alt from a single figure caption without publishing', () => {
  const html = '<figure><img src="chart.png"><figcaption>Monthly revenue by region</figcaption></figure>';
  const result = proposeFigureCaptionAlt(html);
  assert.equal(result.changed, true);
  assert.equal(result.changes, 1);
  assert.match(result.html, /alt="Monthly revenue by region"/);
  assert.equal(result.requiresReview, true);
  assert.equal(result.published, false);
});

test('escapes caption text before placing it in an HTML attribute', () => {
  const result = proposeFigureCaptionAlt('<figure><img src="x"><figcaption>Revenue &amp; growth "2026"</figcaption></figure>');
  assert.match(result.html, /alt="Revenue &amp; growth &quot;2026&quot;"/);
});

test('does not overwrite existing alt, including intentionally empty alt', () => {
  const html = '<figure><img src="a" alt=""><figcaption>Decorative separator</figcaption></figure>';
  const result = proposeFigureCaptionAlt(html);
  assert.equal(result.changed, false);
  assert.equal(result.html, html);
});

test('skips ambiguous figures with multiple images or captions', () => {
  const html = '<figure><img src="a"><img src="b"><figcaption>Comparison</figcaption></figure>';
  const result = proposeFigureCaptionAlt(html);
  assert.equal(result.changed, false);
  assert.equal(result.reason, 'no_unambiguous_figure_caption');
});

test('does not rewrite figure-like markup inside comments, scripts, or styles', () => {
  const embedded = '<figure><img src="fake.png"><figcaption>Fake caption</figcaption></figure>';
  const html = '<script>const template = ' + JSON.stringify(embedded) + ';</script>' +
    '<!-- ' + embedded + ' -->' +
    '<style>.x::after{content:' + JSON.stringify(embedded) + ';}</style>' +
    '<figure><img src="real.png"><figcaption>Real caption</figcaption></figure>';
  const result = proposeFigureCaptionAlt(html);
  assert.equal(result.changed, true);
  assert.equal(result.changes, 1);
  assert.ok(result.html.includes('<script>const template = ' + JSON.stringify(embedded) + ';</script>'));
  assert.ok(result.html.includes('<!-- ' + embedded + ' -->'));
  assert.ok(result.html.includes('<style>.x::after{content:' + JSON.stringify(embedded) + ';}</style>'));
  assert.match(result.html, /<img src="real\.png" alt="Real caption">/);
});

test('skips empty, missing, and overlong captions', () => {
  for (const caption of ['', '<strong></strong>', 'x'.repeat(181)]) {
    const html = '<figure><img src="a"><figcaption>' + caption + '</figcaption></figure>';
    assert.equal(proposeFigureCaptionAlt(html).changed, false);
  }
});

test('rejects invalid or oversized HTML', () => {
  assert.equal(proposeFigureCaptionAlt(null).reason, 'invalid_html');
  assert.equal(proposeFigureCaptionAlt('x'.repeat(1000001)).changed, false);
});

test('adds noopener to external HTTP links opening a new tab', () => {
  const html = '<a href="https://example.com" target="_blank">Open</a>';
  const result = proposeExternalLinkNoopener(html);
  assert.equal(result.changed, true);
  assert.equal(result.changes, 1);
  assert.match(result.html, /target="_blank" rel="noopener"/);
  assert.equal(result.published, false);
});

test('preserves existing rel tokens and avoids duplicate noopener', () => {
  const html = '<a href="https://example.com" target="_blank" rel="nofollow sponsored">Open</a>';
  const result = proposeExternalLinkNoopener(html);
  assert.match(result.html, /rel="nofollow sponsored noopener"/);
  assert.equal(proposeExternalLinkNoopener(result.html).changed, false);
});

test('does not alter internal, non-HTTP, or same-tab links', () => {
  const html = '<a href="/about" target="_blank">Internal</a><a href="https://example.com">Same tab</a><a href="mailto:a@example.com" target="_blank">Mail</a>';
  const result = proposeExternalLinkNoopener(html);
  assert.equal(result.changed, false);
  assert.equal(result.html, html);
});

test('does not alter links inside comments, scripts, or styles', () => {
  const html = '<!-- <a href="https://example.com" target="_blank">x</a> --><script>const x = \'<a href="https://example.com" target="_blank">\';</script><style>.x{content:"<a href=https://example.com target=_blank>"}</style>';
  const result = proposeExternalLinkNoopener(html);
  assert.equal(result.changed, false);
  assert.equal(result.html, html);
});

test('combined generator returns one review-only proposal for matching rules', () => {
  const html = '<figure><img src="x"><figcaption>Monthly sales chart</figcaption></figure><a href="https://example.com" target="_blank">Source</a>';
  const result = proposeArticleCorrections(html);
  assert.equal(result.changed, true);
  assert.equal(result.changes, 3);
  assert.equal(result.rules.length, 3);
  assert.equal(result.requiresReview, true);
  assert.equal(result.published, false);
});

test('diagnostics explain each conservative rule when nothing matches', async () => {
  const { inspectAutomaticCorrectionCandidates } = await import('../src/automatic-correction-rules.js');
  const html = '<h1>International Bank Comparison Tool</h1><p>Compare accounts.</p>';
  const report = inspectAutomaticCorrectionCandidates(html);
  assert.equal(report.valid, true);
  assert.equal(report.totalMatches, 0);
  assert.deepEqual(report.diagnostics.map(item => item.status), ['no_match', 'no_match', 'no_match']);
  assert.match(report.diagnostics[0].message, /uma imagem/);
  assert.match(report.diagnostics[1].message, /decodificação/);
  assert.match(report.diagnostics[2].message, /target="_blank"/);
});

test('diagnostics report matches without mutating the supplied HTML', async () => {
  const { inspectAutomaticCorrectionCandidates } = await import('../src/automatic-correction-rules.js');
  const html = '<figure><img src="x"><figcaption>Monthly chart</figcaption></figure><a href="https://example.com" target="_blank">Source</a>';
  const report = inspectAutomaticCorrectionCandidates(html);
  assert.equal(report.totalMatches, 3);
  assert.deepEqual(report.diagnostics.map(item => item.status), ['match', 'match', 'match']);
  assert.equal(report.diagnostics[0].matches, 1);
  assert.equal(report.diagnostics[1].matches, 1);
  assert.equal(report.diagnostics[2].matches, 1);
  assert.equal(html.includes('alt='), false);
  assert.equal(html.includes('rel='), false);
});

test('diagnostics block invalid and oversized input', async () => {
  const { inspectAutomaticCorrectionCandidates } = await import('../src/automatic-correction-rules.js');
  assert.equal(inspectAutomaticCorrectionCandidates('').valid, false);
  assert.equal(inspectAutomaticCorrectionCandidates('x'.repeat(1000001)).diagnostics[0].status, 'blocked');
});

test('adds async decoding only to safe images and preserves existing/high-priority settings',()=>{
 const html = "<img src=\"a.png\"><img src=\"b.png\" decoding=\"sync\"><img src=\"hero.png\" fetchpriority=\"high\"><script>const x=\"<img src=\\\"fake.png\\\">\";</script><!-- <img src=\"comment.png\"> -->";
 const result=proposeImageDecodingAsync(html);
 assert.equal(result.changed,true);
 assert.equal(result.changes,1);
 assert.ok(result.html.includes('<img src="a.png" decoding="async">'));
 assert.ok(result.html.includes('<img src="b.png" decoding="sync">'));
 assert.ok(result.html.includes('<img src="hero.png" fetchpriority="high">'));
 assert.ok(result.html.includes('<script>const x="<img src=\\"fake.png\\">";</script>'));
 assert.ok(result.html.includes('<!-- <img src="comment.png"> -->'));
 assert.equal(result.requiresReview,true);
 assert.equal(result.published,false);
});
