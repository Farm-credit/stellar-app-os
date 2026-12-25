-- Reverses 042_cooperative_collective_bargaining.sql. This is destructive and
-- intended only for a reviewed rollback on a disposable or backed-up database.
DROP TABLE IF EXISTS cooperative_payouts;
DROP TABLE IF EXISTS cooperative_bargaining_votes;
DROP TABLE IF EXISTS cooperative_bargaining_rounds;
DROP TABLE IF EXISTS cooperative_pooled_projects;
DROP TABLE IF EXISTS cooperative_members;
DROP TABLE IF EXISTS cooperatives;
