CREATE TABLE visibility_engines (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  config_id TEXT NOT NULL UNIQUE,
  model TEXT NOT NULL,
  secret TEXT NOT NULL,
  daily_cap INTEGER NOT NULL CHECK(daily_cap BETWEEN 1 AND 100),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(site_url, engine)
);

-- Permissions are tied to one immutable prompt and one credential/model revision.
-- Old grants and attempts stay in the ledger even after a key is unlinked.
CREATE TABLE visibility_approvals (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  config_id TEXT NOT NULL,
  max_runs INTEGER NOT NULL CHECK(max_runs BETWEEN 1 AND 30),
  interval_hours INTEGER NOT NULL CHECK(interval_hours BETWEEN 0 AND 168),
  allow_agents INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY(site_url,prompt_id) REFERENCES visibility_prompts(site_url,id) ON DELETE CASCADE
);
CREATE INDEX approvals_by_site ON visibility_approvals(site_url,created_at DESC);

CREATE TABLE visibility_runs (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL,
  approval_id TEXT NOT NULL REFERENCES visibility_approvals(id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  request_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK(status IN ('reserved','success','failed')),
  answer_id TEXT,
  detail TEXT,
  UNIQUE(site_url,request_id)
);
CREATE INDEX runs_by_approval ON visibility_runs(approval_id,started_at DESC);
CREATE INDEX runs_by_engine ON visibility_runs(site_url,engine,started_at DESC);
