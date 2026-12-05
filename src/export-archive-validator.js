import { createHash } from 'node:crypto';
import yauzl from 'yauzl';

const MAX_METADATA_BYTES = 1024 * 1024;

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, {
      lazyEntries: true,
      autoClose: false,
      validateEntrySizes: true
    }, (error, zipFile) => error ? reject(error) : resolve(zipFile));
  });
}

// Re-open the completed archive before sending it. This checks the central
// directory, required entries, row totals, byte counts and every JSONL SHA-256.
export async function validateExportArchive(filePath) {
  const zipFile = await openZip(filePath);
  return new Promise((resolve, reject) => {
    let settled = false;
    let manifestText = '';
    let countsText = '';
    const names = new Set();
    const tableStats = {};

    const fail = error => {
      if (settled) return;
      settled = true;
      try { zipFile.close(); } catch {}
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    zipFile.on('error', fail);
    zipFile.on('end', () => {
      if (settled) return;
      try {
        const manifest = JSON.parse(manifestText);
        const counts = JSON.parse(countsText);
        if (manifest.format !== 'blogger-database-export' || manifest.version !== 1) {
          throw new Error('export_manifest_invalid');
        }
        if (!Array.isArray(manifest.tables) || !manifest.tables.length) {
          throw new Error('export_manifest_tables_missing');
        }
        if (['oauth_tokens', 'user_sessions', 'schema_migrations'].some(name => manifest.tables.includes(name))) {
          throw new Error('export_contains_excluded_table');
        }
        const expectedNames = new Set([
          'manifest.json',
          'schema-columns.json',
          'row-counts.json',
          ...manifest.tables.map(table => `data/${table}.jsonl`)
        ]);
        if (names.size !== expectedNames.size || [...expectedNames].some(name => !names.has(name))) {
          throw new Error('export_entries_incomplete');
        }
        if (!counts.row_counts || !counts.table_checksums) throw new Error('export_counts_invalid');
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
        try { zipFile.close(); } catch {}
        resolve({ tables: manifest.tables.length, totalRows });
      } catch (error) {
        fail(error);
      }
    });

    zipFile.on('entry', entry => {
      if (names.has(entry.fileName)) return fail(new Error('export_duplicate_entry'));
      names.add(entry.fileName);
      const tableMatch = /^data\/([a-z_]+)\.jsonl$/.exec(entry.fileName);
      const hash = tableMatch ? createHash('sha256') : null;
      let bytes = 0;
      let rows = 0;
      let lastByte = null;
      let metadata = '';
      zipFile.openReadStream(entry, (error, stream) => {
        if (error) return fail(error);
        stream.on('data', chunk => {
          if (entry.fileName === 'manifest.json' || entry.fileName === 'row-counts.json') {
            if (metadata.length + chunk.length > MAX_METADATA_BYTES) {
              stream.destroy(new Error('export_metadata_too_large'));
              return;
            }
            metadata += chunk.toString('utf8');
          }
          if (hash) {
            hash.update(chunk);
            bytes += chunk.length;
            for (const byte of chunk) if (byte === 10) rows += 1;
            if (chunk.length) lastByte = chunk[chunk.length - 1];
          }
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (entry.fileName === 'manifest.json') manifestText = metadata;
          if (entry.fileName === 'row-counts.json') countsText = metadata;
          if (tableMatch) {
            if (bytes > 0 && lastByte !== 10) return fail(new Error('export_jsonl_missing_final_newline'));
            tableStats[tableMatch[1]] = { bytes, rows, sha256: hash.digest('hex') };
          }
          zipFile.readEntry();
        });
      });
    });

    zipFile.readEntry();
  });
}

