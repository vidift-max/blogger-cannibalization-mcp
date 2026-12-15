import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPageSpeedHtmlPreview } from '../src/pagespeed-html-preview.js';

test('uses exact Lighthouse findings to create a local-only alt-text preview', () => {
  const html = '<article><figure><img src="https://example.com/photo.webp"><figcaption>Equipe reunida no escritório</figcaption></figure></article>';
  const result = buildPageSpeedHtmlPreview({
    report: { diagnostics: [{ id: 'image-alt', title: 'Image elements do not have alt attributes' }] },
    html
  });
  assert.equal(result.valid, true);
  assert.equal(result.changed, true);
  assert.match(result.html, /alt="Equipe reunida no escritório"/);
  assert.equal(result.candidates[0].transformerId, 'figure_caption_alt');
  assert.equal(result.persistedProposal, false);
  assert.equal(result.backupCreated, false);
  assert.equal(result.published, false);
  assert.equal(result.automaticExecutionAllowed, false);
});

test('uses exact Lighthouse findings to preview noopener without overwriting existing rel tokens', () => {
  const html = '<a href="https://example.com" target="_blank" rel="nofollow">External</a>';
  const result = buildPageSpeedHtmlPreview({
    report: { diagnostics: [{ id: 'external-anchors-use-rel-noopener' }] },
    html
  });
  assert.equal(result.changed, true);
  assert.match(result.html, /rel="nofollow noopener"/);
  assert.equal(result.candidates[0].transformerId, 'external_blank_noopener');
  assert.equal(result.published, false);
});

test('does not guess a transformer for unrelated PageSpeed findings', () => {
  const html = '<article><script src="/important-widget.js"></script><p>Content</p></article>';
  const result = buildPageSpeedHtmlPreview({
    report: { opportunities: [{ id: 'unused-javascript' }] },
    html
  });
  assert.equal(result.changed, false);
  assert.equal(result.html, html);
  assert.deepEqual(result.unmatchedFindings, [{ auditId: 'unused-javascript', reason: 'no_validated_transformer' }]);
  assert.equal(result.automaticExecutionAllowed, false);
});

test('deduplicates repeated audit IDs and rejects invalid HTML input', () => {
  const html = '<a href="https://example.com" target="_blank">External</a>';
  const result = buildPageSpeedHtmlPreview({
    report: { diagnostics: [{ id: 'external-anchors-use-rel-noopener' }, { id: 'external-anchors-use-rel-noopener' }] },
    html
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(buildPageSpeedHtmlPreview({ report: {}, html: '' }).reason, 'invalid_html');
});
