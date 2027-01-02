-- One versioned assignment list per edited connection. Existing single-site
-- connections keep their original permissions until the administrator edits them.
CREATE TABLE agent_websites (
  actor TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL CHECK(version >= 1),
  websites TEXT NOT NULL CHECK(json_type(websites) = 'array'),
  updated_at INTEGER NOT NULL
);
CREATE TRIGGER agent_websites_version BEFORE UPDATE ON agent_websites
WHEN NEW.version != OLD.version + 1
BEGIN
  SELECT RAISE(ABORT, 'Website access changed');
END;
CREATE TRIGGER revoke_token_websites AFTER DELETE ON agent_tokens
BEGIN
  DELETE FROM agent_websites WHERE actor = OLD.id;
END;
CREATE INDEX setup_by_actor ON site_provisioning(actor, state);
