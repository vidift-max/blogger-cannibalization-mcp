import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZipArchive } from 'archiver';
import pg from 'pg';
import { restoreLegacyArchive } from '../src/legacy-importer.js';

const { Client } = pg;
const DATABASE_URL = process.env.LEGACY_RESTORE_TEST_DATABASE_URL;
const TABLES = [
  'app_users', 'blogs', 'posts', 'post_backups',
  'analysis_runs', 'audit_events', 'correction_batches', 'correction_batch_items'
];
const SOURCE_COLUMNS = {
  app_users: ['id', 'google_sub', 'email', 'display_name', 'created_at'],
  blogs: ['id', 'user_id', 'blogger_blog_id', 'name', 'url', 'synced_at'],
  posts: ['id', 'user_id', 'blog_id', 'blogger_post_id', 'title', 'url', 'content_html', 'content_text', 'labels', 'updated_at'],
  post_backups: ['id', 'user_id', 'post_id', 'previous_html', 'proposed_html', 'change_count', 'status', 'created_at', 'applied_at', 'restored_at'],
  analysis_runs: ['id', 'user_id', 'blog_id', 'result', 'created_at'],
  audit_events: ['id', 'user_id', 'event_type', 'details', 'created_at'],
  correction_batches: ['id', 'user_id', 'blog_id', 'name', 'status', 'total_items', 'pending_items', 'approved_items', 'published_items', 'rejected_items', 'created_at', 'updated_at'],
  correction_batch_items: ['id', 'batch_id', 'post_id', 'proposal_id', 'status', 'original_html', 'corrected_html', 'created_at', 'updated_at']
};

async function applyMigrations(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  for (const filename of ['001_initial.sql', '002_editorial_sync.sql']) {
    const sql = await readFile(join(process.cwd(), 'db/migrations', filename), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(filename) VALUES($1)', [filename]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
}

async function buildFixtureArchive(client, directory) {
  const columnsResult = await client.query(
    `SELECT table_name, column_name, ordinal_position, data_type, udt_schema, udt_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name = ANY($1::text[])
     ORDER BY table_name, ordinal_position`,
    [TABLES]
  );
  const allowed = new Set(Object.entries(SOURCE_COLUMNS).flatMap(([table, columns]) =>
    columns.map(column => table + '.' + column)
  ));
  const schemaColumns = columnsResult.rows.filter(column =>
    allowed.has(column.table_name + '.' + column.column_name)
  );
  for (const table of TABLES) {
    const actual = schemaColumns.filter(column => column.table_name === table).map(column => column.column_name);
    assert.deepEqual(actual, SOURCE_COLUMNS[table], 'source column fixture must match migration 001: ' + table);
  }

  const sequenceResult = await client.query(
    `SELECT tn.nspname AS table_schema, tc.relname AS table_name, ta.attname AS column_name,
            sn.nspname AS sequence_schema, sc.relname AS sequence_name,
            ps.data_type, ps.start_value, ps.min_value, ps.max_value,
            ps.increment_by, ps.cycle, ps.cache_size
     FROM pg_class sc
     JOIN pg_namespace sn ON sn.oid=sc.relnamespace
     JOIN pg_sequences ps ON ps.schemaname=sn.nspname AND ps.sequencename=sc.relname
     JOIN pg_depend d ON d.objid=sc.oid AND d.classid='pg_class'::regclass
       AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
     JOIN pg_class tc ON tc.oid=d.refobjid
     JOIN pg_namespace tn ON tn.oid=tc.relnamespace
     JOIN pg_attribute ta ON ta.attrelid=tc.oid AND ta.attnum=d.refobjsubid
     WHERE sc.relkind='S' AND tn.nspname='public' AND tc.relname=ANY($1::text[])
     ORDER BY tc.relname, ta.attname`,
    [TABLES]
  );
  assert.equal(sequenceResult.rows.length, TABLES.length);
  const capturedAt = new Date().toISOString();
  const sequences = [];
  for (const sequence of sequenceResult.rows) {
    const relation = '"' + sequence.sequence_schema + '"."' + sequence.sequence_name + '"';
    const state = await client.query('SELECT last_value::text, is_called FROM ' + relation);
    sequences.push({ ...sequence, ...state.rows[0], captured_at: capturedAt });
  }

  const now = new Date().toISOString();
  const rows = {
    app_users: [{ id: 1, google_sub: 'restore-ci-user', email: 'restore-ci@example.invalid', display_name: 'Restore CI', created_at: now }],
    blogs: [{ id: 1, user_id: 1, blogger_blog_id: 'restore-ci-blog', name: 'Restore CI Blog', url: 'https://example.invalid/', synced_at: null }],
    posts: [{ id: 1, user_id: 1, blog_id: 1, blogger_post_id: 'restore-ci-post', title: 'Restore CI Post', url: 'https://example.invalid/post', content_html: '<p>Fixture</p>', content_text: 'Fixture', labels: ['restore', 'ci'], updated_at: now }],
    post_backups: [{ id: 1, user_id: 1, post_id: 1, previous_html: '<p>Old</p>', proposed_html: '<p>New</p>', change_count: 1, status: 'pending', created_at: now, applied_at: null, restored_at: null }],
    analysis_runs: [{ id: 1, user_id: 1, blog_id: 1, result: { ok: true, keywords: ['restore', 'ci'] }, created_at: now }],
    audit_events: [{ id: 1, user_id: 1, event_type: 'restore_fixture', details: { source: 'ci' }, created_at: now }],
    correction_batches: [{ id: 1, user_id: 1, blog_id: 1, name: 'CI fixture', status: 'pending', total_items: 1, pending_items: 1, approved_items: 0, published_items: 0, rejected_items: 0, created_at: now, updated_at: now }],
    correction_batch_items: [{ id: 1, batch_id: 1, post_id: 1, proposal_id: 1, status: 'pending', original_html: '<p>Old</p>', corrected_html: '<p>New</p>', created_at: now, updated_at: now }]
  };

  const rowCounts = {};
  const tableChecksums = {};
  const dataEntries = [];
  for (const table of TABLES) {
    const data = Buffer.from(rows[table].map(row => JSON.stringify(row)).join('\n') + '\n');
    rowCounts[table] = rows[table].length;
    tableChecksums[table] = { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    dataEntries.push(['data/' + table + '.jsonl', data]);
  }

  const sourceInfo = await client.query(
    "SELECT current_database() AS database_name, current_setting('server_version') AS postgres_version"
  );
  const manifest = {
    format: 'blogger-database-export', version: 1, created_at: capturedAt,
    source: {
      database_name: sourceInfo.rows[0].database_name,
      postgres_version: sourceInfo.rows[0].postgres_version,
      transaction_isolation: 'repeatable read',
      transaction_read_only: true, snapshot_consistency: true
    },
    sequence_state_is_transactional: false,
    sequence_state_fields: ['last_value', 'is_called'],
    sequences_capture_started_at: capturedAt,
    sequences_captured_at: capturedAt,
    sequences, tables: TABLES
  };
  const schemaSnapshot = {
    schema: 'public',
    tables: TABLES.map(table_name => ({ table_name })),
    columns: schemaColumns, constraints: [], indexes: [],
    triggers: [], policies: [], extensions: [], sequences
  };
  const metadata = [
    ['manifest.json', manifest],
    ['schema-columns.json', schemaColumns],
    ['schema-snapshot.json', schemaSnapshot],
    ['row-counts.json', { row_counts: rowCounts, table_checksums: tableChecksums, total_rows: 8 }]
  ];
  const archivePath = join(directory, 'legacy-fixture.zip');
  const output = createWriteStream(archivePath);
  const zip = new ZipArchive({ zlib: { level: 6 } });
  const closed = new Promise((resolve, reject) => {
    output.once('close', resolve);
    output.once('error', reject);
    zip.once('error', reject);
  });
  zip.pipe(output);
  for (const [name, value] of metadata) zip.append(Buffer.from(JSON.stringify(value)), { name });
  for (const [name, value] of dataEntries) zip.append(value, { name });
  await zip.finalize();
  await closed;
  return archivePath;
}

test('restores all eight tables and sequences in an ephemeral PostgreSQL database', {
  skip: !DATABASE_URL
}, async () => {
  const client = new Client({ connectionString: DATABASE_URL });
  const directory = await mkdtemp(join(tmpdir(), 'legacy-restore-e2e-'));
  let migrationPool;
  try {
    await client.connect();
    await applyMigrations(client);
    const archivePath = await buildFixtureArchive(client, directory);
    const database = await client.query('SELECT current_database() AS name');
    const result = await restoreLegacyArchive({
      archivePath, client, allowIsolatedTarget: true,
      expectedDatabaseName: database.rows[0].name
    });
    assert.equal(result.ok, true);
    assert.equal(result.importedRows, 8);
    assert.equal(result.tables, 8);
    assert.equal(result.sequences, 8);

    for (const table of TABLES) {
      const count = await client.query('SELECT count(*)::int AS count FROM public."' + table + '"');
      assert.equal(count.rows[0].count, 1, 'restored row count for ' + table);
    }
    const nextId = await client.query("SELECT nextval('public.app_users_id_seq')::text AS next_id");
    assert.equal(nextId.rows[0].next_id, '2');

    // Apply the remaining application migrations to the restored PostgreSQL
    // database, including tenant constraints and SaaS entitlement tables.
    process.env.DATABASE_URL = DATABASE_URL;
    const dbModule = await import('../src/db.js');
    migrationPool = dbModule.pool;
    const migrationResult = await dbModule.migrate();
    assert.ok(migrationResult.applied.includes('022_tenant_isolation_constraints.sql'));
    assert.ok(migrationResult.applied.includes('023_editorial_mcp_credentials.sql'));
    assert.ok(migrationResult.applied.includes('024_plans_subscriptions_usage.sql'));

    const secondUser = (await client.query(
      'INSERT INTO app_users(google_sub,email) VALUES($1,$2) RETURNING id',
      ['tenant-isolation-user', 'tenant-isolation@example.invalid']
    )).rows[0].id;
    const secondBlog = (await client.query(
      'INSERT INTO blogs(user_id,blogger_blog_id,name,url) VALUES($1,$2,$3,$4) RETURNING id',
      [secondUser, 'tenant-isolation-blog', 'Second Tenant', 'https://second-tenant.example/']
    )).rows[0].id;
    const secondPost = (await client.query(
      'INSERT INTO posts(user_id,blog_id,blogger_post_id,title) VALUES($1,$2,$3,$4) RETURNING id',
      [secondUser, secondBlog, 'tenant-isolation-post', 'Second Tenant Post']
    )).rows[0].id;

    await assert.rejects(
      client.query(
        'INSERT INTO posts(user_id,blog_id,blogger_post_id,title) VALUES(1,$1,$2,$3)',
        [secondBlog, 'cross-tenant-post', 'Must be rejected']
      ),
      error => error.constraint === 'posts_blog_owner_fk'
    );
    await assert.rejects(
      client.query(
        'INSERT INTO post_backups(user_id,post_id,previous_html,proposed_html) VALUES($1,1,$2,$3)',
        [secondUser, '<p>Original</p>', '<p>Cross tenant</p>']
      ),
      error => error.constraint === 'post_backups_post_owner_fk'
    );
    await assert.rejects(
      client.query(
        `INSERT INTO editorial_drafts(user_id,blog_id,content_type,title,content_json,rendered_html)
         VALUES(1,$1,'article','Cross tenant','{}'::jsonb,'<p>Draft</p>')`,
        [secondBlog]
      ),
      error => error.constraint === 'editorial_drafts_blog_owner_fk'
    );
    await assert.rejects(
      client.query(
        `INSERT INTO correction_batch_items(batch_id,post_id,user_id,status)
         VALUES(1,$1,1,'pending')`,
        [secondPost]
      ),
      error => error.constraint === 'correction_items_post_owner_fk'
    );
    const founderOrFree = await client.query(
      'SELECT plan_key FROM user_subscriptions WHERE user_id=1'
    );
    assert.equal(founderOrFree.rows[0].plan_key, 'free');
  } finally {
    await migrationPool?.end().catch(() => {});
    await client.end().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
