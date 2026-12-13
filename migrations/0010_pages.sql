CREATE TABLE site_pages (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  intent INTEGER NOT NULL,
  expectation TEXT NOT NULL,
  canonical TEXT NOT NULL,
  evidence TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  modified_at INTEGER,
  observed_at INTEGER NOT NULL,
  links_known INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  batch TEXT NOT NULL,
  PRIMARY KEY(site_url,url)
);
CREATE INDEX pages_by_batch ON site_pages(site_url,batch);
CREATE INDEX pages_by_hash ON site_pages(site_url,content_hash);
CREATE INDEX pages_by_recent ON site_pages(site_url,observed_at DESC,url);

CREATE TABLE site_page_links (
  site_url TEXT NOT NULL,
  source_url TEXT NOT NULL,
  target_url TEXT NOT NULL,
  PRIMARY KEY(site_url,source_url,target_url),
  FOREIGN KEY(site_url,source_url) REFERENCES site_pages(site_url,url) ON DELETE CASCADE
);
CREATE INDEX links_to ON site_page_links(site_url,target_url,source_url);

CREATE TABLE site_page_checks (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  url TEXT NOT NULL,
  provider TEXT NOT NULL,
  property TEXT NOT NULL,
  day TEXT NOT NULL,
  inspected_at INTEGER NOT NULL,
  detail TEXT NOT NULL,
  PRIMARY KEY(site_url,provider,property,url,day)
);
CREATE INDEX inspections_recent ON site_page_checks(site_url,provider,property,inspected_at DESC);
