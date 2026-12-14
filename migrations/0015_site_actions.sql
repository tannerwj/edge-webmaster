CREATE TABLE site_actions (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  site_revision INTEGER NOT NULL,
  provider TEXT NOT NULL,
  property TEXT NOT NULL,
  operation TEXT NOT NULL,
  urls TEXT NOT NULL,
  reason TEXT NOT NULL,
  change_id TEXT REFERENCES site_changes(id),
  actor TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  external_id TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  updated_at INTEGER NOT NULL,
  decision TEXT NOT NULL DEFAULT '',
  receipt TEXT NOT NULL DEFAULT '',
  UNIQUE(site_url,external_id)
);
CREATE INDEX actions_by_site ON site_actions(site_url, status, created_at DESC, id);
CREATE INDEX actions_by_actor ON site_actions(actor, status);
CREATE INDEX actions_by_target ON site_actions(site_url,target_hash,status,updated_at);
CREATE UNIQUE INDEX actions_one_live ON site_actions(site_url,target_hash)
 WHERE status IN ('pending','sending','uncertain');

CREATE TRIGGER actions_stop_on_site_change AFTER UPDATE OF revision ON sites BEGIN
  UPDATE site_actions SET status='stale',updated_at=unixepoch(),decision='Profile or links changed.'
   WHERE site_url=NEW.site_url AND status='pending';
END;
CREATE TRIGGER actions_stop_on_revoke AFTER DELETE ON agent_tokens BEGIN
  UPDATE site_actions SET status='withdrawn',updated_at=unixepoch(),decision='Token revoked.'
   WHERE actor=OLD.id AND status='pending';
END;
