import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readAndValidateBackupZip, MAX_UPLOAD_BYTES } from '../src/backup-upload.js';
import {
  validateBackupEntries,
  assertRowsMatchSchema,
  validateOAuthTokenDecryption,
  orderTablesByForeignKeys,
  assertIsolatedRestoreTarget,
  runRestoreTransaction
} from '../src/backup-restore.js';

function fixture() {
  const schema = {
    columns: [
      { table_name: 'app_users', column_name: 'id' },
      { table_name: 'app_users', column_name: 'email' },
      { table_name: 'blogs', column_name: 'id' },
      { table_name: 'blogs', column_name: 'user_id' },
      { table_name: 'blogs', column_name: 'blogger_blog_id' }
    ],
    constraints: [
      { table_name: 'blogs', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (user_id) REFERENCES app_users(id)' }
    ]
  };
  const userPart = {
    table: 'app_users',
    part: 1,
    rows: 1,
    rowsData: [{ id: 1, email: 'backup-admin@example.test' }]
  };
  const blogsPart = {
    table: 'blogs',
    part: 1,
    rows: 1,
    rowsData: [{ id: 2, user_id: 1, blogger_blog_id: 'blog-1' }]
  };
  const schemaBuffer = Buffer.from(JSON.stringify(schema));
  const userBuffer = Buffer.from(JSON.stringify(userPart));
  const blogsBuffer = Buffer.from(JSON.stringify(blogsPart));
  const bloggerBuffer = Buffer.from(JSON.stringify({
    blog: { blogger_blog_id: 'blog-1' },
    type: 'articles',
    part: 1,
    count: 1,
    items: [{ type: 'article', blogger_post_id: 'post-1', title: 'Fixture', content_html: '<p>Fixture</p>' }]
  }));
  const manifest = {
    format: 'blogger-admin-data-export',
    formatVersion: 2,
    generatedBy: 'backup-admin@example.test',
    exportedByUserId: 1,
    blogger: {
      registeredBlogs: 1,
      apiVisibleBlogs: 1,
      unregisteredApiBlogIds: [],
      articles: 1,
      pages: 0,
      completed: true,
      blogs: [{
        blogger_blog_id: 'blog-1',
        status: 'complete',
        result: 'with_content',
        articles: 1,
        pages: 0,
        pagination: {
          articles: { pages: [{ page: 1, returnedItems: 1, nextPageTokenPresent: false }], completed: true },
          pages: { pages: [{ page: 1, returnedItems: 0, nextPageTokenPresent: false }], completed: true }
        }
      }]
    },
    tables: [
      { name: 'app_users', rows: 1, files: ['database/tables/app_users/part-00001.json'] },
      { name: 'blogs', rows: 1, files: ['database/tables/blogs/part-00001.json'] }
    ],
    checksums: [
      { file: 'database/schema-inventory.json', sha256: createHash('sha256').update(schemaBuffer).digest('hex') },
      { file: 'database/tables/app_users/part-00001.json', sha256: createHash('sha256').update(userBuffer).digest('hex') },
      { file: 'database/tables/blogs/part-00001.json', sha256: createHash('sha256').update(blogsBuffer).digest('hex') },
      { file: 'blogger/blog-1/articles/part-00001.json', sha256: createHash('sha256').update(bloggerBuffer).digest('hex') }
    ]
  };
  return new Map([
    ['manifest.json', Buffer.from(JSON.stringify(manifest))],
    ['database/schema-inventory.json', schemaBuffer],
    ['database/tables/app_users/part-00001.json', userBuffer],
    ['database/tables/blogs/part-00001.json', blogsBuffer],
    ['blogger/blog-1/articles/part-00001.json', bloggerBuffer]
  ]);
}

test('validates all ZIP checksums and database table row counts', () => {
  const result = validateBackupEntries(fixture());
  assert.deepEqual(result.tableNames.sort(), ['app_users', 'blogs']);
  assert.equal(result.tableRows.get('app_users').length, 1);
  assert.equal(result.tableRows.get('blogs').length, 1);
  assertRowsMatchSchema(result.tableRows, result.schema.columns);
});

test('validates disk-spooled PostgreSQL parts one at a time and removes each spool file', async () => {
  const files = fixture();
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'backup-spooled-validator-'));
  const spooledPaths = [];
  try {
    for (const name of [...files.keys()]) {
      if (!name.startsWith('database/tables/')) continue;
      const buffer = files.get(name);
      const spoolPath = path.join(directory, String(spooledPaths.length) + '.json');
      await fs.writeFile(spoolPath, buffer);
      spooledPaths.push(spoolPath);
      files.set(name, { backupTempPath: spoolPath });
    }
    const result = validateBackupEntries(files, { checksumsVerified: true });
    assert.deepEqual(result.tableNames.sort(), ['app_users', 'blogs']);
    assert.equal(result.tableRows.get('app_users').length, 1);
    assert.equal(result.tableRows.get('blogs').length, 1);
    for (const spoolPath of spooledPaths) {
      await assert.rejects(() => fs.access(spoolPath));
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('rejects modified backup content when its checksum no longer matches', () => {
  const files = fixture();
  files.set('database/tables/app_users/part-00001.json', Buffer.from('{"tampered":true}'));
  assert.throws(() => validateBackupEntries(files), /Checksum divergente/);
});

test('orders parent tables before children using foreign-key constraints', () => {
  const order = orderTablesByForeignKeys(
    ['correction_batch_items', 'posts', 'blogs', 'app_users'],
    [
      { table_name: 'blogs', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (user_id) REFERENCES app_users(id)' },
      { table_name: 'posts', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (blog_id) REFERENCES blogs(id)' },
      { table_name: 'correction_batch_items', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (post_id) REFERENCES posts(id)' }
    ]
  );
  assert.deepEqual(order, ['app_users', 'blogs', 'posts', 'correction_batch_items']);
});

test('rejects cyclic foreign-key restore order', () => {
  assert.throws(() => orderTablesByForeignKeys(
    ['alpha', 'beta'],
    [
      { table_name: 'alpha', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (beta_id) REFERENCES beta(id)' },
      { table_name: 'beta', constraint_type: 'FOREIGN KEY', definition: 'FOREIGN KEY (alpha_id) REFERENCES alpha(id)' }
    ]
  ), /ciclo/);
});

test('rejects row fields that do not match the exported schema inventory', () => {
  assert.throws(() => assertRowsMatchSchema(
    new Map([['app_users', [{ id: 1, unexpected: true }]]]),
    [{ table_name: 'app_users', column_name: 'id' }]
  ), /não correspondem ao schema/);
});

test('rejects a manifest that references a file missing from the ZIP', () => {
  const files = fixture();
  files.delete('blogger/blog-1/articles/part-00001.json');
  assert.throws(() => validateBackupEntries(files), /não cobre todos os arquivos|não existe no ZIP/);
});


test('rejects null values in columns marked NOT NULL by the schema inventory', () => {
  assert.throws(() => assertRowsMatchSchema(
    new Map([['app_users', [{ id: null }]]]),
    [{ table_name: 'app_users', column_name: 'id', is_nullable: 'NO' }]
  ), /Coluna obrigatória sem valor/);
});

test('allows null values in nullable columns', () => {
  assert.doesNotThrow(() => assertRowsMatchSchema(
    new Map([['blogs', [{ id: 1, user_id: null }]]]),
    [
      { table_name: 'blogs', column_name: 'id', is_nullable: 'NO' },
      { table_name: 'blogs', column_name: 'user_id', is_nullable: 'YES' }
    ]
  ));
});

test('rejects duplicate columns in the schema inventory', () => {
  assert.throws(() => assertRowsMatchSchema(
    new Map([['app_users', []]]),
    [
      { table_name: 'app_users', column_name: 'id', is_nullable: 'NO' },
      { table_name: 'app_users', column_name: 'id', is_nullable: 'NO' }
    ]
  ), /Coluna duplicada/);
});


test('rejects unsafe manifest paths before processing files', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString());
  manifest.checksums[1].file = '../escape.json';
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /Caminho de arquivo não permitido/);
});

test('rejects a table missing from the schema inventory', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString());
  manifest.tables.push({ name: 'ghost_table', rows: 0, files: [] });
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /Tabela sem definição/);
});


test('rejects a non-file upload before ZIP parsing', async () => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'backup-test-'));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(directory),
      /arquivo regular/
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('exports the upload limit used by the HTTP validator', () => {
  assert.equal(MAX_UPLOAD_BYTES, 64 * 1024 * 1024);
});


const productionDbUrl = 'postgresql://app:secret@prod.example:5432/appdb';
const isolatedDbUrl = 'postgresql://restore:secret@sandbox.example:5432/app_restore';

test('allows only a separately addressed and explicitly confirmed isolated restore database', () => {
  assert.doesNotThrow(() => assertIsolatedRestoreTarget({
    targetUrl: isolatedDbUrl,
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore',
    confirmEmpty: 'YES'
  }));
});

test('blocks restore when target and application URLs identify the same database', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: 'postgresql://app:other-secret@prod.example:5432/appdb',
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore',
    confirmEmpty: 'YES'
  }), /mesmo banco da aplicação/);
});

test('blocks the same database even when a different database user is supplied', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: 'postgresql://restore_user:other-secret@prod.example:5432/appdb',
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore',
    confirmEmpty: 'YES'
  }), /mesmo banco da aplicação/);
});

test('blocks restore without a dedicated target URL and production URL comparison', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: '',
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore',
    confirmEmpty: 'YES'
  }), /RESTORE_DATABASE_URL/);
});

test('blocks restore when the database name is not explicitly isolated', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: isolatedDbUrl,
    productionUrl: productionDbUrl,
    databaseName: 'appdb',
    confirmedDatabase: 'appdb',
    confirmEmpty: 'YES'
  }), /identificar claramente/);
});

test('blocks restore when exact database confirmation is missing', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: isolatedDbUrl,
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore_typo',
    confirmEmpty: 'YES'
  }), /exatamente/);
});

test('blocks restore unless the empty disposable database confirmation is explicit', () => {
  assert.throws(() => assertIsolatedRestoreTarget({
    targetUrl: isolatedDbUrl,
    productionUrl: productionDbUrl,
    databaseName: 'app_restore',
    confirmedDatabase: 'app_restore',
    confirmEmpty: 'NO'
  }), /vazio e descartável/);
});


test('dry-run wraps schema inspection and migration in a transaction that is rolled back', async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rows: [] }; } };
  const result = await runRestoreTransaction(client, async () => {
    calls.push('MIGRATION_AND_SCHEMA_INSPECTION');
    return { validated: true };
  }, { commit: false });
  assert.deepEqual(result, { validated: true });
  assert.deepEqual(calls, ['BEGIN', 'MIGRATION_AND_SCHEMA_INSPECTION', 'ROLLBACK']);
});

test('restore transaction commits only after its operation succeeds', async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rows: [] }; } };
  await runRestoreTransaction(client, async () => {
    calls.push('INSERT_ROWS_AND_VERIFY_COUNTS');
    return true;
  });
  assert.deepEqual(calls, ['BEGIN', 'INSERT_ROWS_AND_VERIFY_COUNTS', 'COMMIT']);
});

test('restore transaction rolls back when validation or insertion fails', async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rows: [] }; } };
  await assert.rejects(() => runRestoreTransaction(client, async () => {
    calls.push('FAILING_OPERATION');
    throw new Error('simulated_failure');
  }), /simulated_failure/);
  assert.deepEqual(calls, ['BEGIN', 'FAILING_OPERATION', 'ROLLBACK']);
});


function refreshFixtureChecksums(files) {
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.checksums = [...files.entries()]
    .filter(([name]) => name !== 'manifest.json')
    .map(([file, buffer]) => ({
      file,
      sha256: createHash('sha256').update(buffer).digest('hex')
    }));
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  return manifest;
}

test('upload validation checks large database parts without retaining operational table rows', () => {
  const files = fixture();
  const schema = JSON.parse(files.get('database/schema-inventory.json').toString('utf8'));
  schema.columns.push({ table_name: 'analysis_runs', column_name: 'id', is_nullable: 'NO' });
  files.set('database/schema-inventory.json', Buffer.from(JSON.stringify(schema)));
  const part = Buffer.from(JSON.stringify({
    table: 'analysis_runs',
    part: 1,
    rows: 2,
    rowsData: [{ id: 10 }, { id: 11 }]
  }));
  const partPath = 'database/tables/analysis_runs/part-00001.json';
  files.set(partPath, part);
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.tables.push({ name: 'analysis_runs', rows: 2, files: [partPath] });
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);

  const result = validateBackupEntries(files, { retainTableRows: false });
  assert.equal(result.totalRows, 4);
  assert.equal(result.tableRows.has('analysis_runs'), false);
  assert.equal(result.tableRows.get('app_users').length, 1);
  assert.equal(result.tableRows.get('blogs').length, 1);
});

test('upload validation rejects malformed rows in discarded operational tables', () => {
  const files = fixture();
  const schema = JSON.parse(files.get('database/schema-inventory.json').toString('utf8'));
  schema.columns.push({ table_name: 'analysis_runs', column_name: 'id', is_nullable: 'NO' });
  files.set('database/schema-inventory.json', Buffer.from(JSON.stringify(schema)));
  const part = Buffer.from(JSON.stringify({
    table: 'analysis_runs',
    part: 1,
    rows: 1,
    rowsData: [{ id: 10, unexpected: true }]
  }));
  const partPath = 'database/tables/analysis_runs/part-00001.json';
  files.set(partPath, part);
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.tables.push({ name: 'analysis_runs', rows: 1, files: [partPath] });
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);

  assert.throws(
    () => validateBackupEntries(files, { retainTableRows: false }),
    /não correspondem ao schema/
  );
});

test('validates explicit per-blog completion and pagination evidence', () => {
  const result = validateBackupEntries(fixture());
  assert.deepEqual(result.bloggerCoverage, { blogs: 1, articles: 1, pages: 0 });
});

test('rejects a registered blog missing from the individual Blogger manifest', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.blogs = [];
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /inventário individual/);
});

test('rejects a blog whose pagination was not explicitly completed', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.blogs[0].pagination.articles.completed = false;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /paginação incompleta/);
});

test('rejects missing Blogger content even when the remaining ZIP checksums are valid', () => {
  const files = fixture();
  files.delete('blogger/blog-1/articles/part-00001.json');
  refreshFixtureChecksums(files);
  assert.throws(() => validateBackupEntries(files), /Contagem Blogger divergente/);
});

test('rejects Blogger global totals that disagree with the actual JSON content', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.articles = 0;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /Totais globais de artigos\/páginas/);
});

test('rejects Blogger content for an unregistered blog', () => {
  const files = fixture();
  const orphan = Buffer.from(JSON.stringify({
    blog: { blogger_blog_id: 'blog-unknown' }, type: 'articles', part: 1, count: 1,
    items: [{ blogger_post_id: 'orphan-post' }]
  }));
  files.set('blogger/blog-unknown/articles/part-00001.json', orphan);
  refreshFixtureChecksums(files);
  assert.throws(() => validateBackupEntries(files), /sem blog correspondente/);
});

test('rejects a blog falsely marked empty when Blogger content exists', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.blogs[0].result = 'empty';
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /Resultado Blogger incompatível/);
});


test('rejects a Blogger API inventory smaller than the registered blog inventory', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.apiVisibleBlogs = 0;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /inventário individual/);
});


test('accepts an explicitly completed empty blog with zero-item pagination evidence', () => {
  const files = fixture();
  files.delete('blogger/blog-1/articles/part-00001.json');
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.articles = 0;
  manifest.blogger.blogs[0].articles = 0;
  manifest.blogger.blogs[0].result = 'empty';
  manifest.blogger.blogs[0].pagination.articles.pages[0].returnedItems = 0;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);
  const result = validateBackupEntries(files);
  assert.deepEqual(result.bloggerCoverage, { blogs: 1, articles: 0, pages: 0 });
  assert.equal(result.bloggerCoverage.directories, 0);
});

test('rejects pagination evidence whose returned item totals disagree with content', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.blogs[0].pagination.articles.pages[0].returnedItems = 0;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /Contagem da evidência de paginação divergente/);
});

test('rejects an API-visible inventory whose unregistered blog IDs are missing', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.apiVisibleBlogs = 2;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => validateBackupEntries(files), /inventário individual/);
});


test('rejects Blogger payload items with the wrong content type', () => {
  const files = fixture();
  files.set('blogger/blog-1/articles/part-00001.json', Buffer.from(JSON.stringify({
    blog: { blogger_blog_id: 'blog-1' },
    type: 'articles',
    part: 1,
    count: 1,
    items: [{ type: 'page', blogger_post_id: 'post-1', content_html: '<p>wrong type</p>' }]
  })));
  refreshFixtureChecksums(files);
  assert.throws(() => validateBackupEntries(files), /Registro de conteúdo Blogger inválido/);
});


test('rejects a Blogger manifest that omits a blog registered to the exporting database user', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.blogger.registeredBlogs = 0;
  manifest.blogger.apiVisibleBlogs = 0;
  manifest.blogger.articles = 0;
  manifest.blogger.blogs = [];
  files.delete('blogger/blog-1/articles/part-00001.json');
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);
  assert.throws(() => validateBackupEntries(files), /Cobertura Blogger diverge da tabela blogs.*blog-1/);
});


test('supports a legacy manifest without exporter ID only when its email identifies one database user', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  delete manifest.exportedByUserId;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);
  assert.deepEqual(validateBackupEntries(files).bloggerCoverage, {
    blogs: 1, articles: 1, pages: 0
  });
});

test('rejects a legacy exporter email that matches multiple database users', () => {
  const files = fixture();
  const extraUser = Buffer.from(JSON.stringify({
    table: 'app_users', part: 2, rows: 1,
    rowsData: [{ id: 3, email: 'backup-admin@example.test' }]
  }));
  files.set('database/tables/app_users/part-00002.json', extraUser);
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.tables.find(table => table.name === 'app_users').rows = 2;
  manifest.tables.find(table => table.name === 'app_users').files.push('database/tables/app_users/part-00002.json');
  delete manifest.exportedByUserId;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  refreshFixtureChecksums(files);
  assert.throws(() => validateBackupEntries(files), /usuário que gerou o backup não corresponde a um registro único/);
});


test('validates archived OAuth ciphertext without returning plaintext tokens', () => {
  const result = validateOAuthTokenDecryption(new Map([['oauth_tokens', [{
    encrypted_access_token: 'ciphertext-access',
    encrypted_refresh_token: 'ciphertext-refresh'
  }]]]), value => 'decrypted:' + value);
  assert.deepEqual(result, { tokenRows: 1, decryption: 'passed' });
  assert.equal(JSON.stringify(result).includes('decrypted:'), false);
});

test('rejects archived OAuth tokens that cannot be decrypted with the configured key', () => {
  assert.throws(() => validateOAuthTokenDecryption(new Map([['oauth_tokens', [{
    encrypted_access_token: 'ciphertext-access',
    encrypted_refresh_token: 'ciphertext-refresh'
  }]]]), () => { throw new Error('authentication tag mismatch'); }),
  /Não foi possível descriptografar os tokens OAuth/);
});

test('rejects missing encrypted OAuth token values before declaring recovery ready', () => {
  assert.throws(() => validateOAuthTokenDecryption(new Map([['oauth_tokens', [{
    encrypted_access_token: '',
    encrypted_refresh_token: 'ciphertext-refresh'
  }]]]), value => value), /tokens OAuth ausentes ou inválidos/);
});


test('rejects gaps or reordered PostgreSQL table part filenames', () => {
  const files = fixture();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.tables[0].files[0] = 'database/tables/app_users/part-00002.json';
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(
    () => validateBackupEntries(files),
    /Sequência numérica das partes inválida/
  );
});


test('removes a disk-spooled PostgreSQL part when JSON parsing fails', async () => {
  const files = fixture();
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'backup-spooled-failure-'));
  const spoolPath = path.join(directory, 'bad-part.json');
  try {
    await fs.writeFile(spoolPath, '{"table":');
    files.set('database/tables/app_users/part-00001.json', { backupTempPath: spoolPath });
    assert.throws(() => validateBackupEntries(files, { checksumsVerified: true }), /JSON inválido/);
    await assert.rejects(() => fs.access(spoolPath));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('rejects row values incompatible with PostgreSQL data_type and udt_name', () => {
  assert.throws(() => assertRowsMatchSchema(
    new Map([['app_users', [{ id: 'not-an-integer' }]]]),
    [{
      table_name: 'app_users',
      column_name: 'id',
      data_type: 'bigint',
      udt_name: 'int8',
      is_nullable: 'NO'
    }]
  ), /Valor incompatível com o tipo SQL/);
});

test('rejects an inconsistent PostgreSQL data_type and udt_name pair', () => {
  assert.throws(() => assertRowsMatchSchema(
    new Map([['app_users', []]]),
    [{
      table_name: 'app_users',
      column_name: 'id',
      data_type: 'bigint',
      udt_name: 'text',
      is_nullable: 'NO'
    }]
  ), /Tipo SQL e udt_name incompatíveis/);
});


test('accepts PostgreSQL bigint values serialized as decimal strings', () => {
  assert.doesNotThrow(() => assertRowsMatchSchema(
    new Map([['app_users', [{ id: '9223372036854775807' }]]]),
    [{
      table_name: 'app_users',
      column_name: 'id',
      data_type: 'bigint',
      udt_name: 'int8',
      is_nullable: 'NO'
    }]
  ));
});
