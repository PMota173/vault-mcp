CREATE TABLE IF NOT EXISTS notes (
  path TEXT PRIMARY KEY,
  sha TEXT NOT NULL,
  title TEXT NOT NULL,
  folder TEXT NOT NULL,
  type TEXT,
  status TEXT,
  created TEXT,
  tags TEXT NOT NULL DEFAULT '[]',   -- JSON array
  links TEXT NOT NULL DEFAULT '[]',  -- JSON array of [[targets]]
  indexed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,               -- sha1(path) + '#' + ord, also the Vectorize id
  path TEXT NOT NULL,
  ord INTEGER NOT NULL,
  heading TEXT NOT NULL,
  text TEXT NOT NULL,
  hash TEXT NOT NULL                 -- sha1(text): unchanged chunks are not re-embedded
);
CREATE INDEX IF NOT EXISTS chunks_path ON chunks(path);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS writes (ts INTEGER NOT NULL);
-- keep FTS in sync inside D1 so indexing needs fewer queries per invocation (free plan: 50)
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts (id, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN DELETE FROM chunks_fts WHERE id = old.id; END;
