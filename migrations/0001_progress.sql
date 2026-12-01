CREATE TABLE IF NOT EXISTS progress_runs (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 0),
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS progress_runs_updated ON progress_runs(updated_at DESC,id);
CREATE INDEX IF NOT EXISTS progress_runs_status ON progress_runs(status,updated_at DESC,id);
CREATE TABLE IF NOT EXISTS progress_meta (key TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL);
