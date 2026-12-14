CREATE TABLE visibility_studies (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  id TEXT NOT NULL,
  spec TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  external_id TEXT,
  PRIMARY KEY(site_url,id),
  UNIQUE(site_url,external_id)
);
CREATE INDEX studies_latest ON visibility_studies(site_url,created_at DESC,id);
CREATE INDEX samples_by_target ON visibility_answers(site_url,prompt_id,engine,model,channel,observed_at);
ALTER TABLE visibility_answers ADD COLUMN classification TEXT;
