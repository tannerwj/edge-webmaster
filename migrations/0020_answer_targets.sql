CREATE TABLE answer_targets (
  site_url TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  url TEXT,
  page_revision INTEGER,
  proof_index INTEGER,
  note TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (site_url, prompt_id),
  FOREIGN KEY (site_url,prompt_id) REFERENCES visibility_prompts(site_url,id) ON DELETE CASCADE,
  FOREIGN KEY (site_url,url) REFERENCES site_pages(site_url,url) ON DELETE CASCADE,
  CHECK ((url IS NULL AND page_revision IS NULL AND proof_index IS NULL)
    OR (url IS NOT NULL AND page_revision IS NOT NULL AND page_revision > 0)),
  CHECK (proof_index IS NULL OR proof_index BETWEEN 0 AND 9)
);
CREATE INDEX targets_by_page ON answer_targets(site_url,url);
