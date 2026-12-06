# Legacy PostgreSQL recovery runbook

Status: isolated importer implemented and verified with a synthetic PostgreSQL 18 end-to-end fixture. The real 392-row archive has not been restored. This document does not authorize or perform a production restore.

## 1. Scope and verified source

### Implementation status (6 Dec 2026)

- PR #31 added `src/legacy-importer.js`, a library-only streaming importer. It is not wired to application startup, an HTTP route, or a CLI.
- PR #32 added a real ZIP-reader integration test. It verifies archive validation and that the explicit destination gate stops the process before a transaction when opt-in is absent.
- PR #33 added an ephemeral PostgreSQL 18 GitHub Actions test. It applies migrations 001/002, restores a synthetic eight-table archive, checks all eight row counts, and verifies the next generated ID. The test passed.
- The importer requires `allowIsolatedTarget: true`, an exact `expectedDatabaseName`, and a verifiable host. It rejects Neon and Render hosts, requires migrations 001/002, locks the target application/auth tables, and refuses non-empty tables.
- These tests prove the importer works with a generated fixture. They do not prove that the user's 392-row backup has been imported into any database.


The legacy Render PostgreSQL database was inspected read-only. Its public schema contained ten application tables:

- Eight tables included in the validated export.
- `oauth_tokens` and `user_sessions`, intentionally excluded from the export.

The validated archive `blogger-db-export-2026-12-06T06-02-02-573Z.zip` contained 392 rows:

| Table | Rows |
| --- | ---: |
| app_users | 1 |
| blogs | 9 |
| posts | 149 |
| post_backups | 53 |
| analysis_runs | 45 |
| audit_events | 131 |
| correction_batches | 2 |
| correction_batch_items | 2 |
| **Total** | **392** |

The source database matched the structure in migration `001_initial.sql`. Migration `002_editorial_sync.sql` had not been applied to that source. Therefore `pages` and `sync_runs` did not exist in the legacy database, and the legacy `blogs`/`posts` rows do not contain the newer sync columns.

The archive is a JSONL data export with integrity metadata, not a complete executable SQL dump. The schema snapshot is descriptive metadata, not a replacement for the checked-in migrations.

## 2. Absolute safety rules

1. Never point a restore command at the production Neon database or the application's current `DATABASE_URL`.
2. Never run `TRUNCATE`, `DROP`, destructive migrations, or overwrite existing rows as a recovery shortcut.
3. Restore only into a newly provisioned, empty, isolated PostgreSQL database whose connection target has been independently verified.
4. Do not expose database URLs, OAuth secrets, access tokens, refresh tokens, cookies, or encryption keys in logs, screenshots, GitHub, or chat.
5. Do not delete or suspend the legacy Render database until two independently stored copies of the archive have been verified and a separate recovery test has passed.
6. Stop on any unexpected table, column, count, checksum, constraint, or sequence mismatch. Do not continue by ignoring errors.

## 3. Prepare an empty target

Use PostgreSQL 18 where possible to match the source major version. The target must be a new empty database, not the existing Neon production database.

From the repository revision being recovered:

1. Install the exact project dependencies.
2. Verify `DATABASE_URL` points only to the isolated test database.
3. Run `npm run check` and `npm test`.
4. Run `npm run migrate` against that isolated target only.
5. Confirm the migration ledger records `001_initial.sql` and `002_editorial_sync.sql`.
6. Confirm the target contains the expected current schema: the original tables plus `pages` and `sync_runs`, and the added editorial-sync columns.

The migration runner creates `schema_migrations` itself and applies numbered migrations in lexical order, each in a transaction under an advisory lock. Do not fabricate or import a legacy migration ledger: the legacy source did not contain that table.

## 4. Validate the archive before importing

Use the repository's archive validator and require all of the following:

- ZIP central directory and every entry CRC pass.
- All JSONL lines parse as JSON objects.
- The manifest format is `blogger-database-export`, version 1.
- Every JSONL byte count and SHA-256 matches `row-counts.json`.
- The table list matches the expected eight legacy application tables.
- The total is exactly 392 rows, with the per-table counts listed above.
- The sequence metadata includes both `last_value` and `is_called` for every exported sequence.
- No unexpected credential-bearing files or tables are present.

Keep the original archive immutable. Record its SHA-256 separately and verify it again after copying it to the second storage location.

## 5. Import rows in foreign-key order

The import must preserve all original primary keys and values. The repository now provides `restoreLegacyArchive({ archivePath, client, allowIsolatedTarget: true, expectedDatabaseName })` in `src/legacy-importer.js`. It first runs `validateExportArchive`, then streams JSONL rows into parameterized INSERT statements. It is deliberately not exposed through the web app and has no command-line wrapper yet. Do not invoke it against production or any managed Neon/Render host. Do not paste JSONL into SQL by hand.

Recommended dependency order:

1. `app_users`
2. `blogs`
3. `posts`
4. `post_backups`
5. `analysis_runs`
6. `audit_events`
7. `correction_batches`
8. `correction_batch_items`

For each table:

- Read the source column names from `schema-columns.json`.
- Insert only the columns present in the legacy export. This is important because the target's `blogs` and `posts` tables have additional columns from migration 002; those new columns must receive their migration defaults rather than explicit NULL values.
- Preserve JSONB, PostgreSQL arrays, timestamps, nullable values, and text exactly through typed/parameterized conversion.
- Do not use `ON CONFLICT DO NOTHING` or `DO UPDATE`. Any duplicate key or unexpected pre-existing row must stop the restore.
- Keep the target isolated. The importer uses a serializable transaction, locks the allowlisted target tables, rejects non-empty tables, and checks per-table inserted counts before commit. PostgreSQL sequence `setval` changes are non-transactional; a failed attempt can leave sequence values advanced even when table rows roll back. This is safe for a disposable empty target and must be accounted for before retrying.

The legacy export contains no `pages` or `sync_runs` rows because those tables did not exist in the source. They should remain empty in this recovery. New sync metadata columns should retain the defaults established by migration 002.

## 6. Restore sequences only after all rows

The archive records each exported sequence's `last_value` and `is_called`. Sequence state is not part of PostgreSQL's repeatable-read transaction, so it must be treated as separately captured metadata.

After all eight tables are imported, the current importer reads each target `MAX(id)` and applies the validated sequence state with a max-ID safeguard. Remember that PostgreSQL sequence changes are not rolled back with the table transaction. For an independent acceptance test, verify the next generated value for every sequence in a disposable target.

The importer performs these steps as part of its restore operation:

1. Match each sequence only to its validated `public` table and `id` column from the manifest/schema snapshot.
2. Read the target table's `MAX(id)`.
3. Restore the sequence to at least the greater of the exported `last_value` and the imported maximum ID. If the imported maximum is at or above the exported value, mark the sequence as called so the next generated ID cannot collide.
4. Preserve the exported `is_called=false` state only when there are no imported IDs requiring the sequence to advance.
5. Use safely quoted identifiers and parameterized values. Never execute sequence names or SQL fragments supplied by an unvalidated archive.
6. Verify the next generated value for every sequence in a disposable test transaction and roll back that test.

The target-only sequences created for `pages` and `sync_runs` are not in the legacy export; leave their fresh-target initial state unchanged.

## 7. Reconciliation checks

The restore is not accepted until all checks pass. The PostgreSQL 18 CI fixture currently verifies all eight table row counts and the next generated ID for `app_users`; it does not yet run the full reconciliation suite against the actual 392-row archive.



- Per-table row counts exactly match the eight expected counts; total = 392.
- Every primary key is unique.
- Every foreign key resolves; specifically verify blog/user, post/blog, backup/post, batch/blog, and batch-item/batch/post/proposal relationships.
- Unique and check constraints validate.
- All expected indexes exist.
- Every exported sequence is ahead of all imported IDs and has the expected increment/configuration.
- New `pages` and `sync_runs` tables exist and are empty.
- New editorial-sync columns have the expected defaults and are not unexpectedly NULL.
- Representative rows from each table match the archive values.
- Application smoke tests pass against the isolated target without publishing or modifying any Blogger content.

Do not infer data equality from row counts alone. Compare the imported rows against the JSONL source, ideally with canonicalized per-row hashes.

## 8. Credentials and application reconnection

The archive intentionally excludes `oauth_tokens` and `user_sessions`.

- Existing browser sessions will not survive; users must sign in again.
- Google Blogger must be reconnected through the normal OAuth flow.
- The application must use the correct `TOKEN_ENCRYPTION_KEY` when new tokens are stored.
- Do not attempt to reconstruct excluded encrypted credentials from logs, browser storage, or unrelated backups.

## 9. Current production boundary and approval gates

This runbook is not an instruction to migrate production. The current Neon database remains untouched.

A future production migration requires a separate explicit decision after:
- the archive has two verified copies;
- the isolated restore has passed every check above;
- the running application has been tested against the isolated restored database;
- a fresh production backup and rollback plan exist;
- the exact production target and downtime/consistency plan are reviewed.

The old Render database must not be deleted merely because this runbook or an isolated restore succeeds.

## 10. Known source limitations

- The archive has 392 rows across eight application tables and no full SQL DDL dump.
- The legacy database had ten public application tables; OAuth tokens and sessions are excluded by design.
- `pages`, `sync_runs`, and `schema_migrations` did not exist in the legacy source.
- The sequence snapshot is non-transactional. The max-ID safeguard above is mandatory.
- Matching counts and schema metadata do not by themselves prove byte-for-byte equality of every source and target value.
