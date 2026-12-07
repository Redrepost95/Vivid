-- Require explicit creator opt-in consent before viewers can save or copy a Catalogue post's artwork.
ALTER TABLE posts ADD COLUMN allow_save INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN allow_copy INTEGER NOT NULL DEFAULT 0;
