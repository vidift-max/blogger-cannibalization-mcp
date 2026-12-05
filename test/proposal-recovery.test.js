import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyInterruptedProposal } from '../src/proposal-recovery.js';

const base = '2026-12-01T10:00:00.000Z';
const applied = '2026-12-01T10:05:00.000Z';
const restored = '2026-12-01T10:10:00.000Z';

test('interrupted apply is finalized only when Blogger contains the exact proposed HTML and a newer version', () => {
  assert.deepEqual(classifyInterruptedProposal({ operation: 'applying', liveContent: '<p>new</p>', liveUpdatedAt: applied, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', baseUpdatedAt: base }), { outcome: 'applied', updatedAt: applied });
});

test('interrupted apply returns to pending only when the exact base content and version remain live', () => {
  assert.deepEqual(classifyInterruptedProposal({ operation: 'applying', liveContent: '<p>old</p>', liveUpdatedAt: base, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', baseUpdatedAt: base }), { outcome: 'pending', reason: 'remote_write_not_observed' });
});

test('interrupted restore is finalized only when original HTML is live at a newer version', () => {
  assert.deepEqual(classifyInterruptedProposal({ operation: 'restoring', liveContent: '<p>old</p>', liveUpdatedAt: restored, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', appliedVersionUpdatedAt: applied }), { outcome: 'restored', updatedAt: restored });
});

test('interrupted restore returns to applied only when the exact applied version remains live', () => {
  assert.deepEqual(classifyInterruptedProposal({ operation: 'restoring', liveContent: '<p>new</p>', liveUpdatedAt: applied, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', appliedVersionUpdatedAt: applied }), { outcome: 'applied', reason: 'restore_write_not_observed' });
});

test('divergent content or missing timestamps always require manual conflict handling', () => {
  for (const input of [
    { operation: 'applying', liveContent: '<p>someone else</p>', liveUpdatedAt: restored, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', baseUpdatedAt: base },
    { operation: 'restoring', liveContent: '<p>someone else</p>', liveUpdatedAt: restored, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', appliedVersionUpdatedAt: applied },
    { operation: 'applying', liveContent: '<p>new</p>', liveUpdatedAt: null, previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', baseUpdatedAt: base }
  ]) assert.equal(classifyInterruptedProposal(input).outcome, 'conflict');
});

test('recovery never treats an older remote timestamp as proof that a write completed', () => {
  const older = '2026-12-01T09:55:00.000Z';
  assert.equal(classifyInterruptedProposal({
    operation: 'applying', liveContent: '<p>new</p>', liveUpdatedAt: older,
    previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', baseUpdatedAt: base
  }).outcome, 'conflict');
  assert.equal(classifyInterruptedProposal({
    operation: 'restoring', liveContent: '<p>old</p>', liveUpdatedAt: older,
    previousHtml: '<p>old</p>', proposedHtml: '<p>new</p>', appliedVersionUpdatedAt: applied
  }).outcome, 'conflict');
});
