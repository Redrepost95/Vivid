-- Vivid Real-Time Collaboration Rooms & Memberships (D1)

CREATE TABLE IF NOT EXISTS collab_rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  background TEXT NOT NULL DEFAULT 'white',
  is_animation INTEGER NOT NULL DEFAULT 0,
  snapshot_key TEXT NOT NULL,
  code_enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_collab_code ON collab_rooms(code);
CREATE INDEX IF NOT EXISTS idx_collab_owner ON collab_rooms(owner_id);

CREATE TABLE IF NOT EXISTS collab_members (
  room_id TEXT NOT NULL REFERENCES collab_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor',
  color_index INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_collab_member_user ON collab_members(user_id);
