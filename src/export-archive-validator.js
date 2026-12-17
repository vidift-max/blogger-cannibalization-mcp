import { createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import yauzl from 'yauzl';
import { crc32 } from 'node:zlib';

const MAX_METADATA_BYTES = 8 * 1024 * 1024;
const MAX_JSONL_LINE_CHARS = 8 * 1024 * 1024;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

// Node's native zlib implementation calculates the standard ZIP CRC-32
// in optimized native code. The seed is the previous finalized CRC, allowing
// the checksum to be updated incrementally for each streamed chunk.
export function updateCrc32(crc, chunk) {
  return crc32(chunk, crc);
}

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, {
      lazyEntries: true,
      autoClose: false,
      validateEntrySizes: true
    }, (error, zipFile) => error ? reject(error) : resolve(zipFile));
  });
}

function assertSequenceState(sequence) {
  if (!sequence || typeof sequence.sequence_schema !== 'string' ||
      typeof sequence.sequence_name !== 'string' ||
      typeof sequence.table_schema !== 'string' ||
      typeof sequence.table_name !== 'string' ||
      typeof sequence.column_name !== 'string' ||
      typeof sequence.last_value !== 'string' ||
      !/^-?\d+$/.test(sequence.last_value) ||
      typeof sequence.is_called !== 'boolean' ||
      typeof sequence.captured_at !== 'string' ||
      Number.isNaN(Date.parse(sequence.captured_at))) {
    throw new Error('export_sequence_state_incomplete');
  }
}

function validateManifest(manifest) {
  if (manifest.format !== 'blogger-database-export' || manifest.version !== 1) {
    throw new Error('export_manifest_invalid');
  }
  if (!Array.isArray(manifest.tables) || !manifest.tables.length ||
      manifest.tables.some(table => typeof table !== 'string' || !/^[a-z][a-z0-9_]*$/.test(table)) ||
      new Set(manifest.tables).size !== manifest.tables.length) {
    throw new Error('export_manifest_tables_missing');
  }
  const excludedCredentialTables = [
    'oauth_tokens', 'user_sessions', 'schema_migrations',
    'editorial_mcp_access_tokens', 'editorial_mcp_refresh_tokens',
    'editorial_mcp_authorization_codes', 'editorial_mcp_authorization_requests',
    'editorial_mcp_clients', 'oauth_pending_states'
  ];
  if (excludedCredentialTables.some(name => manifest.tables.includes(name))) {
    throw new Error('export_contains_excluded_table');
  }
  if (manifest.export_scope !== undefined && manifest.export_scope !== 'authorized_user_application_data_only') {
    throw new Error('export_scope_invalid');
  }
  const source = manifest.source;
  if (!source || typeof source.database_name !== 'string' || !source.database_name ||
      typeof source.postgres_version !== 'string' || !source.postgres_version ||
      source.transaction_isolation !== 'repeatable read' ||
      source.transaction_read_only !== true || source.snapshot_consistency !== true) {
    throw new Error('export_source_snapshot_metadata_invalid');
  }
  if (manifest.sequence_state_is_transactional !== false ||
      !Array.isArray(manifest.sequence_state_fields) ||
      !manifest.sequence_state_fields.includes('last_value') ||
      !manifest.sequence_state_fields.includes('is_called') ||
      !Array.isArray(manifest.sequences) ||
      typeof manifest.sequences_capture_started_at !== 'string' ||
      typeof manifest.sequences_captured_at !== 'string' ||
      Number.isNaN(Date.parse(manifest.sequences_capture_started_at)) ||
      Number.isNaN(Date.parse(manifest.sequences_captured_at))) {
    throw new Error('export_sequence_manifest_invalid');
  }
  const sequenceKeys = new Set();
  for (const sequence of manifest.sequences) {
    assertSequenceState(sequence);
    const key = `${sequence.sequence_schema}.${sequence.sequence_name}`;
    if (sequenceKeys.has(key)) throw new Error('export_duplicate_sequence');
    sequenceKeys.add(key);
  }
}

function validateSchemaSnapshot(schemaSnapshot, manifest, columnsText) {
  if (!schemaSnapshot || schemaSnapshot.schema !== 'public' ||
      !Array.isArray(schemaSnapshot.tables) ||
      !Array.isArray(schemaSnapshot.columns) ||
      !Array.isArray(schemaSnapshot.constraints) ||
      !Array.isArray(schemaSnapshot.indexes) ||
      !Array.isArray(schemaSnapshot.triggers) ||
      !Array.isArray(schemaSnapshot.policies) ||
      !Array.isArray(schemaSnapshot.extensions) ||
      !Array.isArray(schemaSnapshot.sequences)) {
    throw new Error('export_schema_snapshot_invalid');
  }
  if (JSON.stringify(schemaSnapshot.columns) !== JSON.stringify(JSON.parse(columnsText))) {
    throw new Error('export_schema_columns_mismatch');
  }
  if (JSON.stringify(schemaSnapshot.sequences) !== JSON.stringify(manifest.sequences)) {
    throw new Error('export_schema_sequences_mismatch');
  }
  const snapshotSequenceIds = new Set(schemaSnapshot.sequences.map(
    sequence => `${sequence.sequence_schema}.${sequence.sequence_name}`
  ));
  for (const sequence of manifest.sequences) {
    if (!snapshotSequenceIds.has(`${sequence.sequence_schema}.${sequence.sequence_name}`)) {
      throw new Error('export_schema_sequence_missing');
    }
  }
  const tableNames = new Set(schemaSnapshot.tables.map(table => table.table_name));
  for (const table of manifest.tables) {
    if (!tableNames.has(table)) throw new Error(`export_schema_table_missing:${table}`);
  }
}

const EXPORT_PRIMARY_KEY_FIELDS = Object.freeze({
  editorial_blog_profiles: ['user_id', 'blog_id'],
  editorial_mcp_user_settings: ['user_id'],
  editorial_selected_blogs: ['user_id', 'blog_id'],
  indexing_recovery_settings: ['user_id', 'blog_id'],
  guided_layout_capture_runs: ['id'],
  guided_layout_capture_run_progress: ['user_id', 'blog_id', 'capture_run_id', 'mission_id']
});

function validateJsonlLine(line, ids, table) {
  if (!line) throw new Error(`export_jsonl_blank_line:${table}`);
  if (line.length > MAX_JSONL_LINE_CHARS) throw new Error(`export_jsonl_line_too_large:${table}`);
  let row;
  try { row = JSON.parse(line); }
  catch { throw new Error(`export_jsonl_invalid_json:${table}`); }
  const keyFields = EXPORT_PRIMARY_KEY_FIELDS[table] || ['id'];
  const validKey = (field, value) => {
    if (typeof value !== 'number' && typeof value !== 'string') return false;
    if ((table === 'guided_layout_capture_runs' && field === 'id') || field === 'capture_run_id') {
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value));
    }
    if (field === 'mission_id') return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
    return /^[1-9]\d*$/.test(String(value));
  };
  if (!row || typeof row !== 'object' || Array.isArray(row) ||
      keyFields.some(field => !validKey(field, row[field]))) {
    throw new Error(`export_jsonl_invalid_primary_key:${table}`);
  }
  if (table === 'guided_layout_capture_runs' && row.source_capture_run_id != null &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(row.source_capture_run_id))) {
    throw new Error('export_jsonl_invalid_source_capture_run_id');
  }
  const key = keyFields.map(field => String(row[field])).join(':');
  if (ids.has(key)) throw new Error(`export_jsonl_duplicate_primary_key:${table}`);
  ids.add(key);
}

export async function validateExportArchive(filePath, { onProgress } = {}) {
  const zipFile = await openZip(filePath);
  return new Promise((resolve, reject) => {
    let settled = false;
    let manifestText = '';
    let countsText = '';
    let columnsText = '';
    let schemaSnapshotText = '';
    const names = new Set();
    const tableStats = {};
    let totalUncompressedBytes = 0;
    let currentEntry = null;
    let completedEntries = 0;
    const notify = details => {
      try { onProgress?.(details); } catch {}
    };
    const progressTimer = setInterval(() => notify({
      event: 'heartbeat', current_entry: currentEntry, completed_entries: completedEntries,
      total_entries_seen: names.size
    }), 30000);
    progressTimer.unref?.();

    const fail = error => {
      if (settled) return;
      settled = true;
      clearInterval(progressTimer);
      notify({ event: 'failed', current_entry: currentEntry, error: error?.message || String(error) });
      try { zipFile.close(); } catch {}
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    zipFile.on('error', fail);
    zipFile.on('end', () => {
      if (settled) return;
      try {
        const manifest = JSON.parse(manifestText);
        const counts = JSON.parse(countsText);
        const schemaSnapshot = JSON.parse(schemaSnapshotText);
        JSON.parse(columnsText);
        validateManifest(manifest);
        validateSchemaSnapshot(schemaSnapshot, manifest, columnsText);

        const expectedNames = new Set([
          'manifest.json',
          'schema-columns.json',
          'schema-snapshot.json',
          'row-counts.json',
          ...manifest.tables.map(table => `data/${table}.jsonl`)
        ]);
        if (names.size !== expectedNames.size || [...expectedNames].some(name => !names.has(name))) {
          throw new Error('export_entries_incomplete');
        }
        if (!counts.row_counts || !counts.table_checksums ||
            Object.keys(counts.row_counts).length !== manifest.tables.length ||
            Object.keys(counts.table_checksums).length !== manifest.tables.length) {
          throw new Error('export_counts_invalid');
        }
        let totalRows = 0;
        for (const table of manifest.tables) {
          const expectedCount = counts.row_counts[table];
          const expectedChecksum = counts.table_checksums[table];
          const actual = tableStats[table];
          if (!Number.isSafeInteger(expectedCount) || expectedCount < 0 || !expectedChecksum || !actual) {
            throw new Error(`export_table_metadata_missing:${table}`);
          }
          if (actual.rows !== expectedCount || actual.bytes !== expectedChecksum.bytes ||
              actual.sha256 !== expectedChecksum.sha256) {
            throw new Error(`export_table_integrity_failed:${table}`);
          }
          totalRows += actual.rows;
        }
        if (totalRows !== counts.total_rows) throw new Error('export_total_rows_mismatch');
        settled = true;
        clearInterval(progressTimer);
        const result = { tables: manifest.tables.length, totalRows, sequences: manifest.sequences.length };
        notify({ event: 'completed', ...result, completed_entries: completedEntries });
        try { zipFile.close(); } catch {}
        resolve(result);
      } catch (error) {
        fail(error);
      }
    });

    zipFile.on('entry', entry => {
      if (names.has(entry.fileName)) return fail(new Error('export_duplicate_entry'));
      names.add(entry.fileName);
      currentEntry = entry.fileName;
      notify({ event: 'entry_started', entry: currentEntry, completed_entries: completedEntries });
      if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 ||
          entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        return fail(new Error('export_entry_uncompressed_size_invalid'));
      }
      totalUncompressedBytes += entry.uncompressedSize;
      if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        return fail(new Error('export_total_uncompressed_size_exceeded'));
      }
      if (!Number.isInteger(entry.crc32) || entry.crc32 < 0 || entry.crc32 > 0xffffffff) {
        return fail(new Error('export_entry_crc_missing'));
      }
      const tableMatch = /^data\/([a-z][a-z0-9_]*)\.jsonl$/.exec(entry.fileName);
      const isMetadata = ['manifest.json', 'row-counts.json', 'schema-columns.json', 'schema-snapshot.json'].includes(entry.fileName);
      const hash = tableMatch ? createHash('sha256') : null;
      const ids = tableMatch ? new Set() : null;
      const decoder = tableMatch ? new StringDecoder('utf8') : null;
      let bytes = 0;
      let rows = 0;
      let lastByte = null;
      let metadata = '';
      let pendingLine = '';
      let crc = 0;
      let entryBytes = 0;

      zipFile.openReadStream(entry, (error, stream) => {
        if (error) return fail(error);
        stream.on('data', chunk => {
          entryBytes += chunk.length;
          crc = updateCrc32(crc, chunk);
          if (isMetadata) {
            if (metadata.length + chunk.length > MAX_METADATA_BYTES) {
              stream.destroy(new Error('export_metadata_too_large'));
              return;
            }
            metadata += chunk.toString('utf8');
          }
          if (hash) {
            hash.update(chunk);
            bytes += chunk.length;
            if (chunk.length) lastByte = chunk[chunk.length - 1];
            const textChunk = pendingLine + decoder.write(chunk);
            const lines = textChunk.split('\n');
            pendingLine = lines.pop();
            for (const line of lines) {
              try { validateJsonlLine(line, ids, tableMatch[1]); }
              catch (validationError) { stream.destroy(validationError); return; }
              rows += 1;
            }
            if (pendingLine.length > MAX_JSONL_LINE_CHARS) {
              stream.destroy(new Error(`export_jsonl_line_too_large:${tableMatch[1]}`));
            }
          }
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (entryBytes !== entry.uncompressedSize) {
            return fail(new Error(`export_entry_size_mismatch:${entry.fileName}`));
          }
          if (crc !== entry.crc32) {
            return fail(new Error(`export_zip_crc_mismatch:${entry.fileName}`));
          }
          if (entry.fileName === 'manifest.json') manifestText = metadata;
          if (entry.fileName === 'row-counts.json') countsText = metadata;
          if (entry.fileName === 'schema-columns.json') columnsText = metadata;
          if (entry.fileName === 'schema-snapshot.json') schemaSnapshotText = metadata;
          if (tableMatch) {
            const tail = pendingLine + decoder.end();
            if (bytes > 0 && lastByte !== 10) return fail(new Error('export_jsonl_missing_final_newline'));
            if (tail.length) return fail(new Error(`export_jsonl_missing_final_newline:${tableMatch[1]}`));
            tableStats[tableMatch[1]] = { bytes, rows, sha256: hash.digest('hex') };
          }
          completedEntries += 1;
          notify({ event: 'entry_completed', entry: entry.fileName, bytes: entryBytes, rows, completed_entries: completedEntries });
          currentEntry = null;
          zipFile.readEntry();
        });
      });
    });

    zipFile.readEntry();
  });
}
