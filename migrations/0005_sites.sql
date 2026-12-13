CREATE TABLE sites (
  site_url TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  profile TEXT NOT NULL,
  properties TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX sites_recent ON sites(updated_at DESC, site_url);
CREATE TABLE site_changes (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  urls TEXT NOT NULL,
  notes TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  external_id TEXT,
  UNIQUE (site_url, external_id)
);
CREATE INDEX changes_recent ON site_changes(site_url, occurred_at DESC, id);
