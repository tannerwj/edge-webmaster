-- Reuse existing tool history. A single indexed lookup finds the last call per grant.
CREATE INDEX mcp_calls_by_agent ON mcp_calls(token_id, started_at DESC, id DESC);
CREATE TABLE oauth_activity (
  actor TEXT PRIMARY KEY,
  connected_at INTEGER,
  label TEXT NOT NULL DEFAULT ''
);
