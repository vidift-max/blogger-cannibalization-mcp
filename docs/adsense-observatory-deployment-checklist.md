# AdSense Observatory — deployment and activation checklist

This feature is developed on the clean integration branch. It is not active in production until a separately approved deployment and database migration.

## Safety boundaries

- Blogger content is read-only. No article, page, theme, ad code or account setting is published or changed by this observatory.
- AdSense OAuth requests only the Google AdSense read-only scope.
- Private AdSense assistance consent is per selected Blogger and is separate from the Google OAuth grant.
- Collective-learning consent is optional and separate from private assistance. Revocation removes affected observations from eligible cohorts and triggers re-evaluation.
- Individual observations remain private or pending review. No observation is shared automatically.
- Only approved anonymized cohorts with at least five distinct blogs and active consent can be delivered to the editorial MCP.
- Approval state, ad code, ad requests, impressions and earnings are separate signals. No historical approval date or historical article count is inferred.
- The administrative allowlist fails closed. Do not infer administrator status from email, owner identity or migration access.

## Required before production activation

1. Confirm Neon quota has reset and the production database is available.
2. Review migration 047 and migration 048 in a disposable PostgreSQL 16 instance.
3. Confirm the production schema has the prerequisites used by both migrations.
4. Configure `EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS` with the explicitly approved application user ID(s). Do not reuse `MIGRATION_ALLOWED_USER_ID`.
5. Confirm Google OAuth client configuration accepts the existing application callback route and that the AdSense API is enabled for the Google project.
6. Verify the AdSense OAuth connection uses only `https://www.googleapis.com/auth/adsense.readonly`.
7. Verify private consent, collective consent, revocation, minimum cohort size and admin review in staging.
8. Deploy only after CI is green and a separate production approval is recorded.

## Current integration status

- Migrations 047 and 048 are present in this branch only.
- No Neon migration has been executed.
- No Render environment variable or deployment has been changed.
- The admin panel remains unavailable until the explicit allowlist is configured.
- The application must report the database as unavailable/not ready rather than silently bypassing missing schema.
