-- Migration 048: Success stories showcasing completed reforestation projects
-- Each story features sponsor quote with optional photo, before/after imagery,
-- and measured impact data. Editorial team curates stories quarterly.

CREATE TABLE IF NOT EXISTS success_stories (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  region TEXT NOT NULL,
  climate TEXT NOT NULL,
  species TEXT NOT NULL,
  impact_trees INTEGER NOT NULL DEFAULT 0,
  impact_co2 NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (impact_co2 >= 0),
  before_image_url TEXT,
  after_image_url TEXT,
  sponsor_quote TEXT,
  sponsor_name TEXT,
  sponsorship_amount NUMERIC(12, 2),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_success_stories_status
  ON success_stories (status)
WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_success_stories_region
  ON success_stories (region);

-- Seed a few initial success stories for launch
INSERT INTO success_stories (id, title, slug, region, climate, species, impact_trees, impact_co2, before_image_url, after_image_url, sponsor_quote, sponsor_name, sponsorship_amount, status, created_at, updated_at) VALUES
  (
    'story-001', 'Mangrove Restoration in Costa Rica', 'mangrove-costa-rica',
    'Sub-Saharan Africa', 'Tropical', 'Red Mangrove', 5000, 1250.50,
    '/images/success-stories/mangrove-costa-rica/before.jpg',
    '/images/success-stories/mangrove-costa-rica/after.jpg',
    '"Seeing the coastline recover has been incredible. The mangroves now protect our community from storms."',
    'Oceanic Shipping Co.', 50000.00, 'active',
    NOW(), NOW()
  ),
  (
    'story-002', 'Reforestation in the Brazilian Amazon', 'amazon-reforestation',
    'South America', 'Tropical', 'Native Hardwoods', 12000, 3500.75,
    '/images/success-stories/amazon-reforestation/before.jpg',
    '/images/success-stories/amazon-reforestation/after.jpg',
    '"Our children will grow up in a greener forest. This gives us hope for the future."',
    'GreenTech Industries', 120000.00, 'active',
    NOW(), NOW()
  ),
  (
    'story-003', 'Agroforestry in Kenya', 'kenya-agroforestry',
    'Sub-Saharan Africa', 'Arid', 'Acacia', 3000, 750.25,
    '/images/success-stories/kenya-agroforestry/before.jpg',
    '/images/success-stories/kenya-agroforestry/after.jpg',
    '"The trees have brought back the rains. Our farm is more productive than ever."',
    'EcoEnergy Corp.', 30000.00, 'active',
    NOW(), NOW()
  )
ON CONFLICT (id) DO NOTHING;
