CREATE TABLE players (
  id TEXT PRIMARY KEY,
  network_subject TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE oauth_flows (
  browser_hash TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  return_route TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX oauth_flows_expiry ON oauth_flows(expires_at);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  network_expires_at INTEGER NOT NULL,
  network_refresh_token TEXT,
  refresh_lock_until INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE deck_drafts (
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 48),
  realm_id TEXT NOT NULL,
  cards_json TEXT NOT NULL CHECK(json_valid(cards_json) AND json_type(cards_json) = 'array'),
  revision INTEGER NOT NULL CHECK(revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, id)
) STRICT;
