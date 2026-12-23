// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlanterSurvival } from './planter-survival';

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE planters (id bigint PRIMARY KEY, deleted_at timestamptz);
    CREATE TABLE trees (
      id bigint PRIMARY KEY, planter_id bigint, status text,
      verified_at timestamptz, deleted_at timestamptz
    );
    INSERT INTO planters VALUES (1, NULL), (2, NULL), (3, now());
    INSERT INTO trees VALUES
      (1, 1, 'completed', now(), NULL),
      (2, 1, 'failed', now(), NULL),
      (3, 1, 'completed', NULL, NULL),
      (4, 1, 'verified', now(), NULL),
      (5, 1, 'completed', now(), now()),
      (6, 3, 'completed', now(), NULL);
  `);
});

afterAll(async () => {
  await db.close();
});

describe('verified planter survival query', () => {
  const pool = db as unknown as Pick<Pool, 'query'>;
  it('counts each active final verified outcome once', async () => {
    expect(await getPlanterSurvival(pool, 1)).toEqual({ survived: 1, assessed: 2 });
  });
  it('distinguishes an empty planter from a missing or deleted planter', async () => {
    expect(await getPlanterSurvival(pool, 2)).toEqual({ survived: 0, assessed: 0 });
    expect(await getPlanterSurvival(pool, 3)).toBeNull();
    expect(await getPlanterSurvival(pool, 4)).toBeNull();
  });
});
