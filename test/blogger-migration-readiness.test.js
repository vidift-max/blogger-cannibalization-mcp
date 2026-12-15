import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration readiness reports Blogger theme and incremental OAuth schemas independently', async () => {
  const source = await read('../src/migration-control.js');
  assert.ok(source.includes("filename='035_blogger_theme_architectures.sql'"));
  assert.ok(source.includes("filename='036_blogger_oauth_pending_states.sql'"));
  assert.ok(source.includes('bloggerThemeArchitecturesReady'));
  assert.ok(source.includes('bloggerOAuthPendingStatesReady'));
  assert.ok(source.includes('!bloggerThemeArchitecturesReady'));
  assert.ok(source.includes('!bloggerOAuthPendingStatesReady'));
});

test('Blogger migrations are additive, tenant-scoped and do not alter existing Blogger content', async () => {
  const theme = await read('../db/migrations/035_blogger_theme_architectures.sql');
  const oauth = await read('../db/migrations/036_blogger_oauth_pending_states.sql');
  assert.ok(theme.includes('CREATE TABLE IF NOT EXISTS blogger_theme_architectures'));
  assert.ok(theme.includes('FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id)'));
  assert.ok(theme.includes('encrypted_xml TEXT NOT NULL'));
  assert.ok(theme.includes('source_sha256 CHAR(64) NOT NULL'));
  assert.ok(!/\b(?:UPDATE|DELETE|TRUNCATE)\s+(?:FROM\s+)?(?:posts|pages|blogs)\b/i.test(theme));
  assert.ok(oauth.includes('CREATE TABLE IF NOT EXISTS oauth_pending_states'));
  assert.ok(oauth.includes('REFERENCES app_users(id) ON DELETE CASCADE'));
  assert.ok(oauth.includes("purpose IN ('blogger_write')"));
  assert.ok(!/\b(?:UPDATE|DELETE|TRUNCATE)\s+(?:FROM\s+)?(?:posts|pages|blogs|oauth_tokens)\b/i.test(oauth));
});

test('manual migration screen displays 034–037 readiness without auto-running migrations', async () => {
  const page = await read('../public/migration-control.html');
  assert.ok(page.includes("fetch('/internal/migrations/status'"));
  assert.ok(page.includes('tenantOwnershipConstraintsReady'));
  assert.ok(page.includes('bloggerThemeArchitecturesReady'));
  assert.ok(page.includes('bloggerOAuthPendingStatesReady'));
  assert.ok(page.includes('Plano limitado às migrations 034–037.'));
  assert.ok(page.includes('estas caixas registram a confirmação do administrador'));
  assert.ok(page.includes('não consegue verificar automaticamente um snapshot externo do Neon'));
  assert.ok(page.includes('037 permite registrar quando a verificação de gravação de um backup de artigo falha'));
  assert.ok(page.includes('037_post_backup_verification_failed.sql'));
  assert.ok(page.includes('Há migrations anteriores/adicionais pendentes'));
  assert.ok(page.includes("fetch('/internal/migrations/apply'"));
  assert.ok(page.includes("method:'POST'"));
  for (const id of ['backupVerified','preflightVerified','restoreVerified']) assert.ok(page.includes('id="' + id + '"'));
  assert.ok(page.includes('gateIds.every'));
  assert.ok(page.includes('!readinessVerified'));
  assert.ok(page.includes('readiness.authorized === true'));
  assert.ok(page.includes('migrations-034-036-readonly.sql'));
  assert.ok(page.includes('Não use produção para esse teste.'));
});
