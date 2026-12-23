-- Rollback: 038_create_verifier_pool-rollback.sql
--
-- Reverses 038_create_verifier_pool.sql.

DROP INDEX IF EXISTS idx_verifier_pool_load;
DROP INDEX IF EXISTS idx_verifier_pool_active;
DROP TABLE IF EXISTS verifier_pool;
