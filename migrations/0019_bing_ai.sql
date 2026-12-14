CREATE TABLE bing_ai_exports (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  property TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pages','queries','pairs','daily')),
  revision INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  digest TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  data TEXT NOT NULL,
  UNIQUE(site_url,property,start_date,end_date,kind,revision)
);
CREATE INDEX bing_ai_recent ON bing_ai_exports(site_url,property,end_date DESC,start_date DESC,kind,revision DESC);
