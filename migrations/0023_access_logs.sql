CREATE TABLE site_log_days (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  day TEXT NOT NULL,
  revision INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  format TEXT NOT NULL,
  complete INTEGER NOT NULL,
  digest TEXT NOT NULL,
  totals TEXT NOT NULL,
  agents TEXT NOT NULL,
  pages TEXT NOT NULL,
  PRIMARY KEY (site_url, day, revision)
);
