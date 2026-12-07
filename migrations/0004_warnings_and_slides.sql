-- Add content warning metadata (13+/16+/18+, gore, custom spoiler cover) and multi-slide JSON storage.
ALTER TABLE posts ADD COLUMN age_rating TEXT NOT NULL DEFAULT 'all';
ALTER TABLE posts ADD COLUMN is_gore INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN has_spoiler INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN spoiler_text TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN slides_json TEXT;
