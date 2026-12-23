CREATE TABLE IF NOT EXISTS tree_health_image_predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tree_id TEXT NOT NULL,
  checkin_id UUID NOT NULL UNIQUE REFERENCES tree_monthly_checkins(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('review_required', 'no_issue_detected', 'model_unavailable')),
  predicted_issue TEXT CHECK (predicted_issue IN ('pest_damage', 'drought_stress', 'disease', 'healthy')),
  confidence NUMERIC(5, 2) CHECK (confidence >= 0 AND confidence <= 100),
  model_version TEXT,
  reviewer_correction TEXT CHECK (reviewer_correction IN ('pest_damage', 'drought_stress', 'disease', 'healthy')),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_tree_health_image_predictions_review_queue
  ON tree_health_image_predictions (created_at DESC)
  WHERE status <> 'model_unavailable' AND reviewed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tree_health_image_predictions_accuracy
  ON tree_health_image_predictions (reviewed_at)
  WHERE reviewed_at IS NOT NULL;
