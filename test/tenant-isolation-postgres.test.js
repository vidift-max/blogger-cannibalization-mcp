import test from 'node:test';
import assert from 'node:assert/strict';

const databaseUrl = process.env.TENANT_TEST_DATABASE_URL;

test('PostgreSQL applies tenant migrations and rejects cross-owner relationships', {
  skip: !databaseUrl ? 'requires TENANT_TEST_DATABASE_URL' : false
}, async () => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  const { pool, migrate, query } = await import('../src/db.js');
  try {
    await migrate();
    const migrations = await query(
      `SELECT filename FROM schema_migrations
       WHERE filename IN (
         '022_tenant_isolation_constraints.sql',
         '023_editorial_mcp_credentials.sql',
         '024_plans_subscriptions_usage.sql'
       ) ORDER BY filename`
    );
    assert.equal(migrations.rowCount, 3);

    const suffix = Date.now().toString();
    const userA = (await query(
      'INSERT INTO app_users(google_sub,email) VALUES($1,$2) RETURNING id',
      ['tenant-a-' + suffix, 'tenant-a-' + suffix + '@example.test']
    )).rows[0].id;
    const userB = (await query(
      'INSERT INTO app_users(google_sub,email) VALUES($1,$2) RETURNING id',
      ['tenant-b-' + suffix, 'tenant-b-' + suffix + '@example.test']
    )).rows[0].id;
    const blogA = (await query(
      'INSERT INTO blogs(user_id,blogger_blog_id,name,url) VALUES($1,$2,$3,$4) RETURNING id',
      [userA, 'blog-a-' + suffix, 'Tenant A', 'https://tenant-a.example']
    )).rows[0].id;
    const blogB = (await query(
      'INSERT INTO blogs(user_id,blogger_blog_id,name,url) VALUES($1,$2,$3,$4) RETURNING id',
      [userB, 'blog-b-' + suffix, 'Tenant B', 'https://tenant-b.example']
    )).rows[0].id;

    await assert.rejects(
      query(
        'INSERT INTO posts(user_id,blog_id,blogger_post_id,title) VALUES($1,$2,$3,$4)',
        [userA, blogB, 'cross-post-' + suffix, 'Cross tenant']
      ),
      error => error.constraint === 'posts_blog_owner_fk'
    );

    const postA = (await query(
      'INSERT INTO posts(user_id,blog_id,blogger_post_id,title) VALUES($1,$2,$3,$4) RETURNING id',
      [userA, blogA, 'post-a-' + suffix, 'Tenant A post']
    )).rows[0].id;
    const postB = (await query(
      'INSERT INTO posts(user_id,blog_id,blogger_post_id,title) VALUES($1,$2,$3,$4) RETURNING id',
      [userB, blogB, 'post-b-' + suffix, 'Tenant B post']
    )).rows[0].id;

    await assert.rejects(
      query(
        'INSERT INTO post_backups(user_id,post_id,previous_html,proposed_html) VALUES($1,$2,$3,$4)',
        [userB, postA, '<p>A</p>', '<p>changed</p>']
      ),
      error => error.constraint === 'post_backups_post_owner_fk'
    );

    await assert.rejects(
      query(
        `INSERT INTO editorial_drafts(user_id,blog_id,content_type,title,content_json,rendered_html)
         VALUES($1,$2,'article','Cross tenant','{}'::jsonb,'<p>draft</p>')`,
        [userA, blogB]
      ),
      error => error.constraint === 'editorial_drafts_blog_owner_fk'
    );

    const batchA = (await query(
      'INSERT INTO correction_batches(user_id,blog_id,name) VALUES($1,$2,$3) RETURNING id',
      [userA, blogA, 'Tenant A batch']
    )).rows[0].id;
    await assert.rejects(
      query(
        `INSERT INTO correction_batch_items(batch_id,post_id,user_id,status)
         VALUES($1,$2,$3,'pending')`,
        [batchA, postB, userA]
      ),
      error => error.constraint === 'correction_items_post_owner_fk'
    );

    const freePlan = await query("SELECT max_blogs,max_mcp_credentials FROM plans WHERE plan_key='free'");
    assert.equal(Number(freePlan.rows[0].max_blogs), 1);
    assert.equal(Number(freePlan.rows[0].max_mcp_credentials), 1);
  } finally {
    await pool.end();
  }
});
