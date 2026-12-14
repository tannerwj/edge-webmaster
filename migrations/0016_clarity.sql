CREATE TABLE site_clarity (
  site_url TEXT PRIMARY KEY REFERENCES sites(site_url) ON DELETE CASCADE,
  config_id TEXT UNIQUE NOT NULL,
  project_id TEXT NOT NULL,
  credential TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  cached_at INTEGER,
  cache TEXT
);

CREATE TABLE clarity_attempts (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL
);
CREATE INDEX clarity_project ON clarity_attempts(project_id, started_at);
CREATE INDEX clarity_token ON clarity_attempts(token_hash, started_at);
CREATE INDEX clarity_config ON clarity_attempts(config_id, started_at);
CREATE INDEX clarity_date ON clarity_attempts(started_at);

CREATE TRIGGER clarity_added AFTER INSERT ON site_clarity
BEGIN
  UPDATE sites SET properties=json_set(properties,'$.clarity',NEW.site_url),
    revision=revision+1,updated_at=NEW.updated_at WHERE site_url=NEW.site_url;
END;
CREATE TRIGGER clarity_rotated AFTER UPDATE OF config_id ON site_clarity
BEGIN
  UPDATE sites SET properties=json_set(properties,'$.clarity',NEW.site_url),
    revision=revision+1,updated_at=NEW.updated_at WHERE site_url=NEW.site_url;
END;
CREATE TRIGGER clarity_removed AFTER DELETE ON site_clarity
BEGIN
  UPDATE sites SET properties=json_remove(properties,'$.clarity'),
    revision=revision+1,updated_at=unixepoch() WHERE site_url=OLD.site_url;
END;
