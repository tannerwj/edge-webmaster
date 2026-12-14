CREATE TABLE site_tasks (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  title TEXT NOT NULL,
  request TEXT NOT NULL,
  acceptance TEXT NOT NULL,
  priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 100),
  url TEXT NOT NULL DEFAULT '',
  finding_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  property TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL CHECK(origin IN ('owner','agent')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','claimed','blocked','review','done','cancelled')),
  owner TEXT NOT NULL DEFAULT '',
  session_hash TEXT NOT NULL DEFAULT '',
  lease_until INTEGER NOT NULL DEFAULT 0,
  event TEXT NOT NULL DEFAULT 'create',
  actor TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  change_id TEXT NOT NULL DEFAULT '',
  UNIQUE(site_url,external_id)
);
CREATE INDEX task_queue ON site_tasks(site_url,state,priority DESC,created_at);
CREATE INDEX task_pages ON site_tasks(site_url,url,state,lease_until);
CREATE UNIQUE INDEX task_finding ON site_tasks(site_url,finding_id)
  WHERE finding_id!='' AND state NOT IN ('done','cancelled');

CREATE TABLE site_task_events (
  task_id TEXT NOT NULL REFERENCES site_tasks(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  event TEXT NOT NULL,
  state TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL,
  note TEXT NOT NULL,
  evidence TEXT NOT NULL,
  change_id TEXT NOT NULL,
  PRIMARY KEY(task_id,revision)
);
CREATE TRIGGER task_created AFTER INSERT ON site_tasks BEGIN
  INSERT INTO site_task_events VALUES (NEW.id,NEW.revision,NEW.event,NEW.state,NEW.actor,NEW.actor_name,NEW.updated_at,NEW.lease_until,NEW.note,NEW.evidence,NEW.change_id);
END;
CREATE TRIGGER task_changed AFTER UPDATE ON site_tasks BEGIN
  INSERT INTO site_task_events VALUES (NEW.id,NEW.revision,NEW.event,NEW.state,NEW.actor,NEW.actor_name,NEW.updated_at,NEW.lease_until,NEW.note,NEW.evidence,NEW.change_id);
END;
