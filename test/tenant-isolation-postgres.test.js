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
         '024_plans_subscriptions_usage.sql',
         '025_active_blogger_selection.sql'
       ) ORDER BY filename`
    );
    assert.equal(migrations.rowCount, 4);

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
    const blogA2 = (await query(
      'INSERT INTO blogs(user_id,blogger_blog_id,name,url) VALUES($1,$2,$3,$4) RETURNING id',
      [userA, 'blog-a2-' + suffix, 'Tenant A second blog', 'https://tenant-a2.example']
    )).rows[0].id;

    const initiallyActive = await query(
      'SELECT id FROM blogs WHERE user_id=$1 AND is_active=TRUE',
      [userA]
    );
    assert.equal(initiallyActive.rowCount, 0, 'new accounts must explicitly select a Blogger');

    await query('UPDATE blogs SET is_active=TRUE WHERE id=$1 AND user_id=$2', [blogA, userA]);
    await query('UPDATE blogs SET is_active=TRUE WHERE id=$1 AND user_id=$2', [blogB, userB]);
    await assert.rejects(
      query('UPDATE blogs SET is_active=TRUE WHERE id=$1 AND user_id=$2', [blogA2, userA]),
      error => error.code === '23505'
    );
    const activeCounts = await query(
      'SELECT user_id,count(*)::int AS active_count FROM blogs WHERE user_id=ANY($1::bigint[]) AND is_active=TRUE GROUP BY user_id ORDER BY user_id',
      [[userA, userB]]
    );
    assert.deepEqual(activeCounts.rows.map(row => Number(row.active_count)), [1, 1]);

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

    await query('UPDATE blogs SET is_active=FALSE WHERE id=$1 AND user_id=$2', [blogA, userA]);
    await query('UPDATE blogs SET is_active=TRUE WHERE id=$1 AND user_id=$2', [blogA2, userA]);
    const preservedPost = await query('SELECT id FROM posts WHERE id=$1 AND user_id=$2 AND blog_id=$3', [postA, userA, blogA]);
    assert.equal(preservedPost.rowCount, 1, 'switching active Blogger must preserve the old blog catalog');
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
