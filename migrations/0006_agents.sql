-- A program that reads and changes records through MCP as the person who connected it.
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people (id),
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL -- seconds since 1970
) STRICT;

CREATE INDEX agents_by_person ON agents (person_id);

-- What an agent has asked for and only its person can do. Answering a request removes it.
CREATE TABLE agent_requests (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  change TEXT NOT NULL, -- a SensitiveChange in src/requests.ts as JSON, which only identifies records
  UNIQUE (agent_id, change)
) STRICT;
