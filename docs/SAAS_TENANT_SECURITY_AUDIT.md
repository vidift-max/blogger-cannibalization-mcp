# SaaS tenant security audit and hardening

Status: 2026-12-10  
Working branch: `security/tenant-isolation-hardening`  
Validation PR: #165 (Draft), based on PR #164 (Draft).

## Confirmed findings

| Area | Finding | Status |
|---|---|---|
| Blogger catalog | Main routes and MCP corpus filter by authenticated `user_id`; per-blog routes check ownership. | Partially audited |
| Google OAuth | Google tokens are stored per user and encrypted. | Per-user storage confirmed |
| Sessions | Session hashes are resolved to users, expiry is checked, and mutating routes require CSRF. Production cookies now force Secure. | Baseline strengthened |
| Editorial drafts | Read/export routes filter by draft owner; pinned assets are checked against the same owner. | Application-level isolation |
| CSS/JS and HTML architecture | Versions are stored per user and reused within that account. | Application-level isolation |
| Relational integrity | Several relationships previously enforced only numeric IDs, not same-owner relationships. | Composite constraints added; DB migration not yet applied |
| MCP | New customer tokens are individually hashed, expiring, revocable, and resolve the tenant server-side. | Implemented in code; migration pending |
| Plan limits | Blog, MCP credential, MCP request, PageSpeed run, and editorial draft quotas are server-side. | Entitlement foundation implemented |
| Cloudflare scheduler | Internal cron endpoint now processes a bounded batch of active customer accounts, ordered by oldest catalog sync, with tenant-scoped refresh. It accepts a dedicated service token and temporarily accepts the old Render token for rotation. | Multi-tenant scheduler implemented; secret rotation and live Worker verification pending |
| Billing | Plans, subscriptions, customers, idempotent event records, and usage counters exist. No checkout or verified payment webhook exists. | Not ready to charge customers |
| Customer controls | Credential and entitlement APIs exist; customer-facing management screens are not complete. | UI pending |

## Implemented on this branch

- Migration `022_tenant_isolation_constraints.sql` adds composite owner-scoped foreign keys for blogs, posts, pages, analysis, backups, correction batches, PageSpeed reports/batches, Search Console reports, indexing recovery settings, sync runs, editorial drafts, asset versions, HTML architecture versions, and draft history.
- `correction_batch_items` receives an owner ID derived from its parent batch. The migration fails closed on orphaned or cross-tenant relationships; it does not delete or reassign content.
- Migration `023_editorial_mcp_credentials.sql` adds per-user bearer credentials. Only SHA-256 hashes are stored; tokens expire, can be revoked, and record last use.
- Authenticated users can create, list, and revoke their own MCP credentials. Plaintext is returned once at creation.
- MCP requests and the read-only feed resolve the account from the validated credential. The legacy environment token remains temporarily for existing internal workflows.\n- The Cloudflare scheduled sync endpoint no longer assumes one fixed owner ID: it processes up to five active customer accounts per run, using each account's own catalog and plan checks. A dedicated service token can be configured without immediately breaking the current Worker secret.
- Migration `024_plans_subscriptions_usage.sql` seeds configurable plan entitlements and subscription/usage foundations without hard-coding prices or a payment provider.
- New Google sign-ins receive a Free trial entitlement. Existing accounts with at least nine connected blogs are preserved on the Founder tier.
- Server-side limits cover connected blogs, MCP credentials, monthly MCP requests, PageSpeed runs, and editorial drafts.
- PageSpeed is no longer limited to the two pilot domains. Requests still must match a blog and URL in the authenticated customer's own catalog and use a public HTTPS hostname.

## Remaining blockers before commercial launch

1. Back up Neon and run a read-only integrity preflight before applying migration 022.
2. Validate migrations 022–024 against a disposable PostgreSQL database; static tests are not a substitute for a real migration test.
3. Complete the audit of every remaining API route, import/export, background job, cron task, admin action, and report table.
4. Expand the Cloudflare scheduled sync from the current fixed-owner workflow to a controlled multi-tenant scheduler, with per-account plan/status checks.
5. Remove the legacy global MCP/feed token only after the current owner's Cloudflare workflow has migrated safely.
6. Add customer-facing plan, usage, and credential management screens.
7. Select a payment provider and implement signed, idempotent webhooks before collecting recurring payments.
8. Run adversarial two-account tests against a disposable database, including cross-tenant reads, writes, exports, backups, and token revocation.

## Safety boundary

PR #165 is Draft and unmerged. PR #164 remains Draft and unmerged. No migration has been applied to Neon, no Render deploy has been made, and no Blogger article or page has been published or modified by this work.

## CI validation on security branch

Latest validated head: `150427d0fac7968d1645b8e18cd6d2be44013575`.

- `npm run check`: passed.
- `npm test`: 308 tests, 305 passed, 3 skipped, 0 failed.
- Fresh disposable PostgreSQL database: migrations and cross-tenant relationship tests passed.
- Restored PostgreSQL integration database: migrations 022–024 applied and cross-tenant relationship tests passed.
- Editorial Central CI and Legacy PostgreSQL Restore Integration: passed.

These tests validate disposable CI databases only. Production Neon has not been migrated, and the Render service/Cloudflare Worker have not been deployed from this branch.


## Active Blogger selection and persistent feed monitoring

Implementation prepared in migration `025_active_blogger_selection.sql`:

- `blogs.is_active` stores the customer's selected Blogger.
- A partial unique index permits at most one active Blogger per customer.
- Every customer, including accounts with only one connected blog, must explicitly choose; the migration never auto-selects a blog.
- The selected blog is changed through authenticated, CSRF-protected `PUT /api/blogs/active`; ownership is checked in the same transaction.
- `GET /api/blogs` returns the saved active blog ID and does not import post/page content while discovering account blog metadata.
- `POST /api/blogs/active/sync` synchronizes only the selected Blogger after the user changes selection.
- Feed-monitoring checks and toggle operations are restricted to the active Blogger. Existing monitoring history and catalog data for other blogs are preserved.
- The scheduled sync query selects only active blogs and passes the internal blog row ID to the tenant-scoped refresh path.
- MCP catalog tools and the editorial briefing corpus are restricted to the active Blogger. The previous nine-blog readiness gate is replaced by the selected catalog's readiness.

Important boundaries:

- The migration is committed to this Draft PR only. It has NOT been applied to Neon production.
- No Render or Cloudflare deployment has been performed.
- No Blogger content has been modified or published.
- Feed checks are currently the application's local editorial analysis triggered after sync. MCP makes the active catalog available to ChatGPT when the user invokes the connected MCP workflow; this does not mean the OpenAI API runs unattended or incur automatic token charges. A future unattended ChatGPT analysis service would require a separately approved API integration and cost controls.
- A broad audit is still required for any remaining legacy dashboard/API paths and all front-end screens. The active-blog restriction now also covers the main catalog, drafts, feed export, manual sync, GA4, PageSpeed, Search Console, indexing recovery, correction batches, page proposals, proposal reconciliation and Blogger write/restore operations. Data export intentionally continues to preserve the customer's complete history across blogs.

## Follow-up active-Blogger audit — 2026-12-10

The follow-up review closed additional same-customer cross-blog paths:

- The legacy `POST /blogs/sync-all` endpoint now requires the explicitly active Blogger and passes only its internal blog ID to catalog refresh and feed checks. The legacy route name remains for compatibility; it no longer means all blogs.
- The `/sync/status` recent-run history is restricted to the active Blogger.
- Legacy per-blog analysis and download endpoints reject inactive Bloggers.
- Page-proposal history now returns only the active Blogger's proposals and rejects a mismatched requested blog ID.
- Correction-batch detail and item read/write routes require the parent batch's Blogger to be active.
- The catalog and Blogger settings screens restore the server-persisted active Blogger instead of presenting every connected blog as an operational target.
- MCP tool handlers no longer shadow the authenticated `userId` parameter with a self-referencing block-scoped declaration. A regression test guards this behavior.

Regression tests were added for these paths. The latest completed CI run before this follow-up passed 309 tests (306 passed, 3 skipped); the follow-up commits are undergoing their own CI runs and must be revalidated before merge.

Cloudflare Workers Builds reported one PR preview build as Failed / Not deployed. The failure details are available only in the authenticated Cloudflare dashboard build log; the GitHub status does not expose the underlying build error. No Worker deployment was made. Treat this as an unresolved preview-build issue, not as evidence of a production Worker change.


## Route-level audit pass — 2026-12-10

A further review of legacy routes and nested feature routers found and closed these active-Blogger scope gaps:

- Legacy single-post proposal creation now requires the post's parent Blogger to be active.
- Legacy proposal history and proposal-count recalculation now join through the owning post and active Blogger. Historical records remain stored; inactive-blog records are excluded from active operations.
- The legacy page-label mutation now updates only pages belonging to the active Blogger.
- PageSpeed batch detail/latest queries now join the batch's owning Blogger and require it to be active.
- PageSpeed batch-step processing and retry-failed operations now verify that the parent batch belongs to the active Blogger before processing it.
- Added regression coverage in `test/active-blog-legacy-proposals.test.js` and `test/active-blog-pagespeed-batches.test.js`.

The remaining query scan in `src/routes.js` found owner-scoped statements that are guarded by an active-blog check in the enclosing route, plus intentional per-blog catalog/cache queries using the already-validated internal blog ID. Search Console and indexing-recovery routes use an `ownedBlog` helper that requires `is_active=TRUE`; PageSpeed batch operations were separately reviewed and narrowed as described above. Full data export remains intentionally owner-scoped across all of the customer's blogs to preserve complete history.

CI on head `7cd844461cf8a81239968ce2a1f6f552603550aa`:

- `npm run check`: passed.
- `npm test`: 323 tests, 320 passed, 3 skipped, 0 failed.
- Tenant PostgreSQL integration: 1 passed, 0 failed; migration 025 and tenant/active-blog constraints were exercised in disposable PostgreSQL.
- Legacy PostgreSQL restore integration: both restore and proposal-lifecycle integration tests passed.
- No production database migration, Render/Cloudflare deployment, Blogger write, or publication was performed.

These checks do not resolve the separate Cloudflare PR preview build failure. That preview remains unverified and not deployed.


## Legacy ZIP-import and proposal audit — 2026-12-10

A final pass over the legacy ZIP correction workflow found additional operations that needed active-Blogger scope:

- ZIP correction import now requires the selected active Blogger and rechecks/locks its row with `FOR SHARE` inside the import transaction before locking and creating proposals.
- Legacy proposal detail and rejection now join through the owning post and active Blogger.
- Added regression coverage in `test/active-blog-zip-import.test.js`.

CI on code/test head `85479a20e7b8af902b4abda6892765ac1148f8bc` passed:

- `npm run check`: passed.
- `npm test`: 326 tests, 323 passed, 3 skipped, 0 failed.
- Tenant PostgreSQL integration: 1 passed, 0 failed.
- Legacy PostgreSQL restore integration: restore test and proposal-lifecycle concurrency test both passed.

The three skipped tests are the optional integration cases that are separately exercised by the dedicated PostgreSQL workflows; they did not fail. These validations ran against disposable CI databases only, not production Neon.

PR #165 remains Draft and unmerged. Migration 025 remains unapplied in production. No Render/Cloudflare deploy, Blogger write, or publication was performed.


## Scheduler and active-selection concurrency pass — 2026-12-10

A further review of scheduled work and concurrent active-Blogger changes resulted in these hardening changes:

- Scheduled indexing-recovery jobs are now claimed atomically by updating due settings rows and returning only rows that remain due. Concurrent scheduler instances cannot both claim the same due setting.
- Recovery report reads (posts, pages, Search Console inspections, and settings) revalidate the owning Blogger as active. Report insertion also checks active ownership, and the run fails closed if the active selection changed before persistence.
- Blogger catalog sync now rechecks that the remote blog still maps to the user's active connected Blogger before starting. It updates only that active row and obtains a `FOR SHARE` lock inside the content-write transaction. A switch that wins before the lock causes the sync to skip/fail without writing content; a switch that starts after the lock waits until the sync transaction finishes.
- Concurrent active-Blogger selection requests for the same tenant are serialized with a transaction-scoped advisory lock.
- Migration readiness now includes migration 025 (`active_blogger_selection_ready`) in the `requiresAction` decision, so the UI cannot report all migrations complete while active Blogger selection is still pending.
- Added regression coverage for atomic recovery claims, active-blog report revalidation, delayed sync after a selection change, and concurrent active-Blogger selection serialization.

These are application-code changes only. They do not apply migration 025 to production, alter customer Blogger content, or deploy services.


## Correção do escopo de catálogo multi-blog por cliente — 2026-12-10

A seleção de Blogger ativo não deve limitar a análise editorial nem a sincronização do catálogo.

- O agendador percorre blogs conectados elegíveis por conta, até o limite de blogs por execução, priorizando os mais antigos. Cada linha candidata carrega user_id e blog_id; a rota interna revalida a propriedade no servidor.
- A sincronização de catálogo aceita um blog inativo somente quando ele pertence ao mesmo user_id. O bloqueio transacional continua exigindo a propriedade do registro; a seleção ativa não é alterada.
- O monitoramento habilitado é executado para o blog sincronizado, mesmo quando ele não é o destino ativo.
- O MCP editorial carrega e compara artigos e páginas de todos os blogs conectados ao user_id autenticado. Consultas de posts e páginas continuam filtradas por user_id e pelos IDs de blogs pertencentes à mesma conta.
- O Blogger ativo é usado como destino padrão para novos rascunhos e operações de escrita; não como limite de leitura para análise de canibalização.
- O estado de sincronização de todos os blogs entra no gate editorial. Se qualquer catálogo falhar ou estiver desatualizado, o MCP não declara a análise segura.
- A sincronização agendada processa até cinco blogs por execução, não cinco contas. Planos com vários blogs podem exigir várias execuções para completar a atualização de todos os catálogos.

Esta revisão está em validação automatizada. Não representa liberação para aplicar migrations em produção, deploy ou cobrança.
