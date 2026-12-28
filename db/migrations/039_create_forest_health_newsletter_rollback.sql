-- Rollback for 039_create_forest_health_newsletter.sql (#1703)
BEGIN;
DROP TABLE IF EXISTS forest_health_newsletter_deliveries;
DROP TABLE IF EXISTS forest_health_newsletters;
DROP TABLE IF EXISTS sponsor_newsletter_preferences;
COMMIT;
