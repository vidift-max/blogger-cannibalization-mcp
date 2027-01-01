import express from 'express';
import { pool, migrate, getMigrationPlan } from './db.js';
import { sha256, safeEqual } from './security.js';
import { isMigrationAuthorized } from './migration-auth.js';

export const migrationControlRouter = express.Router();

const attempts = new Map();

async function requireUser(req, res, next) {
  try {
    const sid = req.cookies?.sid;
    if (!sid) return res.status(401).json({ error: 'not_authenticated' });

    const result = await pool.query(
      `SELECT u.id, s.csrf_hash
       FROM user_sessions s
       JOIN app_users u ON u.id=s.user_id
       WHERE s.id_hash=$1 AND s.expires_at>now()`,
      [sha256(sid)]
    );

    if (!result.rowCount) return res.status(401).json({ error: 'session_expired' });
    req.migrationUser = result.rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function requireCsrf(req, res, next) {
  const token = req.get('x-csrf-token');
  if (!token || !safeEqual(sha256(token), req.migrationUser.csrf_hash)) {
    return res.status(403).json({ error: 'csrf_invalid' });
  }
  next();
}

migrationControlRouter.get('/status', requireUser, async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const authorized = isMigrationAuthorized(
    req.migrationUser.id,
    process.env.MIGRATION_ALLOWED_USER_ID
  );

  if (!authorized) {
    return res.json({ authorized: false, proposalLifecycleReady: null });
  }

  try {
    const migrationPlan = await getMigrationPlan();
    const result = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conrelid=to_regclass('public.post_backups')
         AND conname='post_backups_status_check'`
    );
    const definition = result.rows[0]?.definition || '';
    const proposalLifecycleReady = definition.includes('applying') && definition.includes('restoring');
    // A legacy/restored Neon database may not yet have the migration ledger.
    // Treat that state as pending instead of failing the status endpoint; the
    // explicit POST /apply runner creates the ledger under its advisory lock.
    const ledger = await pool.query(
      `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ready`
    );
    const migration = ledger.rows[0]?.ready
      ? await pool.query(
          `SELECT
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='001_initial.sql') AS initial_schema_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='002_editorial_sync.sql') AS editorial_sync_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='003_proposal_lifecycle_states.sql') AS proposal_lifecycle_migration_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='004_internal_page_labels.sql') AS internal_page_labels_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='005_ga4_pageviews.sql') AS ga4_pageviews_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='006_search_console_indexing.sql') AS search_console_indexing_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='007_search_console_inspection_errors.sql') AS search_console_inspection_errors_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='008_on_page_audit_runs.sql') AS on_page_audit_runs_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='009_search_console_redirect_diagnostics.sql') AS search_console_redirect_diagnostics_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='010_indexing_recovery.sql') AS indexing_recovery_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='011_indexing_remediation_actions.sql') AS indexing_remediation_actions_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='012_pagespeed_reports.sql') AS pagespeed_reports_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='013_proposal_backup_integrity.sql') AS proposal_backup_integrity_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='014_pagespeed_batches.sql') AS pagespeed_batches_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='015_page_proposal_backups.sql') AS page_proposal_backups_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='016_catalog_schema_reconciliation.sql') AS catalog_schema_reconciliation_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='017_editorial_drafts.sql') AS editorial_drafts_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='018_editorial_draft_assets.sql') AS editorial_draft_assets_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='019_editorial_global_asset_library.sql') AS editorial_global_asset_library_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='020_editorial_html_architecture.sql') AS editorial_html_architecture_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='021_editorial_draft_architecture_pin.sql') AS editorial_draft_architecture_pin_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='022_editorial_html_architecture_scopes.sql') AS editorial_html_architecture_scopes_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='023_editorial_research_sessions.sql') AS editorial_research_sessions_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='024_editorial_media_assets.sql') AS editorial_media_assets_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='025_editorial_mcp_oauth_grants.sql') AS editorial_mcp_oauth_grants_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='026_editorial_mcp_authorization_requests.sql') AS editorial_mcp_authorization_requests_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='027_editorial_selected_blog.sql') AS editorial_selected_blog_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='028_editorial_draft_css_position.sql') AS editorial_draft_css_position_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='029_editorial_media_slot_confirmation.sql') AS editorial_media_slot_confirmation_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='030_editorial_assets_per_blog.sql') AS editorial_assets_per_blog_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='031_editorial_auto_apply_queue.sql') AS editorial_auto_apply_queue_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='032_editorial_blog_profiles.sql') AS editorial_blog_profiles_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='033_editorial_issue_states.sql') AS editorial_issue_states_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='034_tenant_ownership_constraints.sql') AS tenant_ownership_constraints_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='035_blogger_theme_architectures.sql') AS blogger_theme_architectures_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='036_blogger_oauth_pending_states.sql') AS blogger_oauth_pending_states_ready,
             EXISTS(SELECT 1 FROM schema_migrations WHERE filename='037_post_backup_verification_failed.sql') AS post_backup_verification_failed_ready`
        )
      : { rows: [{
          initial_schema_ready: false,
          editorial_sync_ready: false,
          proposal_lifecycle_migration_ready: false,
          internal_page_labels_ready: false,
          ga4_pageviews_ready: false,
          search_console_indexing_ready: false,
          search_console_inspection_errors_ready: false,
          on_page_audit_runs_ready: false,
          search_console_redirect_diagnostics_ready: false,
          indexing_recovery_ready: false,
          indexing_remediation_actions_ready: false,
          pagespeed_reports_ready: false,
          proposal_backup_integrity_ready: false,
          pagespeed_batches_ready: false,
          page_proposal_backups_ready: false,
          catalog_schema_reconciliation_ready: false,
          editorial_drafts_ready: false,
          editorial_draft_assets_ready: false,
          editorial_global_asset_library_ready: false,
          editorial_html_architecture_ready: false,
          editorial_draft_architecture_pin_ready: false,
          editorial_html_architecture_scopes_ready: false,
          editorial_research_sessions_ready: false,
          editorial_media_assets_ready: false,
          editorial_mcp_oauth_grants_ready: false,
          editorial_mcp_authorization_requests_ready: false,
          editorial_selected_blog_ready: false,
          editorial_draft_css_position_ready: false,
          editorial_media_slot_confirmation_ready: false,
          editorial_assets_per_blog_ready: false,
          editorial_auto_apply_queue_ready: false,
          editorial_blog_profiles_ready: false,
          editorial_issue_states_ready: false,
          tenant_ownership_constraints_ready: false,
          blogger_theme_architectures_ready: false,
          blogger_oauth_pending_states_ready: false,
          post_backup_verification_failed_ready: false
        }] };
    const initialSchemaReady = migration.rows[0]?.initial_schema_ready === true;
    const editorialSyncReady = migration.rows[0]?.editorial_sync_ready === true;
    const proposalLifecycleMigrationReady = migration.rows[0]?.proposal_lifecycle_migration_ready === true;
    const internalPageLabelsReady = migration.rows[0]?.internal_page_labels_ready === true;
    const ga4PageviewsReady = migration.rows[0]?.ga4_pageviews_ready === true;
    const searchConsoleIndexingReady = migration.rows[0]?.search_console_indexing_ready === true;
    const searchConsoleInspectionErrorsReady = migration.rows[0]?.search_console_inspection_errors_ready === true;
    const onPageAuditRunsReady = migration.rows[0]?.on_page_audit_runs_ready === true;
    const searchConsoleRedirectDiagnosticsReady = migration.rows[0]?.search_console_redirect_diagnostics_ready === true;
    const indexingRecoveryReady = migration.rows[0]?.indexing_recovery_ready === true;
    const indexingRemediationActionsReady = migration.rows[0]?.indexing_remediation_actions_ready === true;
    const pagespeedReportsReady = migration.rows[0]?.pagespeed_reports_ready === true;
    const proposalBackupIntegrityReady = migration.rows[0]?.proposal_backup_integrity_ready === true;
    const pagespeedBatchesReady = migration.rows[0]?.pagespeed_batches_ready === true;
    const pageProposalBackupsReady = migration.rows[0]?.page_proposal_backups_ready === true;
    const catalogSchemaReconciliationReady = migration.rows[0]?.catalog_schema_reconciliation_ready === true;
    const editorialDraftsReady = migration.rows[0]?.editorial_drafts_ready === true;
    const editorialDraftAssetsReady = migration.rows[0]?.editorial_draft_assets_ready === true;
    const editorialGlobalAssetLibraryReady = migration.rows[0]?.editorial_global_asset_library_ready === true;
    const editorialHtmlArchitectureReady = migration.rows[0]?.editorial_html_architecture_ready === true;
    const editorialDraftArchitecturePinReady = migration.rows[0]?.editorial_draft_architecture_pin_ready === true;
    const editorialHtmlArchitectureScopesReady = migration.rows[0]?.editorial_html_architecture_scopes_ready === true;
    const editorialResearchSessionsReady = migration.rows[0]?.editorial_research_sessions_ready === true;
    const editorialMediaAssetsReady = migration.rows[0]?.editorial_media_assets_ready === true;
    const editorialMcpOauthGrantsReady = migration.rows[0]?.editorial_mcp_oauth_grants_ready === true;
    const editorialMcpAuthorizationRequestsReady = migration.rows[0]?.editorial_mcp_authorization_requests_ready === true;
    const editorialSelectedBlogReady = migration.rows[0]?.editorial_selected_blog_ready === true;
    const editorialDraftCssPositionReady = migration.rows[0]?.editorial_draft_css_position_ready === true;
    const editorialMediaSlotConfirmationReady = migration.rows[0]?.editorial_media_slot_confirmation_ready === true;
    const editorialAssetsPerBlogReady = migration.rows[0]?.editorial_assets_per_blog_ready === true;
    const editorialAutoApplyQueueReady = migration.rows[0]?.editorial_auto_apply_queue_ready === true;
    const editorialBlogProfilesReady = migration.rows[0]?.editorial_blog_profiles_ready === true;
    const editorialIssueStatesReady = migration.rows[0]?.editorial_issue_states_ready === true;
    const tenantOwnershipConstraintsReady = migration.rows[0]?.tenant_ownership_constraints_ready === true;
    const bloggerThemeArchitecturesReady = migration.rows[0]?.blogger_theme_architectures_ready === true;
    const bloggerOAuthPendingStatesReady = migration.rows[0]?.blogger_oauth_pending_states_ready === true;
    const postBackupVerificationFailedReady = migration.rows[0]?.post_backup_verification_failed_ready === true;
    const advancedMigrationFiles = [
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
    ];
    const pendingAdvancedMigrationFiles = migrationPlan.pending.filter(file => advancedMigrationFiles.includes(file));
    const advancedMigrationsReady = pendingAdvancedMigrationFiles.length === 0;
    return res.json({
      authorized: true,
      migrationPlan,
      initialSchemaReady,
      editorialSyncReady,
      proposalLifecycleMigrationReady,
      proposalLifecycleReady,
      internalPageLabelsReady,
      ga4PageviewsReady,
      searchConsoleIndexingReady,
      searchConsoleInspectionErrorsReady,
      onPageAuditRunsReady,
      searchConsoleRedirectDiagnosticsReady,
      indexingRecoveryReady,
      indexingRemediationActionsReady,
      pagespeedReportsReady,
      proposalBackupIntegrityReady,
      pagespeedBatchesReady,
      pageProposalBackupsReady,
      catalogSchemaReconciliationReady,
      editorialDraftsReady,
      editorialDraftAssetsReady,
      editorialGlobalAssetLibraryReady,
      editorialHtmlArchitectureReady,
      editorialDraftArchitecturePinReady,
      editorialHtmlArchitectureScopesReady,
      editorialResearchSessionsReady,
      editorialMediaAssetsReady,
      editorialMcpOauthGrantsReady,
      editorialMcpAuthorizationRequestsReady,
      editorialSelectedBlogReady,
      editorialDraftCssPositionReady,
      editorialMediaSlotConfirmationReady,
      editorialAssetsPerBlogReady,
      editorialAutoApplyQueueReady,
      editorialBlogProfilesReady,
      editorialIssueStatesReady,
      tenantOwnershipConstraintsReady,
      bloggerThemeArchitecturesReady,
      bloggerOAuthPendingStatesReady,
      postBackupVerificationFailedReady,
      advancedMigrationsReady,
      pendingAdvancedMigrationFiles,
      requiresAction: !initialSchemaReady || !editorialSyncReady || !proposalLifecycleMigrationReady || !proposalLifecycleReady || !internalPageLabelsReady || !ga4PageviewsReady || !searchConsoleIndexingReady || !searchConsoleInspectionErrorsReady || !onPageAuditRunsReady || !searchConsoleRedirectDiagnosticsReady || !indexingRecoveryReady || !indexingRemediationActionsReady || !pagespeedReportsReady || !proposalBackupIntegrityReady || !pagespeedBatchesReady || !pageProposalBackupsReady || !catalogSchemaReconciliationReady || !editorialDraftsReady || !editorialDraftAssetsReady || !editorialGlobalAssetLibraryReady || !editorialHtmlArchitectureReady || !editorialDraftArchitecturePinReady || !editorialHtmlArchitectureScopesReady || !editorialResearchSessionsReady || !editorialMediaAssetsReady || !editorialMcpOauthGrantsReady || !editorialMcpAuthorizationRequestsReady || !editorialSelectedBlogReady || !editorialDraftCssPositionReady || !editorialMediaSlotConfirmationReady || !editorialAssetsPerBlogReady || !editorialAutoApplyQueueReady || !editorialBlogProfilesReady || !editorialIssueStatesReady || !tenantOwnershipConstraintsReady || !bloggerThemeArchitecturesReady || !bloggerOAuthPendingStatesReady || !postBackupVerificationFailedReady || !advancedMigrationsReady
    });
  } catch (error) {
    next(error);
  }
});

migrationControlRouter.post('/apply', requireUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  const confirmations = req.body || {};
  if (
    confirmations.backupVerified !== true ||
    confirmations.preflightVerified !== true ||
    confirmations.restoreVerified !== true ||
    confirmations.bloggerCoverageVerified !== true ||
    confirmations.exportReconciled !== true
  ) {
    return res.status(400).json({
      error: 'migration_safety_confirmations_required',
      required: ['backupVerified', 'preflightVerified', 'restoreVerified', 'bloggerCoverageVerified', 'exportReconciled']
    });
  }

  const expectedPending = confirmations.expectedPendingMigrations;
  if (!Array.isArray(expectedPending) || expectedPending.some(name => typeof name !== 'string')) {
    return res.status(400).json({ error: 'migration_plan_confirmation_required' });
  }

  if (!isMigrationAuthorized(
    req.migrationUser.id,
    process.env.MIGRATION_ALLOWED_USER_ID
  )) {
    return res.status(403).json({ error: 'migration_not_authorized_for_user' });
  }

  const key = String(req.migrationUser.id);
  const now = Date.now();
  const prior = attempts.get(key) || [];
  const recent = prior.filter(timestamp => now - timestamp < 15 * 60 * 1000);
  if (recent.length >= 3) return res.status(429).json({ error: 'migration_rate_limit_exceeded' });
  recent.push(now);
  attempts.set(key, recent);

  try {
    const plan = await getMigrationPlan();
    if (JSON.stringify(expectedPending) !== JSON.stringify(plan.pending)) {
      return res.status(409).json({
        error: 'migration_plan_changed',
        pendingMigrations: plan.pending
      });
    }
    const allowed = new Set([
      '034_tenant_ownership_constraints.sql',
      '035_blogger_theme_architectures.sql',
      '036_blogger_oauth_pending_states.sql',
      '037_post_backup_verification_failed.sql'
    ]);
    if (!plan.ledgerReady || plan.pending.length === 0 || plan.pending.some(name => !allowed.has(name))) {
      return res.status(409).json({
        error: 'unreviewed_migrations_pending',
        pendingMigrations: plan.pending,
        message: 'Há migrations anteriores ou adicionais pendentes. Elas não serão executadas por esta tela.'
      });
    }
    const result = await migrate({ only: plan.pending });
    return res.json({
      ok: true,
      applied: result.applied,
      count: result.count,
      migrationPlan: plan
    });
  } catch (error) {
    console.error('[manual-migration]', error?.message || 'migration_failed');
    return res.status(500).json({ ok: false, error: 'migration_failed', message: 'A migration falhou. Consulte os logs do serviço antes de tentar novamente.' });
  }
});
