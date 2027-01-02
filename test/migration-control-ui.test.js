import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const dashboard = read('../public/index.html');
const settings = read('../public/settings.html');
const settingsScript = read('../public/settings.js');
const migrationControl = read('../public/migration-control.html');
const route = read('../src/migration-control.js');

test('normal dashboard does not expose development database migration controls', () => {
  assert.ok(!dashboard.includes('apply-migration'));
  assert.ok(!dashboard.includes('migration-card'));
  assert.ok(!dashboard.includes('/internal/migrations/apply'));
});

test('migration action is located in settings and gated by server authorization', () => {
  assert.ok(settings.includes('id="applyMigration"'));
  assert.ok(settingsScript.includes('/internal/migrations/status'));
  assert.ok(settingsScript.includes("window.location.assign('/migration-control.html')"));
  assert.ok(!settingsScript.includes('/internal/migrations/apply'));
  assert.ok(settingsScript.includes('window.confirm('));
  assert.ok(settingsScript.includes('x-csrf-token'));
  assert.ok(route.includes("migrationControlRouter.get('/status'"));
  assert.ok(route.includes('MIGRATION_ALLOWED_USER_ID'));
  assert.ok(route.includes('proposalLifecycleReady'));
  assert.ok(route.includes('ga4_pageviews_ready'));
  assert.ok(settingsScript.includes('data.ga4PageviewsReady'));
  assert.ok(route.includes('proposal_backup_integrity_ready'));
  assert.ok(route.includes('proposalBackupIntegrityReady'));
  assert.ok(settingsScript.includes('data.proposalBackupIntegrityReady'));
  assert.ok(route.includes('014_pagespeed_batches.sql'));
  assert.ok(route.includes('pagespeedBatchesReady'));
  assert.ok(settingsScript.includes('data.pagespeedBatchesReady'));
  assert.ok(settingsScript.includes('014_pagespeed_batches.sql'));
  assert.ok(settings.includes('Backups antigos permanecem como não verificados'));
  assert.ok(settings.includes('não calcula hashes retroativos'));
});

test('migration status endpoint does not disclose details to unauthorized users', () => {
  const unauthorizedBranch = route.indexOf("return res.json({ authorized: false, proposalLifecycleReady: null });");
  const databaseQuery = route.indexOf("SELECT pg_get_constraintdef");
  assert.ok(unauthorizedBranch > 0);
  assert.ok(databaseQuery > unauthorizedBranch);
});

test('migration status tracks all editorial migrations through 030 in API and settings UI', () => {
  const migrations = [
    '001_initial.sql',
    '002_editorial_sync.sql',
    '003_proposal_lifecycle_states.sql',
    '020_editorial_html_architecture.sql',
    '021_editorial_draft_architecture_pin.sql',
    '022_editorial_html_architecture_scopes.sql',
    '023_editorial_research_sessions.sql',
    '024_editorial_media_assets.sql',
    '025_editorial_mcp_oauth_grants.sql',
    '026_editorial_mcp_authorization_requests.sql',
    '027_editorial_selected_blog.sql',
    '028_editorial_draft_css_position.sql',
    '029_editorial_media_slot_confirmation.sql',
    '030_editorial_assets_per_blog.sql',
    '034_tenant_ownership_constraints.sql',
    '035_blogger_theme_architectures.sql',
    '036_blogger_oauth_pending_states.sql',
    '037_post_backup_verification_failed.sql'
  ];
  for (const migration of migrations) {
    assert.ok(route.includes(migration), `API status must track ${migration}`);
    assert.ok(settingsScript.includes(migration), `settings UI must identify ${migration}`);
  }
});

test('migration readiness includes global Blogger profiles and verified editorial issue lifecycle', async () => {
  const source = await read('../src/migration-control.js');
  assert.ok(source.includes("filename='032_editorial_blog_profiles.sql'"));
  assert.ok(source.includes("filename='033_editorial_issue_states.sql'"));
  assert.ok(source.includes('editorialBlogProfilesReady'));
  assert.ok(source.includes('editorialIssueStatesReady'));
  assert.ok(source.includes('!editorialBlogProfilesReady || !editorialIssueStatesReady'));
  assert.ok(settingsScript.includes('data.editorialBlogProfilesReady'));
  assert.ok(settingsScript.includes('data.editorialIssueStatesReady'));
  assert.ok(settingsScript.includes('032_editorial_blog_profiles.sql'));
  assert.ok(settingsScript.includes('033_editorial_issue_states.sql'));
});

test('migration readiness exposes database-enforced tenant ownership protection', () => {
  assert.ok(route.includes("filename='034_tenant_ownership_constraints.sql'"));
  assert.ok(route.includes('tenantOwnershipConstraintsReady'));
  assert.ok(route.includes('!tenantOwnershipConstraintsReady'));
  assert.ok(settingsScript.includes('data.tenantOwnershipConstraintsReady'));
  assert.ok(settingsScript.includes('034_tenant_ownership_constraints.sql'));
  assert.ok(settingsScript.includes('proteção de propriedade por usuário e Blogger'));
});

test('recovery migration notice cannot silently apply every pending migration', async () => {
  const recovery = read('../public/recovery-migration.js');
  assert.ok(recovery.includes("href = '/migration-control.html'"));
  assert.ok(recovery.includes('Revisar todas as migrations pendentes'));
  assert.ok(!recovery.includes("fetch('/internal/migrations/apply'"));
  assert.ok(recovery.includes('inclusive isolamento de usuários, arquitetura do tema e OAuth'));
});

test('settings readiness tracks Blogger theme and OAuth schemas before marking the database current', () => {
  assert.ok(route.includes("filename='035_blogger_theme_architectures.sql'"));
  assert.ok(route.includes("filename='036_blogger_oauth_pending_states.sql'"));
  assert.ok(settingsScript.includes('data.bloggerThemeArchitecturesReady'));
  assert.ok(settingsScript.includes('data.bloggerOAuthPendingStatesReady'));
  assert.ok(settingsScript.includes('data.postBackupVerificationFailedReady'));
  assert.ok(settingsScript.includes('035_blogger_theme_architectures.sql'));
  assert.ok(settingsScript.includes('036_blogger_oauth_pending_states.sql'));
  assert.ok(settingsScript.includes('data.postBackupVerificationFailedReady'));
  assert.ok(settingsScript.includes('037_post_backup_verification_failed.sql'));
  assert.ok(settingsScript.includes('A estrutura para registrar falha de verificação do backup de artigos está pendente (migração 037).'));
});


test('migration execution requires server-validated safety acknowledgements, not only browser checkboxes', async () => {
  const migrationPage = await read('../public/migration-control.html');
  assert.ok(route.includes('const confirmations = req.body || {}'));
  assert.ok(route.includes('confirmations.backupVerified !== true'));
  assert.ok(route.includes('confirmations.preflightVerified !== true'));
  assert.ok(route.includes('confirmations.restoreVerified !== true'));
  assert.ok(route.includes('confirmations.bloggerCoverageVerified !== true'));
  assert.ok(route.includes('confirmations.exportReconciled !== true'));
  assert.ok(route.includes("'bloggerCoverageVerified', 'exportReconciled'"));
  assert.ok(migrationPage.includes('cinco conferências de segurança'));
  assert.ok(migrationPage.includes('todos os blogs'));
  assert.ok(migrationPage.includes('export reconciliado'));
  assert.ok(migrationPage.includes('bloggerCoverageVerified:document.getElementById'));
  assert.ok(migrationPage.includes('exportReconciled:document.getElementById'));
  assert.ok(route.includes("error: 'migration_safety_confirmations_required'"));
  assert.ok(migrationPage.includes('backupVerified:document.getElementById'));
  assert.ok(migrationPage.includes('preflightVerified:document.getElementById'));
  assert.ok(migrationPage.includes('restoreVerified:document.getElementById'));
  assert.ok(migrationPage.includes('Executar TODAS as migrations pendentes'));
});


test('controlled migration runner verifies the complete pending plan and never applies older unrelated migrations', async () => {
  const database = await read('../src/db.js');
  const migrationPage = await read('../public/migration-control.html');
  assert.ok(database.includes('export async function getMigrationPlan()'));
  assert.ok(database.includes('SELECT filename FROM schema_migrations'));
  assert.ok(route.includes('getMigrationPlan()'));
  assert.ok(route.includes('expectedPendingMigrations'));
  assert.ok(route.includes("error: 'migration_plan_changed'"));
  assert.ok(route.includes("error: 'unreviewed_migrations_pending'"));
  assert.ok(route.includes("'034_tenant_ownership_constraints.sql'"));
  assert.ok(route.includes("'035_blogger_theme_architectures.sql'"));
  assert.ok(route.includes("'036_blogger_oauth_pending_states.sql'"));
  assert.ok(route.includes('await migrate({ only: plan.pending })'));
  assert.ok(!route.includes('for (const filename of plan.pending)'));
  assert.ok(database.includes('const requestedFiles = only === null ? allFiles : (Array.isArray(only) ? only : [only])'));
  assert.ok(database.includes('new Set(requestedFiles).size !== requestedFiles.length'));
  assert.ok(migrationPage.includes('pendingMigrations = Array.isArray(plan.pending)'));
  assert.ok(migrationPage.includes('plan.ledgerReady === true'));
  assert.ok(migrationPage.includes('expectedPendingMigrations:pendingMigrations'));
  assert.ok(migrationPage.includes('Há migrations anteriores/adicionais pendentes'));
});


test('settings readiness includes all foundational database migrations', () => {
  assert.ok(route.includes("filename='001_initial.sql'"));
  assert.ok(route.includes("filename='002_editorial_sync.sql'"));
  assert.ok(route.includes("filename='003_proposal_lifecycle_states.sql'"));
  assert.ok(route.includes('initialSchemaReady'));
  assert.ok(route.includes('editorialSyncReady'));
  assert.ok(route.includes('proposalLifecycleMigrationReady'));
  assert.ok(settingsScript.includes('data.initialSchemaReady'));
  assert.ok(settingsScript.includes('data.editorialSyncReady'));
  assert.ok(settingsScript.includes('data.proposalLifecycleMigrationReady'));
});

test('settings offers a manual read-only remote Blogger coverage check and renders API values as text', () => {
  assert.ok(settings.includes('id="bloggerBackupCoverage"'));
  assert.ok(settings.includes('id="runBloggerCoverage"'));
  assert.ok(settings.includes('Vitanique'));
  assert.ok(settingsScript.includes("fetch('/api/integrations/blogger/backup-coverage'"));
  assert.ok(settingsScript.includes('document.createElement'));
  assert.ok(settingsScript.includes('heading.textContent'));
  assert.ok(settingsScript.includes('detail.textContent'));
  assert.ok(settingsScript.includes('Nenhum conteúdo foi baixado, salvo ou sincronizado.'));
});

test('database backup description explicitly distinguishes local database export from Blogger content and theme exports', () => {
  assert.ok(settings.includes('banco de dados interno'));
  assert.ok(settings.includes('não é um pacote de exportação integral dos artigos e páginas publicados no Blogger'));
  assert.ok(settings.includes('nem do XML do tema'));
});


test('migration 037 is tracked by readiness and included in the explicitly allowed migration plan', () => {
  assert.ok(route.includes("filename='037_post_backup_verification_failed.sql'"));
  assert.ok(route.includes('postBackupVerificationFailedReady'));
  assert.ok(route.includes('!postBackupVerificationFailedReady'));
  assert.ok(route.includes("'037_post_backup_verification_failed.sql'"));
  assert.ok(settingsScript.includes('037_post_backup_verification_failed.sql'));
  assert.ok(settingsScript.includes('data.postBackupVerificationFailedReady'));
  assert.ok(migrationControl.includes('037 — estado de verificação do backup de artigos'));
  assert.ok(migrationControl.includes('Plano limitado às migrations 034–037.'));
  assert.ok(migrationControl.includes('executar as migrations 034–037 pendentes?'));
  assert.ok(migrationControl.includes('a 037 permite registrar quando a verificação de gravação de um backup de artigo falha'));
});

test('migration readiness reports advanced Layout, editorial intelligence and monetization migrations without enabling execution', async () => {
  const routeSource = await read('../src/migration-control.js');
  const migrationPage = await read('../public/migration-control.html');
  const settingsSource = await read('../public/settings.js');
  for (const migration of [
    '038_guided_layout_capture_vault.sql',
    '039_guided_layout_capture_reservations.sql',
    '041_guided_layout_capture_runs.sql',
    '042_remove_per_mission_capture_ceiling.sql',
    '043_layout_camera_companion_upload_tokens.sql',
    '044_remove_layout_mission_count_ceiling.sql',
    '045_layout_camera_vision_validations.sql',
    '046_layout_camera_companion_controls.sql',
    '047_editorial_intelligence_knowledge.sql',
    '048_adsense_observatory_collective_learning.sql',
    '049_external_ai_monetization_research.sql',
    '050_layout_companion_observations.sql'
  ]) assert.ok(routeSource.includes(migration), 'status must recognize ' + migration);
  assert.ok(routeSource.includes('pendingAdvancedMigrationFiles'));
  assert.ok(routeSource.includes('advancedMigrationsReady'));
  assert.ok(routeSource.includes('|| !advancedMigrationsReady'));
  assert.ok(settingsSource.includes('data.advancedMigrationsReady'));
  assert.ok(settingsSource.includes('data.pendingAdvancedMigrationFiles'));
  assert.ok(migrationPage.includes("'034_tenant_ownership_constraints.sql'"));
  assert.ok(migrationPage.includes("'037_post_backup_verification_failed.sql'"));
  assert.ok(!migrationPage.includes("'047_editorial_intelligence_knowledge.sql'"));
});
