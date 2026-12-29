import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeLayoutObservation, layoutObservationLimits } from '../src/layout-companion-observation.js';

function sample(overrides = {}) {
  return {
    format: 'blogger-layout-dom-inventory',
    version: 1,
    inspectedAt: '2026-12-29T12:00:00.000Z',
    page: { origin: 'https://www.blogger.com', path: '/blog/layout/[blog-id-redacted]' },
    counts: { totalMatched: 2, included: 2, truncated: false },
    nodes: [
      { index: 0, tag: 'h2', id: 'private-blog-id', classes: ['layout-card'], role: 'heading',
        ariaLabel: '', title: '', expanded: null, text: 'Cabeçalho', iframeTitle: '' },
      { index: 1, tag: 'button', classes: ['gadget-control'], role: 'button',
        ariaLabel: 'Editar gadget', title: '', expanded: 'false', text: 'Editar', iframeTitle: '' }
    ],
    ...overrides
  };
}

test('reduces a DOM inventory to the documented read-only observation contract', () => {
  const result = sanitizeLayoutObservation(sample());
  assert.equal(result.format, 'blogger-layout-dom-observation');
  assert.equal(result.page.path, '/blog/layout/[blog-id-redacted]');
  assert.equal('id' in result.nodes[0], false);
  assert.equal(result.nodes[1].text, 'Editar');
});

test('rejects origins outside the official Blogger host', () => {
  const value = sample();
  value.page.origin = 'https://attacker.example';
  assert.throws(() => sanitizeLayoutObservation(value), /origem/);
});

test('rejects unredacted or unexpected layout paths', () => {
  const value = sample();
  value.page.path = '/blog/layout/123456';
  assert.throws(() => sanitizeLayoutObservation(value), /caminho/);
});

test('removes email addresses and account/session-like class names', () => {
  const value = sample();
  value.nodes[0].text = 'Contato pessoa@example.com';
  value.nodes[0].classes = ['layout-card', 'account-menu', 'session-token'];
  const result = sanitizeLayoutObservation(value);
  assert.equal(result.nodes[0].text.includes('@'), false);
  assert.deepEqual(result.nodes[0].classes, ['layout-card']);
});

test('rejects duplicate indices and unsupported element types', () => {
  const duplicate = sample();
  duplicate.nodes[1].index = 0;
  assert.throws(() => sanitizeLayoutObservation(duplicate), /duplicado/);
  const unsupported = sample();
  unsupported.nodes[0].tag = 'input';
  assert.throws(() => sanitizeLayoutObservation(unsupported), /Tipo de elemento/);
});

test('caps element count and validates counters', () => {
  const tooMany = sample({ nodes: Array.from({ length: layoutObservationLimits.maxNodes + 1 }, (_, index) => ({
    index, tag: 'div'
  })) });
  tooMany.counts = { totalMatched: tooMany.nodes.length, included: tooMany.nodes.length, truncated: false };
  assert.throws(() => sanitizeLayoutObservation(tooMany), /limite de elementos/);
  const badCount = sample();
  badCount.counts.included = 1;
  assert.throws(() => sanitizeLayoutObservation(badCount), /Contadores/);
});

test('does not retain arbitrary properties or raw element IDs', () => {
  const value = sample();
  value.nodes[0].secret = 'should not persist';
  const result = sanitizeLayoutObservation(value);
  assert.equal(JSON.stringify(result).includes('should not persist'), false);
  assert.equal(JSON.stringify(result).includes('private-blog-id'), false);
});
