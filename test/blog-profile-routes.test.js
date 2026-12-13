import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('profile API is scoped to the authenticated user and persisted selected Blogger',async()=>{
 const routes=await readFile(new URL('../src/routes.js',import.meta.url),'utf8');
 const start=routes.indexOf('async function requireSelectedProfileBlog');
 const end=routes.indexOf("router.post(\n  '/blogs/:blogId/analyze'",start);
 const block=routes.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.match(block,/b\.user_id=\$2/);
 assert.match(block,/s\.user_id=b\.user_id AND s\.blog_id=b\.id/);
 assert.match(block,/WHERE user_id=\$1 AND blog_id=\$2/);
 assert.match(block,/confirmed_profile=editorial_blog_profiles\.confirmed_profile \|\| EXCLUDED\.confirmed_profile/);
 assert.match(block,/LIMIT 4001/);
 assert.match(block,/blog_profile_migration_pending/);
});

test('profile inference keeps detected and confirmed fields separate',async()=>{
 const migration=await readFile(new URL('../db/migrations/032_editorial_blog_profiles.sql',import.meta.url),'utf8');
 assert.match(migration,/PRIMARY KEY \(user_id, blog_id\)/);
 assert.match(migration,/FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
 assert.match(migration,/detected_profile JSONB/);
 assert.match(migration,/confirmed_profile JSONB/);
});
