CREATE TABLE site_sitemaps (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  sitemap_url TEXT NOT NULL,
  revision INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('urlset','index')),
  directory TEXT NOT NULL,
  complete INTEGER NOT NULL,
  entries TEXT NOT NULL,
  total INTEGER NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY(site_url,sitemap_url,revision)
);
CREATE INDEX recent_sitemaps ON site_sitemaps(site_url,recorded_at DESC,sitemap_url,revision DESC);
