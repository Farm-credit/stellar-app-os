# Database Migrations

This directory contains SQL migration files for the Stellar App OS database. Migration identity is the full filename, not the numeric prefix: historical files share prefixes, and the runner applies forward migrations in deterministic lexical filename order.

## Migration Files

Migrations are numbered sequentially and should be named in the format: `XXX_description.sql`

- `000_create_schema_migrations.sql` - Tracks which migrations have been applied
- `001_create_indexed_transactions.sql` - Stores Stellar transactions
- `002_create_species_catalogue.sql` - Stores FAO/IPCC Tier-1 biomass CO₂ sequestration rates
- `003_create_species_proposals.sql` - Stores on-chain governance proposals for species
- `003_create_contract_events.sql` - Stores contract events
- `003_create_planters.sql` - Stores planter information
- `003_create_planting_regions.sql` - Stores planting regions
- `003_create_planting_waitlist.sql` - Stores planting waitlist
- `004_create_tree_map_points.sql` - Stores tree map points
- `004_create_trees.sql` - Stores tree information
- `005_create_progress_updates.sql` - Stores progress updates
- `006_create_disputes.sql` - Stores disputes
- `007_create_webhook_dispatch.sql` - Stores outbound webhook delivery attempts
- `007_create_photo_hashes.sql` - Stores perceptual hashes (pHash) of planting photos for duplicate detection (note: two migrations currently share number 007 — pre-existing, not introduced here)
- `008_create_carbon_offset_snapshots.sql` - Stores daily snapshots of total CO₂ sequestered across active trees (see `docs/carbon-offset-cron.md`)
- `009_create_referral_rewards.sql` - Stores referral codes, first-tree eligibility, and queued XLM rewards
- `010_create_sponsor_teams.sql` - Stores sponsor teams, invite membership, and shared tree links
- `011_create_sponsor_cohort_retention.sql` - Stores sponsor cohort data, sponsorship events, and monthly retention snapshots (#993)
- `012_create_school_partnerships.sql` - Stores school partnerships, student memberships, class project batches, and contributions (#1149)
- `013_create_daily_challenges.sql` - Stores daily challenge templates, sponsor progress, rewards, and streaks (#1158)
- `014_create_research_tables.sql` - Stores research plot locations, field measurements, satellite metrics, and correction factors for the climate impact study (see `docs/research/climate-impact-methodology.md`)
- `015_create_email_digests.sql` - Stores pending/sent/failed email digest jobs for the email digest worker (see `lib/workers/email-digest-worker.ts`)
- `016_create_retirement_receipts.sql` - Immutable blockchain-anchored retirement receipts with canonical SHA-256 digests (#1330, see `lib/carbon/retirement-proof.ts`)
- `017_create_credit_purchase_batches.sql` - Tracks purchases coalesced into single on-chain transactions to reduce gas fees (#1328, see `lib/carbon/purchase-batcher.ts`)
- `018_create_corporate_offset_programs.sql` - Corporate offset programs, automated purchases, and monthly ESG reports (#1337, see `lib/corporate-offset.ts`)
- `018_add_tree_search_indexes.sql` - Adds indexes on trees (region, species_slug, planter_id) for search query optimization (#1175)
- `019_create_farmer_kyc.sql` - Stores farmer KYC applications: identity verification, land ownership proof, agricultural experience, and certification eligibility screening (#1397)
- `020_create_sponsor_email_campaigns.sql` - Stores segmented newsletter campaigns and delivery attempts (#1117), plus digest-generation indexes (#1110)
- `025_create_carbon_methodologies.sql` - Stores the carbon methodology library (Verra/CDM/Gold Standard/IPCC methodology summaries in 5 categories); seeded by `pnpm seed:methodologies` (see `docs/carbon-methodologies.md`)
- `029_create_planter_referral_rewards.sql` - Stores planter referral rewards (2 XLM per referred planter who completes their first job) (#1015)
- `031_create_seed_distribution_module.sql` - Extends seed banks, batches, and distributions, and adds provenance events and tree-profile links for native seed tracking (#1709)
- `036_add_planter_payout_anchor_status.sql` - Adds SEP-24/SEP-31 anchor status tracking columns and idempotent callback indexes to `planter_payouts` (#2026)
- `037_create_planter_blacklist_appeals.sql` - Stores planter blacklist flags, appeals with supporting evidence, and reviewer on-chain proof hashes (#2022)
- `038_create_streak_bonus_rewards.sql` - Stores farmer streak bonus pool claims per reward epoch with idempotent unique constraint (#2024)
- `038_create_verifier_pool.sql` - Creates `verifier_pool` table of registered auditors eligible for random assignment, with region affinity and load-balancing support
- `044_add_planter_profile_fields.sql` - Adds bio and profile-photo CID columns for persisted planter registrations (#1991) (#1928)

- `044_create_admin_verification_comments.sql` - Persists threaded admin verification review comments (#1994)
- `046_create_carbon_credit_settlements.sql` - Stores CarbonCredits sponsor payment settlement records, tx hashes, and retry queue state (#1990)

## Running Migrations

### Automated Migration Runner

The automated migration runner (`scripts/run-migrations.mjs`) will:

1. Check which migrations have already been applied (via `schema_migrations` table)
2. Calculate SHA256 checksums of migration files
3. Verify that applied migrations haven't been modified (checksum validation)
4. Apply pending migrations in order
5. Track execution time for each migration

### Commands

```bash
# Run all pending migrations
npm run db:migrate

# Check migration status (which are applied/pending)
npm run db:migrate:status

# Validate filenames, contents and duplicate SQL payloads
npm run db:migrate:validate

# Execute all forward migrations against a fresh disposable PostgreSQL database,
# then repeat and assert the ledger remains stable
npm run db:migrate:verify

# Seed species catalogue (after running migrations)
npm run seed:species

# Seed carbon methodology library (after running migrations)
npm run seed:methodologies
```

### Environment Variables

The migration runner requires `DATABASE_URL` to be set:

```bash
# Example DATABASE_URL format
DATABASE_URL=postgresql://user:password@host:port/database
```

## Adding New Migrations

1. Create a new SQL file in this directory with the next sequential number
2. Name it descriptively, e.g., `007_add_new_feature.sql`
3. Write your SQL migration (use `IF NOT EXISTS` where appropriate)
4. Run `npm run db:migrate` to apply it

## Rollback

Rollback scripts contain `rollback` in their filename (historical suffix spelling varies). They are excluded from normal forward execution and are not automatically applied by `db:migrate`. Rollbacks may be destructive and are not guaranteed to exist for every forward migration; run them only against a disposable database after reviewing the script and prerequisites. CI verifies clean forward execution and second-pass ledger idempotency; it does not claim every historical rollback is safe or reversible.

## CI execution harness

The `migration-files` CI job provisions a clean PostgreSQL service, runs `db:migrate:validate`, then runs `db:migrate:verify`. The verification script discovers the same forward SQL file set as the runner, executes the actual runner twice, checks every forward file has a checksum ledger row, and asserts that the second pass changes neither ledger rows nor checksums. Duplicate numeric prefixes are reported with their deterministic lexical order rather than rejected. Empty files, malformed migration names and byte-identical duplicate SQL payloads fail validation.

The harness creates `service_role` and a compatible `moddatetime()` trigger function in its disposable CI database because existing migrations rely on those platform prerequisites. These objects are not created in application databases by the migration runner.

## Safety Features

- **Checksum validation**: Prevents running migrations if files have been modified after being applied
- **Transactional**: Each migration runs in a transaction; failures are rolled back
- **Idempotent**: Migrations use `IF NOT EXISTS` to be safe to re-run
- **Execution tracking**: Records when each migration ran and how long it took
