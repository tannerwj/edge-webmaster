CREATE TABLE visibility_prompts (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  id TEXT NOT NULL,
  question TEXT NOT NULL,
  topic TEXT NOT NULL,
  market TEXT NOT NULL,
  language TEXT NOT NULL,
  intent INTEGER NOT NULL CHECK(intent BETWEEN 1 AND 5),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(site_url,id),
  UNIQUE(site_url,question,market,language)
);
CREATE INDEX prompts_by_site ON visibility_prompts(site_url,active,created_at,id);

CREATE TABLE visibility_answers (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  answer TEXT NOT NULL,
  citations TEXT NOT NULL,
  searches TEXT NOT NULL,
  followups TEXT NOT NULL,
  mentions TEXT NOT NULL,
  review TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  external_id TEXT,
  fingerprint TEXT NOT NULL,
  FOREIGN KEY(site_url,prompt_id) REFERENCES visibility_prompts(site_url,id) ON DELETE CASCADE,
  UNIQUE(site_url,external_id)
);
CREATE INDEX answers_recent ON visibility_answers(site_url,observed_at DESC,id);
CREATE INDEX answers_prompt ON visibility_answers(site_url,prompt_id,observed_at DESC,id);

CREATE TABLE visibility_sources (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  url TEXT NOT NULL,
  effort INTEGER NOT NULL CHECK(effort BETWEEN 1 AND 5),
  cost REAL,
  note TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(site_url,url)
);
