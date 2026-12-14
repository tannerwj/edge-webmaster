CREATE TABLE inventory_syncs (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  label TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  applied_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  changes TEXT NOT NULL,
  UNIQUE(site_url,digest)
);
CREATE INDEX inventory_syncs_recent ON inventory_syncs(site_url, applied_at DESC, id);
