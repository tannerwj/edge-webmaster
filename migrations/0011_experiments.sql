CREATE TABLE site_experiments (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  source TEXT NOT NULL,
  property TEXT NOT NULL,
  plan TEXT NOT NULL,
  change_id TEXT REFERENCES site_changes(id),
  windows TEXT,
  latest_id TEXT,
  decision TEXT,
  note TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  external_id TEXT,
  UNIQUE(site_url,external_id)
);
CREATE INDEX experiments_access ON site_experiments(site_url,source,property,updated_at DESC);

CREATE TABLE experiment_results (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL REFERENCES site_experiments(id) ON DELETE CASCADE,
  measured_at INTEGER NOT NULL,
  result TEXT NOT NULL
);
CREATE INDEX result_history ON experiment_results(experiment_id,measured_at DESC);
