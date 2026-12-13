CREATE TABLE site_reports (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  source TEXT NOT NULL,
  property TEXT NOT NULL,
  day TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL,
  UNIQUE(site_url, source, property, day)
);
CREATE INDEX reports_by_site ON site_reports(site_url, source, property, captured_at DESC);

CREATE TABLE site_reviews (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  finding_id TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY(site_url, finding_id)
);
