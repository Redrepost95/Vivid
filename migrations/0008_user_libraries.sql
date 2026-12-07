-- Synced per-account art library archive metadata (backed by MEDIA KV blob)
CREATE TABLE IF NOT EXISTS user_libraries (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  library_key TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
