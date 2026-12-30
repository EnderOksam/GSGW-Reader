-- Lookup indexes for comment queries.
-- to avoid burning through the D1 daily rows-read limit. (which I already did...)
-- to sen or lei we gotta be a bit less aggresive with the free limits on the D1
-- I will start toning things down myself but after I leave just be mindful of it since its the biggest bottleneck.
-- I already burned through it today and this should make it less taxing but we cant run this until 12/31/2026 (tommorow, in case I cant)

CREATE INDEX IF NOT EXISTS idx_comments_chapter_deleted
  ON comments (chapter, deleted, created_at, id);

CREATE INDEX IF NOT EXISTS idx_comments_deleted_created
  ON comments (deleted, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_comments_user_deleted_created
  ON comments (user_id, deleted, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_reactions_comment
  ON reactions (comment_id);

CREATE INDEX IF NOT EXISTS idx_chapter_reactions_chapter
  ON chapter_reactions (chapter);
