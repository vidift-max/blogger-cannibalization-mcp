import express from 'express';
import { PassThrough, Transform } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool } from './db.js';
import { buildDatabaseConnectionString } from './database-connection.js';
import { sha256 } from './security.js';
import pg from 'pg';
import { validateExportArchive } from './export-archive-validator.js';

const { Pool } = pg;
const legacyPool = process.env.LEGACY_DATABASE_URL
  ? new Pool({
      connectionString: buildDatabaseConnectionString(process.env.LEGACY_DATABASE_URL, {
        production: process.env.NODE_ENV === 'production'
      }),
      max: 2,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000
    })
  : null;

export async function closeLegacyExportPool() {
  if (legacyPool) await legacyPool.end();
}

export const dataExportRouter = express.Router();

// A single export per process avoids multiplying database result buffers and ZIP
// compression work on Render's small free instance.
let exportInProgress = false;
let activeLegacyExportJob = null;
let activeDatabaseExportJob = null;
const LEGACY_EXPORT_JOB_TTL_MS = 30 * 60 * 1000;
// Fetch bounded pages to avoid one database round-trip per exported row.
const PAGE_SIZE = 10;
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;

// Every query is explicitly scoped to the authenticated owner.
const EXCLUDED_EXPORT_TABLES = new Set([
  'oauth_tokens', 'user_sessions', 'schema_migrations', 'adsense_oauth_connections',
  'editorial_mcp_access_tokens', 'editorial_mcp_refresh_tokens',
  'editorial_mcp_authorization_codes', 'editorial_mcp_authorization_requests',
  'editorial_mcp_clients', 'oauth_pending_states',
  // Global anonymized platform knowledge is never included in tenant exports.
  'editorial_intelligence_knowledge', 'editorial_monetization_cohorts', 'editorial_monetization_cohort_members'
]);

const KEYLESS_EXPORT_TABLES = new Set([
  'editorial_blog_profiles', 'editorial_mcp_user_settings',
  'editorial_selected_blogs', 'indexing_recovery_settings', 'editorial_adsense_assistance_consents', 'editorial_monetization_learning_consents', 'editorial_monetization_observations',
  'guided_layout_capture_companion_tokens', 'guided_layout_capture_mission_validations',
  'guided_layout_capture_reservations', 'guided_layout_capture_run_progress',
  'guided_layout_mission_progress'
]);

const EXPORT_QUERIES = {
  app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3',
  blogs: 'SELECT * FROM blogs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  posts: 'SELECT * FROM posts WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  pages: 'SELECT * FROM pages WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  post_backups: 'SELECT * FROM post_backups WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  analysis_runs: 'SELECT * FROM analysis_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  adsense_site_snapshots: 'SELECT * FROM adsense_site_snapshots WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  adsense_report_snapshots: 'SELECT * FROM adsense_report_snapshots WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  sync_runs: 'SELECT * FROM sync_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  audit_events: 'SELECT * FROM audit_events WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batches: 'SELECT * FROM correction_batches WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batch_items: 'SELECT * FROM correction_batch_items WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_asset_library_versions: 'SELECT * FROM editorial_asset_library_versions WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_auto_apply_jobs: 'SELECT * FROM editorial_auto_apply_jobs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  blogger_theme_architectures: 'SELECT * FROM blogger_theme_architectures WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_blog_profiles: 'SELECT * FROM editorial_blog_profiles WHERE user_id=$1 ORDER BY blog_id LIMIT $2 OFFSET $3',
  editorial_draft_versions: 'SELECT * FROM editorial_draft_versions WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_drafts: 'SELECT * FROM editorial_drafts WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_html_architecture_versions: 'SELECT * FROM editorial_html_architecture_versions WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_intelligence_delivery_events: 'SELECT * FROM editorial_intelligence_delivery_events WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_monetization_observations: 'SELECT * FROM editorial_monetization_observations WHERE user_id=$1 ORDER BY created_at,id LIMIT $2 OFFSET $3',
  external_ai_monetization_research_jobs: 'SELECT * FROM external_ai_monetization_research_jobs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  external_ai_monetization_cases: 'SELECT * FROM external_ai_monetization_cases WHERE submitted_by_user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_monetization_learning_consents: 'SELECT * FROM editorial_monetization_learning_consents WHERE user_id=$1 ORDER BY blog_id LIMIT $2 OFFSET $3',
  editorial_adsense_assistance_consents: 'SELECT * FROM editorial_adsense_assistance_consents WHERE user_id=$1 ORDER BY blog_id LIMIT $2 OFFSET $3',
  editorial_issue_states: 'SELECT * FROM editorial_issue_states WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_mcp_user_settings: 'SELECT * FROM editorial_mcp_user_settings WHERE user_id=$1 ORDER BY user_id LIMIT $2 OFFSET $3',
  editorial_media_assets: 'SELECT * FROM editorial_media_assets WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_research_sessions: 'SELECT * FROM editorial_research_sessions WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  editorial_selected_blogs: 'SELECT * FROM editorial_selected_blogs WHERE user_id=$1 ORDER BY blog_id LIMIT $2 OFFSET $3',
  ga4_pageview_cache: 'SELECT * FROM ga4_pageview_cache WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  guided_layout_capture_companion_controls: 'SELECT * FROM guided_layout_capture_companion_controls WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  guided_layout_capture_companion_tokens: 'SELECT * FROM guided_layout_capture_companion_tokens WHERE user_id=$1 ORDER BY created_at, handoff_code_hash LIMIT $2 OFFSET $3',
  guided_layout_capture_mission_validations: 'SELECT * FROM guided_layout_capture_mission_validations WHERE user_id=$1 ORDER BY blog_id, capture_run_id, mission_id LIMIT $2 OFFSET $3',
  guided_layout_capture_observations: 'SELECT * FROM guided_layout_capture_observations WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  guided_layout_capture_reservations: 'SELECT * FROM guided_layout_capture_reservations WHERE user_id=$1 ORDER BY created_at, upload_id LIMIT $2 OFFSET $3',
  guided_layout_capture_run_progress: 'SELECT * FROM guided_layout_capture_run_progress WHERE user_id=$1 ORDER BY blog_id, capture_run_id, mission_id LIMIT $2 OFFSET $3',
  guided_layout_capture_runs: 'SELECT * FROM guided_layout_capture_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  guided_layout_captures: 'SELECT * FROM guided_layout_captures WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  guided_layout_mission_progress: 'SELECT * FROM guided_layout_mission_progress WHERE user_id=$1 ORDER BY blog_id, mission_id LIMIT $2 OFFSET $3',
  indexing_recovery_runs: 'SELECT * FROM indexing_recovery_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  indexing_recovery_settings: 'SELECT * FROM indexing_recovery_settings WHERE user_id=$1 ORDER BY blog_id LIMIT $2 OFFSET $3',
  indexing_remediation_actions: 'SELECT * FROM indexing_remediation_actions WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  on_page_audit_runs: 'SELECT * FROM on_page_audit_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  page_backups: 'SELECT * FROM page_backups WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  pagespeed_batch_items: 'SELECT * FROM pagespeed_batch_items WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  pagespeed_batches: 'SELECT * FROM pagespeed_batches WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  pagespeed_reports: 'SELECT * FROM pagespeed_reports WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  search_console_inspections: 'SELECT * FROM search_console_inspections WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  search_console_redirect_diagnostics: 'SELECT * FROM search_console_redirect_diagnostics WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3'
};


// Quote identifiers returned by PostgreSQL catalogs before using them in a
// relation reference. Values never come from request parameters.
function quoteIdentifier(identifier) {
  return '"' + String(identifier).replaceAll('"', '""') + '"';
}

async function captureSequenceStates(client, catalogRows) {
  const captured = [];
  for (const sequence of catalogRows) {
    const relation = `${quoteIdentifier(sequence.sequence_schema)}.${quoteIdentifier(sequence.sequence_name)}`;
    const result = await client.query(`SELECT last_value::text AS last_value, is_called FROM ${relation}`);
    if (result.rowCount !== 1 || typeof result.rows[0].is_called !== 'boolean' ||
        result.rows[0].last_value === null) {
      throw new Error(`export_sequence_state_unavailable:${sequence.sequence_schema}.${sequence.sequence_name}`);
    }
    captured.push({
      ...sequence,
      last_value: result.rows[0].last_value,
      is_called: result.rows[0].is_called,
      captured_at: new Date().toISOString()
    });
  }
  return captured;
}

async function writeChunk(stream, chunk) {
  if (stream.destroyed) throw new Error('export_stream_closed');
  if (stream.write(chunk)) return;
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.off('drain', onDrain);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onError = error => { cleanup(); reject(error); };
    const onClose = () => { cleanup(); reject(new Error('export_stream_closed_before_drain')); };
    stream.once('drain', onDrain);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}


async function authorizeExport(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Pragma', 'no-cache');
    const allowedUserId = Number(process.env.MIGRATION_ALLOWED_USER_ID);
    if (!Number.isSafeInteger(allowedUserId) || allowedUserId < 1) {
      return res.status(503).json({ error: 'export_not_configured' });
    }
    const sid = req.cookies?.sid;
    if (!sid) return res.status(401).json({ error: 'not_authenticated' });
    const session = await pool.query(
      `SELECT u.id FROM user_sessions s
       JOIN app_users u ON u.id=s.user_id
       WHERE s.id_hash=$1 AND s.expires_at>now()`,
      [sha256(sid)]
    );
    if (!session.rowCount || Number(session.rows[0].id) !== allowedUserId) {
      return res.status(403).json({ error: 'export_not_authorized' });
    }
    req.exportUserId = allowedUserId;
    next();
  } catch (error) {
    next(error);
  }
}

async function streamDatabaseExport(req, res, next, exportPool, { preserveArchive = false, onProgress } = {}) {
  if (exportInProgress) {
    res.setHeader('Retry-After', '15');
    return res.status(429).json({
      error: 'export_already_in_progress',
      retry_after_seconds: 15
    });
  }
  exportInProgress = true;
  const exportStartedAt = Date.now();
  let exportPhase = 'initializing';
  const logExportProgress = (phase, details = {}) => {
    exportPhase = phase;
    const event = { phase, elapsed_ms: Date.now() - exportStartedAt, ...details };
    try { onProgress?.(event); } catch {}
    console.info('[data-export-progress]', JSON.stringify(event));
  };
  logExportProgress('started');

  let client;
  let archive;
  let output;
  let archiveFailure = null;
  let tempDir;
  let archivePath;
  let archivePreserved = false;
  const tableStreams = new Map();
  const onClientClose = () => {
    if (res.writableEnded) return;
    const error = new Error('export_client_disconnected');
    if (archive) archive.abort();
    for (const stream of tableStreams.values()) stream.destroy(error);
    if (output && !output.destroyed) output.destroy(error);
  };
  res.once('close', onClientClose);
  try {
    tempDir = await mkdtemp(join(tmpdir(), 'blogger-db-export-'));
    archivePath = join(tempDir, 'database-export.zip');
    client = await exportPool.connect();
    logExportProgress('database_connected');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const userCheck = await client.query('SELECT id FROM app_users WHERE id=$1', [req.exportUserId]);
    if (!userCheck.rowCount) {
      await client.query('ROLLBACK');
      client.release();
      client = null;
      return res.status(404).json({ error: 'export_user_not_found' });
    }

    const existingTables = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'`
    );
    const existingTableNames = new Set(existingTables.rows.map(row => row.table_name));
    const unmappedTables = [...existingTableNames].filter(
      table => !EXCLUDED_EXPORT_TABLES.has(table) && !Object.hasOwn(EXPORT_QUERIES, table)
    );
    if (unmappedTables.length) {
      throw new Error(`export_unmapped_application_tables:${unmappedTables.sort().join(',')}`);
    }
    const tables = Object.keys(EXPORT_QUERIES).filter(table => existingTableNames.has(table));
    if (!tables.length) throw new Error('export_no_application_tables_found');
    logExportProgress('schema_discovered', { table_count: tables.length });

    const columns = await client.query(
      `SELECT table_name, column_name, ordinal_position, data_type, udt_schema, udt_name,
              is_nullable, column_default, character_maximum_length, numeric_precision,
              numeric_scale, datetime_precision, is_identity, identity_generation,
              is_generated, generation_expression
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [tables]
    );

    const sourceInfo = await client.query(
      `SELECT current_database() AS database_name,
              current_setting('server_version') AS postgres_version,
              current_setting('server_encoding') AS server_encoding,
              current_setting('transaction_isolation') AS transaction_isolation,
              current_setting('transaction_read_only') AS transaction_read_only`
    );
    const sequenceCatalog = await client.query(
      `SELECT table_ns.nspname AS table_schema,
              table_class.relname AS table_name,
              table_attr.attname AS column_name,
              sequence_ns.nspname AS sequence_schema,
              sequence_class.relname AS sequence_name,
              pg_sequences.data_type,
              pg_sequences.start_value,
              pg_sequences.min_value,
              pg_sequences.max_value,
              pg_sequences.increment_by,
              pg_sequences.cycle,
              pg_sequences.cache_size
       FROM pg_class AS sequence_class
       JOIN pg_namespace AS sequence_ns ON sequence_ns.oid = sequence_class.relnamespace
       JOIN pg_sequences ON pg_sequences.schemaname = sequence_ns.nspname
                        AND pg_sequences.sequencename = sequence_class.relname
       JOIN pg_depend AS dependency
         ON dependency.objid = sequence_class.oid
        AND dependency.classid = 'pg_class'::regclass
        AND dependency.refclassid = 'pg_class'::regclass
        AND dependency.deptype IN ('a', 'i')
       JOIN pg_class AS table_class ON table_class.oid = dependency.refobjid
       JOIN pg_namespace AS table_ns ON table_ns.oid = table_class.relnamespace
       JOIN pg_attribute AS table_attr
         ON table_attr.attrelid = table_class.oid
        AND table_attr.attnum = dependency.refobjsubid
       WHERE sequence_class.relkind = 'S'
         AND table_ns.nspname = 'public'
         AND table_class.relname = ANY($1::text[])
       ORDER BY table_class.relname, table_attr.attname`,
      [tables]
    );
    const constraints = await client.query(
      `SELECT table_class.relname AS table_name, constraint_info.conname AS constraint_name,
              constraint_info.contype AS constraint_type,
              pg_get_constraintdef(constraint_info.oid, true) AS definition,
              constraint_info.convalidated AS validated,
              constraint_info.condeferrable AS deferrable,
              constraint_info.condeferred AS initially_deferred
       FROM pg_constraint constraint_info
       JOIN pg_class table_class ON table_class.oid = constraint_info.conrelid
       JOIN pg_namespace table_ns ON table_ns.oid = table_class.relnamespace
       WHERE table_ns.nspname='public' AND table_class.relname = ANY($1::text[])
       ORDER BY table_class.relname, constraint_info.conname`,
      [tables]
    );
    const indexes = await client.query(
      `SELECT tablename AS table_name, indexname AS index_name, indexdef AS definition
       FROM pg_indexes
       WHERE schemaname='public' AND tablename = ANY($1::text[])
       ORDER BY tablename, indexname`,
      [tables]
    );
    const tableDefinitions = await client.query(
      `SELECT table_class.relname AS table_name,
              pg_get_userbyid(table_class.relowner) AS owner,
              table_class.relpersistence AS persistence,
              table_class.relkind AS relation_kind,
              obj_description(table_class.oid, 'pg_class') AS comment
       FROM pg_class table_class
       JOIN pg_namespace table_ns ON table_ns.oid = table_class.relnamespace
       WHERE table_ns.nspname='public' AND table_class.relkind IN ('r', 'p')
         AND table_class.relname = ANY($1::text[])
       ORDER BY table_class.relname`,
      [tables]
    );
    const triggers = await client.query(
      `SELECT table_class.relname AS table_name, trigger_info.tgname AS trigger_name,
              pg_get_triggerdef(trigger_info.oid, true) AS definition,
              trigger_info.tgenabled AS enabled
       FROM pg_trigger trigger_info
       JOIN pg_class table_class ON table_class.oid = trigger_info.tgrelid
       JOIN pg_namespace table_ns ON table_ns.oid = table_class.relnamespace
       WHERE NOT trigger_info.tgisinternal AND table_ns.nspname='public'
         AND table_class.relname = ANY($1::text[])
       ORDER BY table_class.relname, trigger_info.tgname`,
      [tables]
    );
    const policies = await client.query(
      `SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
       FROM pg_policies
       WHERE schemaname='public' AND tablename = ANY($1::text[])
       ORDER BY tablename, policyname`,
      [tables]
    );
    const extensions = await client.query(
      `SELECT extension_info.extname AS extension_name,
              extension_info.extversion AS version,
              extension_schema.nspname AS schema
       FROM pg_extension extension_info
       JOIN pg_namespace extension_schema ON extension_schema.oid = extension_info.extnamespace
       ORDER BY extension_info.extname`
    );
    const { ZipArchive } = await import('archiver');
    archive = new ZipArchive({ zlib: { level: 1 } });
    output = createWriteStream(archivePath, { flags: 'wx' });
    const outputDone = finished(output);
    outputDone.catch(() => {});
    let archiveBytes = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        archiveBytes += chunk.length;
        if (archiveBytes > MAX_ARCHIVE_BYTES) {
          callback(new Error('export_archive_size_limit_exceeded'));
        } else {
          callback(null, chunk);
        }
      }
    });
    archive.on('warning', error => {
      if (error.code !== 'ENOENT') {
        console.error('[data-export-warning]', error.message);
        archive.destroy(error);
      }
    });
    archive.on('error', error => {
      archiveFailure = error;
      for (const stream of tableStreams.values()) stream.destroy(error);
      limiter.destroy(error);
      output.destroy(error);
    });
    limiter.on('error', error => {
      archive.abort();
      output.destroy(error);
    });
    archive.pipe(limiter).pipe(output);

    archive.append(JSON.stringify(columns.rows, null, 2), { name: 'schema-columns.json' });

    const counts = {};
    const checksums = {};
    for (const table of tables) {
      const tableStream = new PassThrough({ highWaterMark: 32 * 1024 });
      tableStream.on('error', () => {});
      tableStreams.set(table, tableStream);
      archive.append(tableStream, { name: `data/${table}.jsonl` });
    }
    const countsStream = new PassThrough({ highWaterMark: 16 * 1024 });
    countsStream.on('error', () => {});
    archive.append(countsStream, { name: 'row-counts.json' });

    // Finalize after all entries are queued, then produce bounded pages of rows.
    for (const table of tables) {
      logExportProgress('table_started', { table });
      if (archiveBytes > MAX_ARCHIVE_BYTES) throw new Error('export_archive_size_limit_exceeded');
      if (archiveFailure) throw archiveFailure;
      if (res.destroyed) throw new Error('export_client_disconnected');

      const tableStream = tableStreams.get(table);
      let lastId = 0;
      let offset = 0;
      let total = 0;
      let bytes = 0;
      const keyless = KEYLESS_EXPORT_TABLES.has(table);
      const tableHash = createHash('sha256');
      try {
        while (true) {
          if (res.destroyed) throw new Error('export_client_disconnected');
          const parameters = keyless
            ? [req.exportUserId, PAGE_SIZE, offset]
            : [req.exportUserId, lastId, PAGE_SIZE];
          const result = await client.query(EXPORT_QUERIES[table], parameters);
          if (!result.rows.length) break;
          for (const row of result.rows) {
            const line = JSON.stringify(row) + '\n';
            tableHash.update(line);
            bytes += Buffer.byteLength(line);
            await writeChunk(tableStream, line);
            total += 1;
            if (!keyless) {
              const nextId = Number(row.id);
              if (!Number.isSafeInteger(nextId) || nextId < 1 || nextId <= lastId) {
                throw new Error(`export_invalid_primary_key:${table}`);
              }
              lastId = nextId;
            }
          }
          if (keyless) offset += result.rows.length;
        }
        tableStream.end();
      } catch (error) {
        tableStream.destroy(error);
        throw error;
      }
      counts[table] = total;
      checksums[table] = { sha256: tableHash.digest('hex'), bytes };
      logExportProgress('table_completed', { table, rows: total, bytes });
    }

    countsStream.end(JSON.stringify({
      created_at: new Date().toISOString(),
      row_counts: counts,
      table_checksums: checksums,
      total_rows: Object.values(counts).reduce((sum, count) => sum + count, 0)
    }, null, 2));

    // Capture sequence state only after the row snapshot has been fully streamed.
    // This narrows the interval in which concurrent nextval() calls could move the
    // sequence beyond the recorded high-water mark; it remains non-transactional.
    const sequencesCaptureStartedAt = new Date().toISOString();
    const sequences = await captureSequenceStates(client, sequenceCatalog.rows);
    const sequencesCapturedAt = new Date().toISOString();
    logExportProgress('sequences_captured', { sequence_count: sequences.length });

    const schemaSnapshot = {
      captured_at: new Date().toISOString(),
      schema: 'public',
      tables: tableDefinitions.rows,
      columns: columns.rows,
      constraints: constraints.rows,
      indexes: indexes.rows,
      triggers: triggers.rows,
      policies: policies.rows,
      extensions: extensions.rows,
      sequences
    };

    const manifest = {
      format: 'blogger-database-export',
      version: 1,
      created_at: new Date().toISOString(),
      user_id: req.exportUserId,
      export_scope: 'authorized_user_application_data_only',
      source: {
        database_name: sourceInfo.rows[0].database_name,
        postgres_version: sourceInfo.rows[0].postgres_version,
        server_encoding: sourceInfo.rows[0].server_encoding,
        transaction_isolation: sourceInfo.rows[0].transaction_isolation,
        transaction_read_only: sourceInfo.rows[0].transaction_read_only === 'on',
        snapshot_consistency: sourceInfo.rows[0].transaction_isolation === 'repeatable read' &&
          sourceInfo.rows[0].transaction_read_only === 'on',
        snapshot_consistency_scope: 'exported table rows and schema only; PostgreSQL sequence state is non-transactional and captured after row streaming'
      },
      sequences_capture_started_at: sequencesCaptureStartedAt,
      sequences_captured_at: sequencesCapturedAt,
      sequence_state_is_transactional: false,
      sequence_state_fields: ['last_value', 'is_called'],
      sequences,
      tables,
      excluded: {
        oauth_tokens: 'Google OAuth tokens are intentionally omitted; reconnect Google after migration.',
        user_sessions: 'Active sessions and CSRF hashes are intentionally omitted.',
        schema_migrations: 'Migration bookkeeping is not application data.',
        editorial_mcp_access_tokens: 'MCP access-token hashes are credentials and are intentionally omitted.',
        editorial_mcp_refresh_tokens: 'MCP refresh-token hashes are credentials and are intentionally omitted.',
        editorial_mcp_authorization_codes: 'Short-lived MCP authorization codes are intentionally omitted.',
        editorial_mcp_authorization_requests: 'Short-lived MCP authorization requests and session hashes are intentionally omitted.',
        editorial_mcp_clients: 'Platform-wide OAuth client registrations are not user-owned application data.',
        oauth_pending_states: 'Short-lived, session-bound OAuth state records are intentionally omitted.'
      },
      import_note: 'Restore JSONL rows preserving primary keys, then restore each sequence last_value and is_called state after preventing source writes.'
    };
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(JSON.stringify(schemaSnapshot, null, 2), { name: 'schema-snapshot.json' });
    logExportProgress('archive_finalizing', { archive_bytes: archiveBytes });
    const archiveDone = archive.finalize();
    archiveDone.catch(error => { archiveFailure = error; });

    await client.query('COMMIT');
    client.release();
    client = null;
    await archiveDone;
    await outputDone;
    logExportProgress('archive_written', { archive_bytes: archiveBytes });

    logExportProgress('validation_started');
    const validation = await validateExportArchive(archivePath, {
      onProgress: details => logExportProgress('validation_progress', details)
    });
    logExportProgress('validation_completed', validation);
    const fileInfo = await stat(archivePath);
    if (fileInfo.size !== archiveBytes || fileInfo.size < 22) {
      throw new Error('export_archive_size_validation_failed');
    }

    if (preserveArchive) {
      res.archiveResult = { archivePath, tempDir, fileInfo, validation };
      tempDir = null;
      archivePreserved = true;
      logExportProgress('archive_ready', { archive_bytes: fileInfo.size, rows: validation.totalRows });
      return;
    }

    logExportProgress('download_started', { archive_bytes: fileInfo.size, rows: validation.totalRows });
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="blogger-db-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip"`);
    res.setHeader('Content-Length', String(fileInfo.size));
    res.setHeader('X-Export-Format', 'jsonl-v1');
    res.setHeader('X-Export-Validated', 'true');
    res.setHeader('X-Export-Table-Count', String(validation.tables));
    res.setHeader('X-Export-Row-Count', String(validation.totalRows));
    await pipeline(createReadStream(archivePath), res);
    logExportProgress('download_completed', { archive_bytes: fileInfo.size });
  } catch (error) {
    logExportProgress('failed', { failed_phase: exportPhase, error: error?.message || 'unknown_export_error' });
    if (archive) archive.abort();
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
      client.release();
    }
    if (res.headersSent || res.destroyed) {
      if (!res.destroyed) res.destroy(error);
      return;
    }
    const publicErrors = new Set([
      'export_archive_size_limit_exceeded',
      'export_client_disconnected',
      'export_no_application_tables_found'
    ]);
    if (publicErrors.has(error.message)) {
      return res.status(error.message === 'export_archive_size_limit_exceeded' ? 413 : 503)
        .json({ error: error.message });
    }
    console.error('[data-export-failed]', error?.message || 'unknown_export_error');
    next(error);
  } finally {
    res.off('close', onClientClose);
    if (output && !output.destroyed) output.destroy();
    if (tempDir) {
      try { await rm(tempDir, { recursive: true, force: true }); } catch (error) {
        console.error('[data-export-cleanup]', error?.message || 'cleanup_failed');
      }
    }
    if (archivePreserved) {
      logExportProgress('lock_preserved_until_download_or_expiry');
    } else {
      logExportProgress('lock_released');
      exportInProgress = false;
    }
  }
}


dataExportRouter.get('/download-stream', authorizeExport, (req, res, next) =>
  streamDatabaseExport(req, res, next, pool)
);

function renderLegacyExportProgressPage(jobId) {
  const statusUrl = `/internal/data-export/legacy-download/status/${jobId}`;
  const downloadUrl = `/internal/data-export/legacy-download/file/${jobId}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><title>Preparando backup</title>
<style>body{font:16px system-ui,sans-serif;max-width:620px;margin:12vh auto;padding:24px;color:#172033;background:#f6f8fb}main{background:white;padding:28px;border-radius:16px;box-shadow:0 8px 32px #17203312}h1{font-size:1.35rem}#state{font-weight:600}progress{width:100%;height:14px}small{color:#667085}</style></head>
<body><main><h1>Preparando seu backup PostgreSQL</h1><p id="state">A exportação começou. Esta página pode permanecer aberta.</p>
<progress id="bar" max="14" value="0"></progress><p id="detail">Gerando e verificando o arquivo ZIP.</p>
<small>O download só será liberado depois da validação de integridade. Não atualize a página repetidamente.</small></main>
<script>
const statusUrl=${JSON.stringify(statusUrl)},downloadUrl=${JSON.stringify(downloadUrl)};let downloading=false;
async function poll(){try{const response=await fetch(statusUrl,{cache:'no-store',credentials:'same-origin'});if(!response.ok)throw new Error('Não foi possível consultar o andamento ('+response.status+').');const job=await response.json();const phase=job.progress?.phase||job.status;document.getElementById('state').textContent=job.status==='ready'?'Backup validado. Iniciando download…':job.status==='failed'?'A exportação falhou.':'Exportação em andamento…';document.getElementById('detail').textContent=phase+(job.progress?.table?' — '+job.progress.table:'')+(job.progress?.current_entry?' — '+job.progress.current_entry:'');document.getElementById('bar').value=Math.min(14,job.progress?.completed_entries||0);if(job.status==='ready'&&!downloading){downloading=true;window.location.assign(downloadUrl);return;}if(job.status==='failed'){document.getElementById('detail').textContent='Não foi possível gerar o backup. Código: '+(job.error||'backup_generation_failed');return;}}catch(error){document.getElementById('detail').textContent=error.message;}setTimeout(poll,3000);}poll();
</script></body></html>`;
}

function scheduleLegacyExportCleanup(job) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => { void cleanupLegacyExportJob(job); }, LEGACY_EXPORT_JOB_TTL_MS);
  job.cleanupTimer.unref?.();
}

async function cleanupLegacyExportJob(job) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  if (job.tempDir) {
    try { await rm(job.tempDir, { recursive: true, force: true }); } catch (error) {
      console.error('[data-export-job-cleanup]', error?.message || 'cleanup_failed');
    }
  }
  if (job.lockHeld) { job.lockHeld = false; exportInProgress = false; }
  if (activeLegacyExportJob === job) activeLegacyExportJob = null;
}

async function startLegacyExport(req, res) {
  if (!legacyPool) return res.status(503).json({ error: 'legacy_export_not_configured' });
  if (activeLegacyExportJob && ['running', 'ready'].includes(activeLegacyExportJob.status)) {
    return res.status(200).type('html').send(renderLegacyExportProgressPage(activeLegacyExportJob.id));
  }
  if (exportInProgress) { res.setHeader('Retry-After', '15'); return res.status(429).json({ error: 'export_already_in_progress', retry_after_seconds: 15 }); }
  const job = { id: randomUUID(), status: 'running', createdAt: new Date().toISOString(), progress: { phase: 'queued', elapsed_ms: 0 }, error: null, archivePath: null, tempDir: null, fileInfo: null, validation: null, lockHeld: false, downloadInProgress: false, cleanupTimer: null };
  activeLegacyExportJob = job;
  const workerResponse = new PassThrough();
  workerResponse.statusCode = 200;
  workerResponse.status = code => { workerResponse.statusCode = code; return workerResponse; };
  workerResponse.setHeader = () => workerResponse;
  workerResponse.json = body => { workerResponse.payload = body; workerResponse.end(); return workerResponse; };
  void (async () => {
    let forwardedError = null;
    try {
      await streamDatabaseExport({ exportUserId: req.exportUserId }, workerResponse, error => { forwardedError = error; }, legacyPool, { preserveArchive: true, onProgress: event => { job.progress = event; } });
      if (forwardedError) throw forwardedError;
      if (workerResponse.payload) throw new Error(workerResponse.payload.error || 'export_failed');
      if (!workerResponse.archiveResult) throw new Error('export_archive_not_ready');
      Object.assign(job, workerResponse.archiveResult); job.status = 'ready'; job.lockHeld = true;
      job.progress = { ...job.progress, phase: 'ready' };
      console.info('[data-export-job]', JSON.stringify({ event: 'ready', job_id: job.id, archive_bytes: job.fileInfo.size, tables: job.validation.tables, rows: job.validation.totalRows }));
      scheduleDatabaseExportCleanup(job);
    } catch (error) {
      job.status = 'failed'; job.error = 'backup_generation_failed'; job.progress = { ...job.progress, phase: 'failed' };
      console.error('[data-export-job]', JSON.stringify({ event: 'failed', job_id: job.id, error: error?.message || 'unknown_export_error' }));
      scheduleDatabaseExportCleanup(job);
    } finally { if (!workerResponse.writableEnded) workerResponse.end(); }
  })();
  return res.status(202).type('html').send(renderLegacyExportProgressPage(job.id));
}

dataExportRouter.get('/legacy-download/status/:jobId', authorizeExport, (req, res) => {
  const job = activeLegacyExportJob;
  if (!job || req.params.jobId !== job.id) return res.status(404).json({ error: 'export_job_not_found' });
  return res.json({ id: job.id, status: job.status, created_at: job.createdAt, progress: job.progress, error: job.error });
});

dataExportRouter.get('/legacy-download/file/:jobId', authorizeExport, async (req, res, next) => {
  const job = activeLegacyExportJob;
  if (!job || req.params.jobId !== job.id) return res.status(404).json({ error: 'export_job_not_found' });
  if (job.status !== 'ready' || !job.archivePath || !job.fileInfo) return res.status(409).json({ error: 'export_job_not_ready' });
  if (job.downloadInProgress) return res.status(409).json({ error: 'export_download_in_progress' });
  job.downloadInProgress = true;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="blogger-db-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip"`);
  res.setHeader('Content-Length', String(job.fileInfo.size));
  res.setHeader('X-Export-Format', 'jsonl-v1'); res.setHeader('X-Export-Validated', 'true');
  res.setHeader('X-Export-Table-Count', String(job.validation.tables)); res.setHeader('X-Export-Row-Count', String(job.validation.totalRows));
  try {
    await pipeline(createReadStream(job.archivePath), res);
    console.info('[data-export-job]', JSON.stringify({ event: 'download_completed', job_id: job.id, archive_bytes: job.fileInfo.size }));
    await cleanupLegacyExportJob(job);
  } catch (error) {
    job.downloadInProgress = false;
    console.error('[data-export-job]', JSON.stringify({ event: 'download_interrupted', job_id: job.id, error: error?.message || 'download_failed' }));
    if (!res.destroyed && !res.headersSent) next(error);
  }
});

function renderDatabaseExportProgressPage(jobId) {
  const statusUrl = `/internal/data-export/download/status/${jobId}`;
  const downloadUrl = `/internal/data-export/download/file/${jobId}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><title>Preparando backup</title>
<style>body{font:16px system-ui,sans-serif;max-width:620px;margin:12vh auto;padding:24px;color:#172033;background:#f6f8fb}main{background:white;padding:28px;border-radius:16px;box-shadow:0 8px 32px #17203312}h1{font-size:1.35rem}#state{font-weight:600}progress{width:100%;height:14px}small{color:#667085}</style></head>
<body><main><h1>Preparando seu backup PostgreSQL</h1><p id="state">A exportação começou. Esta página pode permanecer aberta.</p>
<progress id="bar" max="12" value="0"></progress><p id="detail">Gerando e verificando o arquivo ZIP.</p>
<small>O download só será liberado depois da validação de integridade. Não atualize a página repetidamente.</small></main>
<script>
const statusUrl=${JSON.stringify(statusUrl)},downloadUrl=${JSON.stringify(downloadUrl)};let downloading=false;
async function poll(){try{const response=await fetch(statusUrl,{cache:'no-store',credentials:'same-origin'});if(!response.ok)throw new Error('Não foi possível consultar o andamento ('+response.status+').');const job=await response.json();const phase=job.progress?.phase||job.status;document.getElementById('state').textContent=job.status==='ready'?'Backup validado. Iniciando download…':job.status==='failed'?'A exportação falhou.':'Exportação em andamento…';document.getElementById('detail').textContent=phase+(job.progress?.table?' — '+job.progress.table:'')+(job.progress?.current_entry?' — '+job.progress.current_entry:'');document.getElementById('bar').value=Math.min(12,job.progress?.completed_entries||0);if(job.status==='ready'&&!downloading){downloading=true;window.location.assign(downloadUrl);return;}if(job.status==='failed'){document.getElementById('detail').textContent='Não foi possível gerar o backup. Código: '+(job.error||'backup_generation_failed');return;}}catch(error){document.getElementById('detail').textContent=error.message;}setTimeout(poll,3000);}poll();
</script></body></html>`;
}


async function cleanupDatabaseExportJob(job) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  if (job.tempDir) {
    try { await rm(job.tempDir, { recursive: true, force: true }); } catch (error) {
      console.error('[data-export-job-cleanup]', error?.message || 'cleanup_failed');
    }
  }
  if (job.lockHeld) { job.lockHeld = false; exportInProgress = false; }
  if (activeDatabaseExportJob === job) activeDatabaseExportJob = null;
}


function scheduleDatabaseExportCleanup(job) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => { void cleanupDatabaseExportJob(job); }, LEGACY_EXPORT_JOB_TTL_MS);
  job.cleanupTimer.unref?.();
}

async function startDatabaseExport(req, res) {
  
  if (activeDatabaseExportJob && ['running', 'ready'].includes(activeDatabaseExportJob.status)) {
    return res.status(200).type('html').send(renderDatabaseExportProgressPage(activeDatabaseExportJob.id));
  }
  if (exportInProgress) { res.setHeader('Retry-After', '15'); return res.status(429).json({ error: 'export_already_in_progress', retry_after_seconds: 15 }); }
  const job = { id: randomUUID(), status: 'running', createdAt: new Date().toISOString(), progress: { phase: 'queued', elapsed_ms: 0 }, error: null, archivePath: null, tempDir: null, fileInfo: null, validation: null, lockHeld: false, downloadInProgress: false, cleanupTimer: null };
  activeDatabaseExportJob = job;
  const workerResponse = new PassThrough();
  workerResponse.statusCode = 200;
  workerResponse.status = code => { workerResponse.statusCode = code; return workerResponse; };
  workerResponse.setHeader = () => workerResponse;
  workerResponse.json = body => { workerResponse.payload = body; workerResponse.end(); return workerResponse; };
  void (async () => {
    let forwardedError = null;
    try {
      await streamDatabaseExport({ exportUserId: req.exportUserId }, workerResponse, error => { forwardedError = error; }, pool, { preserveArchive: true, onProgress: event => { job.progress = event; } });
      if (forwardedError) throw forwardedError;
      if (workerResponse.payload) throw new Error(workerResponse.payload.error || 'export_failed');
      if (!workerResponse.archiveResult) throw new Error('export_archive_not_ready');
      Object.assign(job, workerResponse.archiveResult); job.status = 'ready'; job.lockHeld = true;
      job.progress = { ...job.progress, phase: 'ready' };
      console.info('[data-export-job]', JSON.stringify({ event: 'ready', job_id: job.id, archive_bytes: job.fileInfo.size, tables: job.validation.tables, rows: job.validation.totalRows }));
      scheduleDatabaseExportCleanup(job);
    } catch (error) {
      job.status = 'failed'; job.error = 'backup_generation_failed'; job.progress = { ...job.progress, phase: 'failed' };
      console.error('[data-export-job]', JSON.stringify({ event: 'failed', job_id: job.id, error: error?.message || 'unknown_export_error' }));
      scheduleDatabaseExportCleanup(job);
    } finally { if (!workerResponse.writableEnded) workerResponse.end(); }
  })();
  return res.status(202).type('html').send(renderDatabaseExportProgressPage(job.id));
}



dataExportRouter.get('/download', authorizeExport, startDatabaseExport);
dataExportRouter.get('/download/status/:jobId', authorizeExport, (req, res) => {
  const job = activeDatabaseExportJob;
  if (!job || req.params.jobId !== job.id) return res.status(404).json({ error: 'export_job_not_found' });
  return res.json({ id: job.id, status: job.status, created_at: job.createdAt, progress: job.progress, error: job.error });
});
dataExportRouter.get('/download/file/:jobId', authorizeExport, async (req, res, next) => {
  const job = activeDatabaseExportJob;
  if (!job || req.params.jobId !== job.id) return res.status(404).json({ error: 'export_job_not_found' });
  if (job.status !== 'ready' || !job.archivePath || !job.fileInfo) return res.status(409).json({ error: 'export_job_not_ready' });
  if (job.downloadInProgress) return res.status(409).json({ error: 'export_download_in_progress' });
  job.downloadInProgress = true;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="blogger-db-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip"`);
  res.setHeader('Content-Length', String(job.fileInfo.size));
  res.setHeader('X-Export-Format', 'jsonl-v1'); res.setHeader('X-Export-Validated', 'true');
  res.setHeader('X-Export-Table-Count', String(job.validation.tables)); res.setHeader('X-Export-Row-Count', String(job.validation.totalRows));
  try {
    await pipeline(createReadStream(job.archivePath), res);
    console.info('[data-export-job]', JSON.stringify({ event: 'download_completed', job_id: job.id, archive_bytes: job.fileInfo.size }));
    await cleanupDatabaseExportJob(job);
  } catch (error) {
    job.downloadInProgress = false;
    console.error('[data-export-job]', JSON.stringify({ event: 'download_interrupted', job_id: job.id, error: error?.message || 'download_failed' }));
    if (!res.destroyed && !res.headersSent) next(error);
  }
});

dataExportRouter.get('/legacy-download', authorizeExport, startLegacyExport);
