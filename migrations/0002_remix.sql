-- Add creator opt-in remix support to Catalogue posts.
ALTER TABLE posts ADD COLUMN allow_remix INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN remix_key TEXT;
ALTER TABLE posts ADD COLUMN remix_count INTEGER NOT NULL DEFAULT 0;
