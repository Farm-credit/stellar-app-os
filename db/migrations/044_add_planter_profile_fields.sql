-- Preserve all profile fields collected by the planter registration form.
-- Keep migration 003 immutable so already-deployed databases can upgrade safely.
ALTER TABLE planters
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS profile_photo_ipfs_cid TEXT;
