CREATE TABLE site_source_checks (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  fact TEXT NOT NULL,
  url TEXT NOT NULL,
  revision INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  relation TEXT NOT NULL,
  publisher TEXT NOT NULL,
  publisher_key TEXT NOT NULL,
  finding TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  excerpt_key TEXT NOT NULL,
  note TEXT NOT NULL,
  origin TEXT NOT NULL,
  external_id TEXT,
  fingerprint TEXT NOT NULL,
  UNIQUE(site_url,external_id),
  UNIQUE(site_url,fact,url,revision)
);
CREATE INDEX checks_by_claim ON site_source_checks(site_url,fact,checked_at DESC,id);
