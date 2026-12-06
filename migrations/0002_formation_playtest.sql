CREATE TABLE formation_queue (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  queued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX formation_queue_order ON formation_queue(queued_at);

CREATE TABLE formation_matches (
  id TEXT PRIMARY KEY,
  player_one TEXT NOT NULL REFERENCES players(id),
  player_two TEXT NOT NULL REFERENCES players(id),
  state_json TEXT NOT NULL CHECK(json_valid(state_json)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  winner TEXT CHECK(winner IN ('you', 'bot')),
  command_id TEXT,
  command_actor TEXT,
  command_json TEXT,
  CHECK(player_one <> player_two),
  CHECK((finished_at IS NULL AND winner IS NULL) OR (finished_at IS NOT NULL AND winner IS NOT NULL))
) STRICT;
CREATE INDEX formation_match_one ON formation_matches(player_one, finished_at);
CREATE INDEX formation_match_two ON formation_matches(player_two, finished_at);

CREATE TABLE formation_commands (
  match_id TEXT NOT NULL REFERENCES formation_matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id),
  command_id TEXT NOT NULL,
  command_json TEXT NOT NULL CHECK(json_valid(command_json)),
  revision INTEGER NOT NULL,
  PRIMARY KEY (match_id, player_id, command_id),
  UNIQUE (match_id, revision)
) STRICT;

CREATE TRIGGER formation_remove_paired_players AFTER INSERT ON formation_matches
BEGIN
  DELETE FROM formation_queue WHERE player_id IN (NEW.player_one, NEW.player_two);
END;

CREATE TRIGGER formation_record_command AFTER UPDATE OF revision ON formation_matches
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO formation_commands (match_id, player_id, command_id, command_json, revision)
  VALUES (NEW.id, NEW.command_actor, NEW.command_id, NEW.command_json, NEW.revision);
END;
