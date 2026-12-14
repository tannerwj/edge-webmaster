CREATE TABLE release_checks (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('preview','live')),
  label TEXT NOT NULL,
  prefix TEXT NOT NULL,
  complete INTEGER NOT NULL,
  change_id TEXT NOT NULL,
  baseline_id TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  UNIQUE(site_url,external_id)
);
CREATE INDEX release_recent ON release_checks(site_url,stage,observed_at DESC,id);

CREATE TABLE release_pages (
  check_id TEXT NOT NULL REFERENCES release_checks(id) ON DELETE CASCADE,
  site_url TEXT NOT NULL,
  url TEXT NOT NULL,
  stage TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL,
  PRIMARY KEY(check_id,url)
);
CREATE INDEX release_by_page ON release_pages(site_url,stage,url,observed_at DESC,check_id);
CREATE INDEX release_by_time ON release_pages(site_url,stage,observed_at DESC,check_id);
