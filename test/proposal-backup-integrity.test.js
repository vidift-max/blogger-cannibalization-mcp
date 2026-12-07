import test from 'node:test';
import assert from 'node:assert/strict';
import { hashBackupHtml, verifyProposalBackupIntegrity } from '../src/proposal-backup-integrity.js';

const previousHtml = '<p>Original</p>';
const proposedHtml = '<p>Corrected</p>';
const validSnapshot = {
  previousHtml,
  proposedHtml,
  previousHtmlSha256: hashBackupHtml(previousHtml),
  proposedHtmlSha256: hashBackupHtml(proposedHtml),
  integrityVersion: 1
};

test('records deterministic SHA-256 fingerprints for both backup snapshots', () => {
  assert.match(validSnapshot.previousHtmlSha256, /^[a-f0-9]{64}$/);
  assert.match(validSnapshot.proposedHtmlSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyProposalBackupIntegrity(validSnapshot).valid, true);
});

test('rejects legacy backups that have no historical integrity fingerprint', () => {
  const result = verifyProposalBackupIntegrity({
    previousHtml, proposedHtml, previousHtmlSha256: null, proposedHtmlSha256: null, integrityVersion: 0
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'integrity_unverified');
});

test('detects corruption of the original backup snapshot', () => {
  const result = verifyProposalBackupIntegrity({ ...validSnapshot, previousHtml: '<p>Corrupted original</p>' });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'integrity_mismatch');
});

test('detects corruption of the proposed backup snapshot', () => {
  const result = verifyProposalBackupIntegrity({ ...validSnapshot, proposedHtml: '<p>Corrupted proposal</p>' });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'integrity_mismatch');
});

test('fails closed for malformed hashes, versions, and missing HTML', () => {
  for (const overrides of [
    { previousHtmlSha256: 'not-a-hash' }, { proposedHtmlSha256: null }, { integrityVersion: 0 },
    { previousHtml: null }, { proposedHtml: 123 }
  ]) assert.equal(verifyProposalBackupIntegrity({ ...validSnapshot, ...overrides }).valid, false);
});


test('verifies database rows using PostgreSQL snake_case column names', () => {
  const row = {
    previous_html: previousHtml,
    proposed_html: proposedHtml,
    previous_html_sha256: validSnapshot.previousHtmlSha256,
    proposed_html_sha256: validSnapshot.proposedHtmlSha256,
    integrity_version: 1
  };
  assert.equal(verifyProposalBackupIntegrity(row).valid, true);
});

test('creates persisted integrity fields for correction-batch proposals', async () => {
  const { createProposalBackupIntegrityFields } = await import('../src/proposal-backup-integrity.js');
  const fields = createProposalBackupIntegrityFields(previousHtml, proposedHtml);
  assert.equal(fields.previousHtmlSha256, hashBackupHtml(previousHtml));
  assert.equal(fields.proposedHtmlSha256, hashBackupHtml(proposedHtml));
  assert.equal(fields.integrityVersion, 1);
});
