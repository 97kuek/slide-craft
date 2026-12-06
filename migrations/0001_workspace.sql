CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE decks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  html TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX decks_owner_updated ON decks(owner_id, updated_at DESC);

CREATE TABLE ai_usage (
  day TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  requests INTEGER NOT NULL,
  PRIMARY KEY (day, owner_id)
);
