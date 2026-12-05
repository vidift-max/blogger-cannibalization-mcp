import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import archiver from 'archiver';
import pg from 'pg';

const { Pool } = pg;

const enabled = Boolean(process.env.DATABASE_URL && process.env.RESTORE_DATABASE_URL) &&
  /restore|test|sandbox|recovery/i.test(process.env.RESTORE_CONFIRM_DATABASE || '');

test('restores a checksummed archive into an isolated empty PostgreSQL database', {
  skip: !enabled
}, async () => {
  const { pool, migrate } = await import('../src/db.js');
  const client = await pool.connect();
  const restorePool = new Pool({ connectionString: process.env.RESTORE_DATABASE_URL, max: 1 });
  const restoreClient = await restorePool.connect();
  const temp = await mkdtemp(path.join(tmpdir(), 'blogger-restore-integration-'));
  try {
    await migrate();
    const existing = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'`
    );
    for (const table of existing.rows) {
      const count = await client.query('SELECT COUNT(*)::bigint AS count FROM public."' +
        String(table.table_name).replace(/"/g, '""') + '"');
      assert.equal(Number(count.rows[0].count), 0, 'CI PostgreSQL must start empty');
    }

    const tables = (await client.query(
      `SELECT table_schema, table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`
    )).rows;
    const columns = (await client.query(
      `SELECT table_schema, table_name, ordinal_position, column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position`
    )).rows;
    const constraints = (await client.query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type,
              pg_get_constraintdef(c.oid, true) AS definition
       FROM information_schema.table_constraints tc
       JOIN pg_constraint c ON c.conname=tc.constraint_name
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=tc.table_schema
       WHERE tc.table_schema='public' ORDER BY tc.table_name, tc.constraint_name`
    )).rows;

    const sampleRows = {
      app_users: [{
        id: 501,
        google_sub: 'restore-ci-user',
        email: 'restore-ci@example.test',
        display_name: 'Restore CI',
        created_at: '2026-01-01T00:00:00.000Z'
      }],
      blogs: [{
        id: 502,
        user_id: 501,
        blogger_blog_id: 'restore-ci-blog',
        name: 'Restore CI Blog',
        url: 'https://restore-ci.example.test',
        synced_at: null
      }],
      posts: [{
        id: 503,
        user_id: 501,
        blog_id: 502,
        blogger_post_id: 'restore-ci-post',
        title: 'Restore CI Post',
        url: 'https://restore-ci.example.test/post',
        content_html: '<p>Restore fixture</p>',
        content_text: 'Restore fixture',
        labels: ['restore-ci'],
        updated_at: null,
        is_deleted: false
      }]
    };

    const files = [];
    const checksums = [];
    const manifestTables = [];
    const addJson = (name, value) => {
      const buffer = Buffer.from(JSON.stringify(value));
      files.push([name, buffer]);
      checksums.push({
        file: name,
        sha256: createHash('sha256').update(buffer).digest('hex')
      });
    };

    addJson('database/schema-inventory.json', { columns, constraints });
    for (const table of tables) {
      const name = table.table_name;
      const rowsData = sampleRows[name] || [];
      const tableFiles = [];
      if (rowsData.length) {
        const file = 'database/tables/' + name + '/part-00001.json';
        addJson(file, { table: name, part: 1, rows: rowsData.length, rowsData });
        tableFiles.push(file);
      }
      manifestTables.push({ name, rows: rowsData.length, files: tableFiles });
    }

    const manifest = {
      format: 'blogger-admin-data-export',
      formatVersion: 2,
      generatedAt: new Date().toISOString(),
      generatedBy: 'restore-ci@example.test',
      exportedByUserId: 501,
      tables: manifestTables,
      checksums,
      blogger: {
        registeredBlogs: 1,
        apiVisibleBlogs: 1,
        unregisteredApiBlogIds: [],
        articles: 0,
        pages: 0,
        completed: true,
        blogs: [{
          blogger_blog_id: 'restore-ci-blog',
          name: 'Restore CI Blog',
          url: 'https://restore-ci.example.test',
          status: 'complete',
          result: 'empty',
          articles: 0,
          pages: 0,
          pagination: {
            articles: { pages: [{ page: 1, returnedItems: 0, nextPageTokenPresent: false }], completed: true },
            pages: { pages: [{ page: 1, returnedItems: 0, nextPageTokenPresent: false }], completed: true }
          }
        }]
      }
    };
    const archivePath = path.join(temp, 'restore-fixture.zip');
    const output = createWriteStream(archivePath);
    const zip = archiver('zip', { zlib: { level: 3 } });
    zip.pipe(output);
    for (const [name, buffer] of files) zip.append(buffer, { name });
    zip.append(JSON.stringify(manifest), { name: 'manifest.json' });
    const closed = once(output, 'close');
    await zip.finalize();
    await closed;

    const dryRunStdout = execFileSync(process.execPath, [
      'scripts/restore-admin-backup.js',
      archivePath
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        RESTORE_EXECUTE: 'NO',
        RESTORE_CONFIRM_DATABASE: process.env.RESTORE_CONFIRM_DATABASE,
        RESTORE_CONFIRM_EMPTY_DATABASE: 'YES'
      },
      timeout: 30000
    });
    const dryRunResult = JSON.parse(dryRunStdout);
    assert.equal(dryRunResult.ok, true);
    assert.equal(dryRunResult.validated, true);
    assert.equal(dryRunResult.transaction, 'rolled_back');
    const remainingObjects = await restoreClient.query(
      `SELECT COUNT(*)::int AS count FROM information_schema.tables
       WHERE table_schema='public'`
    );
    assert.equal(remainingObjects.rows[0].count, 0, 'dry-run must roll back the schema migration');

    // Create a structurally valid archive whose blog row violates the real FK.
    // The insertion fails after migration began; the transaction must undo all DDL.
    const failingFiles = files.map(([name, buffer]) => [name, Buffer.from(buffer)]);
    const blogPart = failingFiles.find(([name]) => name === 'database/tables/blogs/part-00001.json');
    const badBlogPart = JSON.parse(blogPart[1].toString('utf8'));
    badBlogPart.rowsData[0].user_id = 999999;
    blogPart[1] = Buffer.from(JSON.stringify(badBlogPart));
    const failingManifest = {
      ...manifest,
      checksums: manifest.checksums.map(item => item.file === 'database/tables/blogs/part-00001.json'
        ? { ...item, sha256: createHash('sha256').update(blogPart[1]).digest('hex') }
        : item)
    };
    const failingArchivePath = path.join(temp, 'restore-failure-fixture.zip');
    const failingOutput = createWriteStream(failingArchivePath);
    const failingZip = archiver('zip', { zlib: { level: 3 } });
    failingZip.pipe(failingOutput);
    for (const [name, buffer] of failingFiles) failingZip.append(buffer, { name });
    failingZip.append(JSON.stringify(failingManifest), { name: 'manifest.json' });
    const failingClosed = once(failingOutput, 'close');
    await failingZip.finalize();
    await failingClosed;

    assert.throws(() => execFileSync(process.execPath, [
      'scripts/restore-admin-backup.js',
      failingArchivePath
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        RESTORE_EXECUTE: 'YES',
        RESTORE_CONFIRM_DATABASE: process.env.RESTORE_CONFIRM_DATABASE,
        RESTORE_CONFIRM_EMPTY_DATABASE: 'YES'
      },
      timeout: 30000
    }), /RESTORE_ABORTED|foreign key|violates/i);
    const afterFailure = await restoreClient.query(
      `SELECT COUNT(*)::int AS count FROM information_schema.tables
       WHERE table_schema='public'`
    );
    assert.equal(afterFailure.rows[0].count, 0, 'failed restore must roll back all schema and data changes');

    const stdout = execFileSync(process.execPath, [
      'scripts/restore-admin-backup.js',
      archivePath
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        RESTORE_EXECUTE: 'YES',
        RESTORE_CONFIRM_DATABASE: process.env.RESTORE_CONFIRM_DATABASE,
        RESTORE_CONFIRM_EMPTY_DATABASE: 'YES'
      },
      timeout: 30000
    });
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.equal(result.restored, true);
    assert.equal(result.inserted.app_users, 1);
    assert.equal(result.inserted.blogs, 1);
    assert.equal(result.inserted.posts, 1);
    assert.equal(result.inserted.user_sessions, 0);
    assert.equal(result.recoveryReport.status, 'passed');
    assert.equal(result.recoveryReport.sourceChecksums, 'verified');
    assert.equal(result.recoveryReport.schemaAndConstraints, 'matched');
    assert.ok(result.recoveryReport.tables.every(item => item.passed));
    assert.equal(result.recoveryReport.sessionsRestored, false);
    assert.equal(result.recoveryReport.blogger.contentRestored, false);

    const counts = await restoreClient.query(
      `SELECT
        (SELECT COUNT(*) FROM app_users)::int AS users,
        (SELECT COUNT(*) FROM blogs)::int AS blogs,
        (SELECT COUNT(*) FROM posts)::int AS posts`
    );
    assert.deepEqual(counts.rows[0], { users: 1, blogs: 1, posts: 1 });

    const restoredPost = await restoreClient.query('SELECT is_deleted FROM posts WHERE blogger_post_id=$1', ['restore-ci-post']);
    assert.equal(restoredPost.rows[0].is_deleted, false, 'restored posts must retain their live/deleted state');
    const nextId = await restoreClient.query("SELECT nextval(pg_get_serial_sequence('public.app_users','id'))::bigint AS id");
    assert.equal(Number(nextId.rows[0].id), 502);
  } finally {
    try { await client.query('TRUNCATE TABLE app_users RESTART IDENTITY CASCADE'); } catch {}
    try { await restoreClient.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); } catch {}
    client.release();
    restoreClient.release();
    await rm(temp, { recursive: true, force: true });
    await restorePool.end();
    await pool.end();
  }
});
