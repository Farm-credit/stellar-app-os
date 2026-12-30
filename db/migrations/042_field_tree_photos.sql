CREATE TABLE IF NOT EXISTS field_tree_photos (
  id UUID PRIMARY KEY,
  tree_id BIGINT NOT NULL REFERENCES trees(id),
  planter_wallet TEXT NOT NULL,
  photo_key TEXT NOT NULL UNIQUE,
  tag TEXT NOT NULL CHECK (length(tag) BETWEEN 1 AND 100),
  latitude NUMERIC(5,2),
  longitude NUMERIC(5,2),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT field_photo_coordinates CHECK ((latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL AND
     latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);
CREATE INDEX IF NOT EXISTS field_tree_photos_tree ON field_tree_photos(tree_id, captured_at DESC);
