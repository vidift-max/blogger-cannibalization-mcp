import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProposalRemoteContent,
  hashProposalHtml,
  proposalResolutionOutcome
} from '../src/proposal-reconciliation.js';

test('hashes identical HTML deterministically without returning source content', () => {
  assert.equal(hashProposalHtml('<p>Original</p>'), hashProposalHtml('<p>Original</p>'));
  assert.notEqual(hashProposalHtml('<p>Original</p>'), hashProposalHtml('<p>Changed</p>'));
});

test('identifies remote content matching the proposed version', () => {
  const result = classifyProposalRemoteContent({
    remoteHtml: '<p>Corrected</p>',
    previousHtml: '<p>Original</p>',
    proposedHtml: '<p>Corrected</p>'
  });
  assert.equal(result.classification, 'remote_matches_proposed');
  assert.equal(result.matchesProposed, true);
  assert.equal(result.matchesPrevious, false);
});

test('identifies remote content matching the original version', () => {
  const result = classifyProposalRemoteContent({
    remoteHtml: '<p>Original</p>',
    previousHtml: '<p>Original</p>',
    proposedHtml: '<p>Corrected</p>'
  });
  assert.equal(result.classification, 'remote_matches_previous');
});

test('flags remote content that matches neither stored version', () => {
  const result = classifyProposalRemoteContent({
    remoteHtml: '<p>Edited elsewhere</p>',
    previousHtml: '<p>Original</p>',
    proposedHtml: '<p>Corrected</p>'
  });
  assert.equal(result.classification, 'remote_differs_from_both');
});

test('reports both matches when original and proposed HTML are identical', () => {
  const result = classifyProposalRemoteContent({
    remoteHtml: '<p>Same</p>',
    previousHtml: '<p>Same</p>',
    proposedHtml: '<p>Same</p>'
  });
  assert.equal(result.classification, 'remote_matches_both');
  assert.equal(result.matchesPrevious, true);
  assert.equal(result.matchesProposed, true);
});

test('maps unambiguous applying reconciliations to applied or pending', () => {
  assert.equal(proposalResolutionOutcome('applying', 'remote_matches_proposed'), 'applied');
  assert.equal(proposalResolutionOutcome('applying', 'remote_matches_previous'), 'pending');
});

test('maps unambiguous restoring reconciliations to restored or applied', () => {
  assert.equal(proposalResolutionOutcome('restoring', 'remote_matches_previous'), 'restored');
  assert.equal(proposalResolutionOutcome('restoring', 'remote_matches_proposed'), 'applied');
});

test('refuses ambiguous or changed remote content classifications', () => {
  for (const status of ['applying', 'restoring']) {
    assert.equal(proposalResolutionOutcome(status, 'remote_matches_both'), null);
    assert.equal(proposalResolutionOutcome(status, 'remote_differs_from_both'), null);
  }
  assert.equal(proposalResolutionOutcome('pending', 'remote_matches_proposed'), null);
  assert.equal(proposalResolutionOutcome('restored', 'remote_matches_previous'), null);
});


test('fails closed when any remote or stored snapshot is missing or malformed', () => {
  const valid = {
    remoteHtml: '<p>Remote</p>',
    previousHtml: '<p>Original</p>',
    proposedHtml: '<p>Corrected</p>'
  };
  for (const key of Object.keys(valid)) {
    for (const invalid of [null, undefined, 42, {}]) {
      const result = classifyProposalRemoteContent({ ...valid, [key]: invalid });
      assert.equal(result.classification, 'snapshot_unavailable');
      assert.equal(result.remoteHash, null);
      assert.equal(result.previousHash, null);
      assert.equal(result.proposedHash, null);
      assert.equal(result.matchesPrevious, false);
      assert.equal(result.matchesProposed, false);
    }
  }
});

test('does not treat an empty remote value as a valid empty backup match', () => {
  const result = classifyProposalRemoteContent({
    remoteHtml: '',
    previousHtml: null,
    proposedHtml: ''
  });
  assert.equal(result.classification, 'snapshot_unavailable');
  assert.equal(proposalResolutionOutcome('applying', result.classification), null);
  assert.equal(proposalResolutionOutcome('restoring', result.classification), null);
});


test('proposal reconciliation refuses legacy or corrupted stored snapshots', async () => {
  const { verifyProposalBackupIntegrity, hashBackupHtml } = await import('../src/proposal-backup-integrity.js');
  const original = '<p>Original</p>';
  const proposed = '<p>Corrected</p>';
  const stored = {
    previousHtml: original,
    proposedHtml: proposed,
    previousHtmlSha256: hashBackupHtml(original),
    proposedHtmlSha256: hashBackupHtml(proposed),
    integrityVersion: 1
  };
  assert.equal(verifyProposalBackupIntegrity(stored).valid, true);
  assert.equal(verifyProposalBackupIntegrity({ ...stored, proposedHtml: '<p>Changed</p>' }).valid, false);
  assert.equal(verifyProposalBackupIntegrity({ ...stored, integrityVersion: 0 }).reason, 'integrity_unverified');
});
