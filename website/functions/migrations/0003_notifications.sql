CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reply_comment_id INTEGER NOT NULL UNIQUE REFERENCES comments (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON notifications (recipient_user_id, created_at DESC, id DESC);

INSERT OR IGNORE INTO notifications (recipient_user_id, reply_comment_id, created_at)
SELECT parent.user_id, reply.id, reply.created_at
FROM comments AS reply
JOIN comments AS parent ON parent.id = reply.parent_id
WHERE reply.parent_id IS NOT NULL
  AND reply.deleted = 0
  AND parent.deleted = 0
  AND parent.user_id <> reply.user_id
  AND reply.created_at >= datetime('now', '-14 days')
ORDER BY reply.created_at ASC, reply.id ASC;

CREATE TRIGGER IF NOT EXISTS comments_create_reply_notification
AFTER INSERT ON comments
WHEN NEW.parent_id IS NOT NULL
  AND NEW.deleted = 0
  AND NEW.is_legacy = 0
BEGIN
  INSERT OR IGNORE INTO notifications (recipient_user_id, reply_comment_id, created_at)
  SELECT parent.user_id, NEW.id, NEW.created_at
  FROM comments AS parent
  WHERE parent.id = NEW.parent_id
    AND parent.deleted = 0
    AND parent.user_id <> NEW.user_id;
END;
