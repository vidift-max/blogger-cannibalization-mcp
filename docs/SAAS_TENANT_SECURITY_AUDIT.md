# SaaS tenant security audit and hardening

Status date: 2026-12-10  
Working branch: `security/tenant-isolation-hardening`  
Source: PR #164, kept open and Draft.

## Confirmed findings

| Area | Finding | Status |
|---|---|---|
| Blogger catalog | Main routes and MCP corpus filter by `user_id`; blog ownership is checked before per-blog operations. | Partially isolated |
| OAuth | Google tokens are stored per `user_id` and encrypted. | Per-user storage confirmed |
| Sessions | Session hash is resolved to a user and expiry is checked; mutating routes use CSRF. | Baseline present |
| Editorial drafts | Read/export routes filter by draft owner; export also checks the pinned asset version owner. | Application-level isolation |
| CSS/JS library | Versions are scoped by `user_id`. | Application-level isolation |
| HTML architecture | Versions are scoped by `user_id`. | Application-level isolation |
| Relational integrity | Several foreign keys reference only numeric IDs and do not enforce same-owner relationships. | Critical database gap |
| MCP | Legacy environment token remains only as a compatibility fallback; new requests resolve the tenant from an individual hashed credential. | Per-customer credential flow implemented; legacy fallback remains |
| MCP catalog size | Editorial readiness now uses the authenticated account's connected blog count; a plan can pass an explicit expected count. | Tenant-sized; plan enforcement added to Blogger discovery |
| Billing | Plan entitlements and subscription/usage tables are now defined; no payment-provider checkout or verified webhook is implemented. | Entitlement foundation only; charging not ready |
| Public read-only feed | A shared environment token and fixed account ID are used. | Must be redesigned before multi-tenant customer use |

## Implemented on this branch

- Migration `022_tenant_isolation_constraints.sql` adds composite owner-scoped foreign keys for blogs, posts, pages, backups, analysis, correction batches, PageSpeed batches, drafts, asset versions, HTML architecture versions, and draft history.
- `correction_batch_items` receives an owner ID derived from its parent batch. The migration fails closed if the batch, post, or proposal relationships are orphaned or cross-tenant.
- Constraints are validated after creation. No content is deleted or reassigned between users.
- Static migration regression tests were added.\n- Migration `023_editorial_mcp_credentials.sql` adds per-user bearer credentials with SHA-256 hashes, expiry, revocation, and last-used tracking.\n- Authenticated users can create/list/revoke their own MCP credentials; plaintext is shown once.\n- MCP requests and the read-only feed resolve `user_id` from the validated credential. The old environment token remains only as a temporary compatibility path for the existing owner.\n- Migration `024_plans_subscriptions_usage.sql` seeds entitlement tiers, subscription state, billing-customer references, event idempotency, and monthly usage counters without hard-coding prices or a payment vendor.\n- New Google sign-ins receive a Free trial entitlement; existing accounts with nine or more blogs are preserved on the Founder tier. Blogger discovery and MCP credential creation now enforce account plan limits.

## Important rollout requirements

1. Run migration 022 only after a verified database backup and integrity preflight.
2. If migration 022 reports cross-tenant or orphaned records, stop and review the affected rows; do not auto-correct ownership.
3. Implement per-customer MCP credentials with revocation, expiry, hashing at rest, and user resolution from the authenticated credential.
4. Replace the fixed nine-blog gate with a server-side plan limit while retaining nine as the current account's configured limit.
5. Replace the shared read-only feed token with per-account authorization or disable that endpoint for customer accounts.
6. Add plan/subscription/usage enforcement and payment-provider webhook verification before accepting recurring payments.
7. Audit all remaining routes, background jobs, cron tasks, exports, imports, admin actions, and report tables.
8. Run two-account adversarial tests against a disposable PostgreSQL database.

## Safety boundary

This branch is not deployed. PR #164 remains Draft and unmerged. No Blogger article or page is published or modified by this work. The migration is a code artifact only; it has not been applied to Neon.
