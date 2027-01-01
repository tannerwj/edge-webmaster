-- A setup is owned by one consent or token, never by a client-supplied name.
CREATE TABLE site_provisioning (
  site_url TEXT NOT NULL REFERENCES sites(site_url) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('gsc','bing','ga4','indexnow')),
  state TEXT NOT NULL CHECK(state IN ('prepared','creating','created','streaming','uncertain','linked','retired')),
  credential TEXT NOT NULL,
  property TEXT,
  request TEXT,
  stream_request TEXT,
  measurement_id TEXT,
  sealed_key TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(site_url,actor,provider)
);
CREATE UNIQUE INDEX one_analytics_setup ON site_provisioning(site_url)
  WHERE provider='ga4' AND state NOT IN ('retired','linked');

-- A receipt and its exact link commit together. No lost updates to the site's
-- other mappings. A competing link or IndexNow key aborts the entire change.
CREATE TRIGGER provision_link AFTER UPDATE OF state ON site_provisioning
WHEN NEW.state='linked' AND OLD.state!='linked' BEGIN
  INSERT INTO settings(key,value,updated_at)
    SELECT 'cred:indexnow:' || NEW.site_url,OLD.sealed_key,unixepoch() WHERE NEW.provider='indexnow';
  UPDATE sites SET properties=json_set(properties,'$.' || NEW.provider, NEW.property),
    revision=revision+1,updated_at=unixepoch()
    WHERE site_url=NEW.site_url AND json_type(properties,'$.' || NEW.provider) IS NULL;
  SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT, 'Property already linked') END;
END;

CREATE TRIGGER retire_provision AFTER UPDATE OF properties ON sites BEGIN
  UPDATE site_provisioning SET state='retired',sealed_key=NULL,updated_at=unixepoch()
    WHERE site_url=NEW.site_url AND state!='retired' AND
      ((state='linked' AND json_extract(NEW.properties,'$.' || provider) IS NOT property)
       OR (state!='linked' AND json_type(NEW.properties,'$.' || provider) IS NOT NULL));
END;

CREATE TRIGGER revoke_setup AFTER DELETE ON agent_tokens BEGIN
  DELETE FROM site_provisioning WHERE actor=OLD.id AND state='prepared';
END;
