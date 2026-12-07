import { sha256 } from './security.js';

export const PROPOSAL_BACKUP_INTEGRITY_MIGRATION = '013_proposal_backup_integrity.sql';

export function hashBackupHtml(value) {
  if (typeof value !== 'string') throw new TypeError('Backup HTML must be a string.');
  return sha256(value);
}

export function verifyProposalBackupIntegrity({
  previousHtml, proposedHtml, previousHtmlSha256, proposedHtmlSha256, integrityVersion
}) {
  if (integrityVersion !== 1 ||
      typeof previousHtml !== 'string' || typeof proposedHtml !== 'string' ||
      typeof previousHtmlSha256 !== 'string' || typeof proposedHtmlSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(previousHtmlSha256) ||
      !/^[a-f0-9]{64}$/.test(proposedHtmlSha256)) {
    return { valid: false, reason: 'integrity_unverified', previousHash: null, proposedHash: null };
  }
  const previousHash = hashBackupHtml(previousHtml);
  const proposedHash = hashBackupHtml(proposedHtml);
  const valid = previousHash === previousHtmlSha256 && proposedHash === proposedHtmlSha256;
  return { valid, reason: valid ? null : 'integrity_mismatch', previousHash, proposedHash };
}

export async function proposalBackupIntegritySchemaReady(query) {
  const result = await query(
    'SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename=$1) AS ready',
    [PROPOSAL_BACKUP_INTEGRITY_MIGRATION]
  );
  return result.rows[0]?.ready === true;
}
