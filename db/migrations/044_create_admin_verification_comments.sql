-- Persist threaded reviewer comments for the live admin verification queue.
CREATE TABLE IF NOT EXISTS admin_verification_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id TEXT NOT NULL,
  parent_id UUID REFERENCES admin_verification_comments(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  author_display TEXT NOT NULL,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_verification_comments_project_created
  ON admin_verification_comments (project_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_admin_verification_comments_parent
  ON admin_verification_comments (parent_id) WHERE parent_id IS NOT NULL;
