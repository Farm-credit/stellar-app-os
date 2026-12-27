-- Migration 047: Carbon projects inventory and inventory change ledger (#1996)
-- Stores verified project metadata and available/retired supply reconciled with
-- the Soroban carbon-credits contract, plus an idempotent ledger of purchases
-- and retirements that mutate live inventory counters.

CREATE TABLE IF NOT EXISTS carbon_projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  country TEXT NOT NULL,
  project_type TEXT NOT NULL,
  registry TEXT NOT NULL,
  registry_project_id TEXT NOT NULL,
  methodology TEXT NOT NULL,
  methodology_slug TEXT,
  vintage_year INTEGER NOT NULL CHECK (vintage_year BETWEEN 1990 AND 2100),
  price_per_ton NUMERIC(12, 2) NOT NULL CHECK (price_per_ton >= 0),
  total_supply NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_supply >= 0),
  available_supply NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (available_supply >= 0),
  retired_supply NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (retired_supply >= 0),
  co2_tonnes NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (co2_tonnes >= 0),
  verification_status TEXT NOT NULL DEFAULT 'verified',
  contract_project_id TEXT,
  image_url TEXT,
  description TEXT,
  co_benefits JSONB NOT NULL DEFAULT '[]'::jsonb,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_carbon_projects_verified
  ON carbon_projects (verification_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_carbon_projects_contract_project_id
  ON carbon_projects (contract_project_id)
  WHERE contract_project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS carbon_project_inventory_events (
  id BIGSERIAL PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES carbon_projects(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('purchase', 'retirement')),
  quantity NUMERIC(14, 2) NOT NULL CHECK (quantity > 0),
  tx_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_carbon_project_inventory_events_project
  ON carbon_project_inventory_events (project_id, created_at DESC);

INSERT INTO carbon_projects (
  id, name, location, country, project_type, registry, registry_project_id,
  methodology, vintage_year, price_per_ton, total_supply, available_supply,
  retired_supply, co2_tonnes, verification_status, contract_project_id,
  description, co_benefits, latitude, longitude
) VALUES
  (
    'proj-001', 'Amazon Rainforest Reforestation', 'Brazil, Amazon Basin', 'Brazil',
    'Reforestation', 'Gold Standard', 'GS-1001',
    'Reforestation and Afforestation', 2023, 45.50, 1250.75, 1250.75,
    0, 1250.75, 'verified', NULL,
    'Large-scale reforestation and biodiversity protection in the Brazilian Amazon Basin',
    '["Biodiversity", "Water Conservation", "Indigenous Communities"]'::jsonb,
    -3.4653, -62.2159
  ),
  (
    'proj-002', 'Wind Energy Farm - Texas', 'Texas, USA', 'United States',
    'Renewable Energy', 'Verra (VCS)', 'VCS-1002',
    'ACM0002 Grid-Connected Electricity Generation', 2024, 38.25, 850.30, 850.30,
    0, 850.30, 'verified', NULL,
    'Renewable wind energy generation displacing fossil fuel peaking in West Texas',
    '["Clean Energy", "Job Creation"]'::jsonb,
    31.9686, -99.9018
  ),
  (
    'proj-003', 'Solar Power Initiative - India', 'Rural India', 'India',
    'Renewable Energy', 'Climate Action Reserve', 'CAR-1003',
    'Solar Energy Generation', 2023, 42.00, 0, 0,
    0, 0, 'verified', NULL,
    'Community solar installations providing reliable clean power across rural India',
    '["Energy Access", "Education", "Health"]'::jsonb,
    23.5937, 78.9629
  ),
  (
    'proj-004', 'Mangrove Restoration - Indonesia', 'Indonesia, Coastal Regions', 'Indonesia',
    'Mangrove Restoration', 'Plan Vivo', 'PV-1004',
    'Blue Carbon Mangrove Restoration', 2024, 55.75, 2100.50, 2100.50,
    0, 2100.50, 'verified', NULL,
    'Coastal blue carbon mangrove restoration and coastal storm surge defense program',
    '["Coastal Protection", "Fisheries", "Biodiversity"]'::jsonb,
    -2.5489, 118.0149
  ),
  (
    'proj-005', 'Sustainable Agriculture - Kenya', 'Kenya, East Africa', 'Kenya',
    'Sustainable Agriculture', 'Gold Standard', 'GS-1005',
    'Regenerative Agriculture and Soil Carbon', 2022, 35.00, 450.20, 450.20,
    0, 450.20, 'verified', NULL,
    'Regenerative farming practices, biochar soil carbon, and tree planting in East Africa',
    '["Soil Health", "Food Security", "Farmer Income"]'::jsonb,
    -0.0236, 37.9062
  ),
  (
    'proj-006', 'Great Green Wall Agroforestry - Senegal', 'Senegal, Sahel Region', 'Senegal',
    'Reforestation', 'Verra (VCS)', 'VCS-1006',
    'Assisted Natural Regeneration', 2024, 40.00, 3200.00, 3200.00,
    0, 3200.00, 'verified', NULL,
    'Community-led shelterbelt tree planting combating desertification in the Sahel',
    '["Anti-Desertification", "Microclimate Shield", "Women Cooperatives"]'::jsonb,
    14.4974, -14.4524
  ),
  (
    'proj-007', 'Boreal Peatland Rewetting - Canada', 'Ontario, Canada', 'Canada',
    'Reforestation', 'Gold Standard', 'GS-1007',
    'Peatland Rewetting and Conservation', 2023, 48.00, 920.00, 920.00,
    0, 920.00, 'verified', NULL,
    'Conserving deep organic soils and boreal forest through hydrological restoration',
    '["Carbon Stock Preservation", "Caribou Habitat"]'::jsonb,
    51.2538, -85.3232
  ),
  (
    'proj-008', 'Geothermal Clean Energy - Iceland', 'Hellisheidi, Iceland', 'Iceland',
    'Renewable Energy', 'Verra (VCS)', 'VCS-1008',
    'Geothermal Power Generation', 2024, 32.50, 1540.00, 1540.00,
    0, 1540.00, 'verified', NULL,
    'Harnessing volcanic geothermal power for zero-emission district power and heating',
    '["Baseload Renewable Power", "Zero NOx/SOx"]'::jsonb,
    64.0375, -21.4014
  ),
  (
    'proj-009', 'Northern Nigeria Savannah Agro-Forestry', 'Kaduna, Nigeria', 'Nigeria',
    'Sustainable Agriculture', 'Plan Vivo', 'PV-1009',
    'Agroforestry and Soil Carbon', 2023, 36.50, 1850.00, 1850.00,
    0, 1850.00, 'verified', NULL,
    'Smallholder indigenous acacia and shea tree planting with verified on-chain tracking',
    '["Farmer Payouts", "Soil Enrichment", "Drought Shield"]'::jsonb,
    10.5105, 7.4165
  ),
  (
    'proj-010', 'Blue Carbon Coastal Seagrass - Scotland', 'Outer Hebrides, United Kingdom', 'United Kingdom',
    'Mangrove Restoration', 'Gold Standard', 'GS-1010',
    'Seagrass Meadow Restoration', 2024, 62.00, 380.00, 380.00,
    0, 380.00, 'verified', NULL,
    'Restoration of natural sub-tidal seagrass meadows and marine carbon sinks',
    '["Marine Nursery", "Ocean De-acidification"]'::jsonb,
    57.5000, -7.2000
  ),
  (
    'proj-011', 'Regenerative Rangelands - Australia', 'Queensland, Australia', 'Australia',
    'Sustainable Agriculture', 'Climate Action Reserve', 'CAR-1011',
    'Regenerative Grazing Management', 2023, 39.00, 0, 0,
    0, 0, 'verified', NULL,
    'Adaptive multi-paddock rotational grazing revitalizing soil organic carbon in Queensland',
    '["Grassland Bird Sanctuary", "Drought Resilience"]'::jsonb,
    -22.5752, 144.0848
  ),
  (
    'proj-012', 'Sundarbans Mangrove Protection - Bangladesh', 'Khulna, Bangladesh', 'Bangladesh',
    'Mangrove Restoration', 'Verra (VCS)', 'VCS-1012',
    'Mangrove Conservation and Restoration', 2024, 58.00, 1670.00, 1670.00,
    0, 1670.00, 'verified', NULL,
    'Protecting the largest continuous mangrove forest and Bengal tiger sanctuary',
    '["Bengal Tiger Habitat", "Cyclone Buffer", "Fisheries"]'::jsonb,
    21.9497, 89.1833
  ),
  (
    'proj-013', 'Andean Cloud Forest Restoration - Peru', 'Cusco, Peru', 'Peru',
    'Reforestation', 'Gold Standard', 'GS-1013',
    'Cloud Forest Restoration', 2023, 46.50, 720.00, 720.00,
    0, 720.00, 'verified', NULL,
    'High-elevation Polylepis forest restoration protecting water catchments above Machu Picchu',
    '["Glacial Runoff Regulation", "Quechua Community Stewardship"]'::jsonb,
    -13.1631, -72.5450
  )
ON CONFLICT (id) DO NOTHING;
