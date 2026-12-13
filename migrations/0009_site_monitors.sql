CREATE TABLE site_monitors (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  source TEXT NOT NULL,
  property TEXT NOT NULL,
  every_days INTEGER NOT NULL CHECK(every_days BETWEEN 1 AND 90),
  rule TEXT,
  updated_at INTEGER NOT NULL,
  last_attempt INTEGER,
  last_failure TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  UNIQUE(site_url,source,property)
);
