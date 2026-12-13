import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

const databaseUrl = process.env.TENANT_TEST_DATABASE_URL;

test('PostgreSQL isolates Blogger catalog and reusable HTML architecture by user and selected blog', {
  skip: !databaseUrl && 'TENANT_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Client } = pg;
  const client = new Client({ connectionString: databaseUrl });
  const schema = `tenant_isolation_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);

    const migrationDir = join(process.cwd(), 'db/migrations');
    const migrations = (await readdir(migrationDir))
      .filter(file => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
      .sort();
    assert.ok(migrations.length >= 21, 'all current schema migrations must be included');
    for (const file of migrations) {
      try {
        await client.query(await readFile(join(migrationDir, file), 'utf8'));
      } catch (error) {
        error.message = 'Migration ' + file + ' failed: ' + error.message;
        throw error;
      }
    }
    // Assert that every newer tenant-owned subsystem has a database-enforced
    // composite (blog_id,user_id) ownership FK, not only application filters.
    const ownershipConstraints = await client.query(
      `SELECT constraint_info.conname
       FROM pg_constraint constraint_info
       JOIN pg_class relation_info ON relation_info.oid=constraint_info.conrelid
       JOIN pg_namespace namespace_info ON namespace_info.oid=relation_info.relnamespace
       WHERE namespace_info.nspname=$1 AND constraint_info.contype='f'`,
      [schema]
    );
    const enforcedOwnership = new Set(ownershipConstraints.rows.map(row => row.conname));
    for (const constraint of [
      'editorial_selected_blogs_owner_fk',
      'editorial_html_architecture_blog_owner_fk',
      'editorial_asset_library_blog_owner_fk',
      'editorial_media_assets_blog_owner_fk',
      'editorial_media_assets_draft_owner_fk',
      'editorial_mcp_code_blog_owner_fk',
      'editorial_mcp_refresh_blog_owner_fk',
      'editorial_mcp_access_blog_owner_fk',
      'editorial_mcp_request_blog_owner_fk',
      'editorial_auto_apply_blog_owner_fk',
      'editorial_blog_profiles_blog_owner_fk',
      'editorial_issue_states_blog_owner_fk'
    ]) {
      assert.ok(enforcedOwnership.has(constraint),
        'database must enforce tenant ownership through ' + constraint);
    }

    const cssPlacementSchema = await client.query(
      `SELECT column_default,is_nullable FROM information_schema.columns
       WHERE table_schema=$1 AND table_name='editorial_drafts' AND column_name='custom_css_position'`,
      [schema]
    );
    assert.equal(cssPlacementSchema.rowCount, 1, 'migration 028 must add the CSS placement column');
    assert.match(cssPlacementSchema.rows[0].column_default, /final/);
    assert.equal(cssPlacementSchema.rows[0].is_nullable, 'NO');

    await client.query(`
      INSERT INTO app_users (id, google_sub, email) VALUES
        (71001, 'tenant-a-ci', 'tenant-a@example.invalid'),
        (71002, 'tenant-b-ci', 'tenant-b@example.invalid')
    `);
    await client.query(`
      INSERT INTO blogs (id, user_id, blogger_blog_id, name, url) VALUES
        (81001, 71001, 'blog-a-1', 'A Blog One', 'https://a-one.example.invalid'),
        (81002, 71001, 'blog-a-2', 'A Blog Two', 'https://a-two.example.invalid'),
        (82001, 71002, 'blog-b-1', 'B Blog One', 'https://b-one.example.invalid')
    `);
    await client.query(`
      INSERT INTO editorial_selected_blogs(user_id,blog_id) VALUES
        (71001,81001),(71002,82001)
    `);
    const initialSelections = await client.query(
      'SELECT user_id,blog_id FROM editorial_selected_blogs ORDER BY user_id'
    );
    assert.deepEqual(initialSelections.rows.map(row => [row.user_id, row.blog_id]), [
      ['71001', '81001'], ['71002', '82001']
    ]);

    await client.query(`
      INSERT INTO editorial_selected_blogs(user_id,blog_id) VALUES(71001,81002)
      ON CONFLICT(user_id) DO UPDATE SET blog_id=EXCLUDED.blog_id,updated_at=now()
    `);
    const switched = await client.query(
      'SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1',
      [71001]
    );
    assert.equal(switched.rows.length, 1);
    assert.equal(switched.rows[0].blog_id, '81002');
    await assert.rejects(
      client.query('INSERT INTO editorial_selected_blogs(user_id,blog_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET blog_id=EXCLUDED.blog_id', [71001, 82001]),
      /foreign key/i
    );
    const tenantBSelection = await client.query(
      'SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$1',
      [71002]
    );
    assert.equal(tenantBSelection.rows[0].blog_id, '82001');

    await client.query(`
      INSERT INTO posts (id, user_id, blog_id, blogger_post_id, title) VALUES
        (91001, 71001, 81001, 'post-a1', 'A private article'),
        (91002, 71001, 81002, 'post-a2', 'A second blog article'),
        (92001, 71002, 82001, 'post-b1', 'B private article')
    `);
    await client.query(`
      INSERT INTO pages (id, user_id, blog_id, blogger_page_id, title) VALUES
        (93001, 71001, 81001, 'page-a1', 'A private page'),
        (94001, 71002, 82001, 'page-b1', 'B private page')
    `);
    await client.query(`
      INSERT INTO editorial_html_architecture_versions
        (id, user_id, blog_id, version_no, content_type, structure, structure_sha256, is_active)
      VALUES
        (95001, 71001, 81001, 1, 'both', '{"layout":"tenant-a-blog-one"}', repeat('a',64), TRUE),
        (95002, 71001, 81002, 1, 'both', '{"layout":"tenant-a-blog-two"}', repeat('c',64), TRUE),
        (96001, 71002, 82001, 1, 'both', '{"layout":"tenant-b"}', repeat('b',64), TRUE)
    `);
    await client.query(`
      INSERT INTO editorial_asset_library_versions
        (id, user_id, blog_id, version_no, css, js, design_tokens, is_active)
      VALUES
        (97001, 71001, 81001, 1, '.blog-one{}', '', '{}'::jsonb, TRUE),
        (97002, 71001, 81002, 1, '.blog-two{}', '', '{}'::jsonb, TRUE),
        (98001, 71002, 82001, 1, '.tenant-b{}', '', '{}'::jsonb, TRUE)
    `);

    const selectedBlogId = 81001;
    const corpus = await client.query(`
      SELECT p.id::text AS id, p.title, 'article'::text AS document_type
      FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
      WHERE p.user_id=$1 AND p.blog_id=$2
      UNION ALL
      SELECT pg.id::text AS id, pg.title, 'page'::text AS document_type
      FROM pages pg JOIN blogs b ON b.id=pg.blog_id AND b.user_id=pg.user_id
      WHERE pg.user_id=$1 AND pg.blog_id=$2
      ORDER BY title
    `, [71001, selectedBlogId]);
    assert.deepEqual(corpus.rows.map(row => row.title), ['A private article', 'A private page']);

    const otherTenant = await client.query(`
      SELECT p.id FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
      WHERE p.user_id=$1 AND p.blog_id=$2
    `, [71002, selectedBlogId]);
    assert.equal(otherTenant.rowCount, 0);

    const otherBlogSameTenant = await client.query(`
      SELECT p.id FROM posts p JOIN blogs b ON b.id=p.blog_id AND b.user_id=p.user_id
      WHERE p.user_id=$1 AND p.blog_id=$2
    `, [71001, selectedBlogId]);
    assert.deepEqual(otherBlogSameTenant.rows.map(row => row.id), ['91001']);

    const architecture = await client.query(`
      SELECT structure FROM editorial_html_architecture_versions
      WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE
    `, [71001, 81001]);
    assert.deepEqual(architecture.rows, [{ structure: { layout: 'tenant-a-blog-one' } }]);
    const otherBlogArchitecture = await client.query(`
      SELECT structure FROM editorial_html_architecture_versions
      WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE
    `, [71001, 81002]);
    assert.deepEqual(otherBlogArchitecture.rows, [{ structure: { layout: 'tenant-a-blog-two' } }]);
    const blogAssets = await client.query(`
      SELECT css FROM editorial_asset_library_versions
      WHERE user_id=$1 AND blog_id=$2 AND is_active=TRUE
    `, [71001, 81001]);
    assert.deepEqual(blogAssets.rows, [{ css: '.blog-one{}' }]);
  } finally {
    try {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } catch {}
    await client.end();
  }
});
