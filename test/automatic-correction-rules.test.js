import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeFigureCaptionAlt } from '../src/automatic-correction-rules.js';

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
