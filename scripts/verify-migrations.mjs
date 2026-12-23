#!/usr/bin/env node
/** Execute the production migration runner twice against an ephemeral CI database. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'db/migrations');
const forwardFiles = fs
  .readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql') && !name.includes('rollback'))
  .sort();
if (!process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required; use a fresh, disposable database.');

const run = () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/run-migrations.mjs')], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
  });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.status !== 0) throw new Error(`Migration runner failed with exit ${result.status}`);
};

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  // These are explicit Supabase-compatible platform prerequisites used by
  // existing migrations, not changes to migration SQL semantics.
  await client.query('CREATE ROLE service_role NOLOGIN');
  await client.query(`CREATE OR REPLACE FUNCTION moddatetime(text) RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$`);
  run();
  const { rows: firstRows } = await client.query(
    'SELECT migration_name, checksum FROM schema_migrations ORDER BY migration_name'
  );
  const expected = forwardFiles.length;
  if (firstRows.length !== expected)
    throw new Error(`Expected ${expected} migrations, found ${firstRows.length}`);
  run();
  const { rows: secondRows } = await client.query(
    'SELECT migration_name, checksum FROM schema_migrations ORDER BY migration_name'
  );
  if (
    secondRows.length !== firstRows.length ||
    secondRows.some(
      (row, index) =>
        row.migration_name !== firstRows[index].migration_name ||
        row.checksum !== firstRows[index].checksum
    )
  ) {
    throw new Error('Second migration pass changed the applied-migration ledger.');
  }
  const snapshotRollbackPath = path.join(migrationsDir, '043_cooperative_documents_rollback.sql');
  if (!fs.existsSync(snapshotRollbackPath))
    throw new Error('Missing rollback script paired with migration 043.');
  await client.query(fs.readFileSync(snapshotRollbackPath, 'utf8'));
  const { rows: snapshotRows } = await client.query(
    'SELECT to_regclass($1) AS relation',
    ['public.cooperative_documents']
  );
  if (snapshotRows[0].relation !== null)
    throw new Error('Migration 043 rollback left cooperative_documents behind.');

  const rollbackPath = path.join(
    migrationsDir,
    '042_cooperative_collective_bargaining_rollback.sql'
  );
  if (!fs.existsSync(rollbackPath))
    throw new Error('Missing rollback script paired with migration 042.');
  await client.query(fs.readFileSync(rollbackPath, 'utf8'));
  for (const table of [
    'cooperative_payouts',
    'cooperative_bargaining_votes',
    'cooperative_bargaining_rounds',
    'cooperative_pooled_projects',
    'cooperative_members',
    'cooperatives',
  ]) {
    const { rows } = await client.query('SELECT to_regclass($1) AS relation', [`public.${table}`]);
    if (rows[0].relation !== null) throw new Error(`Rollback left table ${table} behind.`);
  }
  console.log(
    `Verified ${expected} ordered forward migrations, stable second-pass ledger, and migrations 043/042 rollback.`
  );
} finally {
  await client.end();
}
