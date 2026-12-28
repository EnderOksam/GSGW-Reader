CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  discord_dm_enabled INTEGER NOT NULL DEFAULT 0 CHECK (discord_dm_enabled IN (0, 1)),
  last_test_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
