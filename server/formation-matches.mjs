import { createMatch, playCard, formUnits, attack, endTurn, concede } from "../platform/game/formation-engine.mjs";
import { REALM_CATALOGUE } from "../platform/game/realms.mjs";
import { json, readJson } from "./http.mjs";
import { deckIdPattern as idPattern } from "./decks.mjs";

const PLAYTEST_REALM = REALM_CATALOGUE.find(realm => realm.id === "upper-strata");
const QUEUE_LIFETIME = 5 * 60_000;
const ACTIVE_PLAYER = "(player_one = ? OR player_two = ?)";
const commandTypes = new Set(["play", "form", "attack", "endTurn", "concede"]);
const cardPattern = /^ELI-[0-9]{3}$/;
const entityPattern = /^e[0-9]{1,8}$/;

function sideOf(row, player) {
  return row.player_one === player ? "you" : "bot";
}

function currentMatch(db, player) {
  return db.prepare(`SELECT * FROM formation_matches WHERE ${ACTIVE_PLAYER} AND finished_at IS NULL`)
    .bind(player, player).first();
}

function ownMatch(db, player, id) {
  return db.prepare(`SELECT * FROM formation_matches WHERE id = ? AND ${ACTIVE_PLAYER}`)
    .bind(id, player, player).first();
}

function publicSide(side) {
  return { health: side.health, resource: side.resource, board: side.board, discard: side.discard,
    handCount: side.hand.length, deckCount: side.deck.length };
}

function view(row, player) {
  const state = JSON.parse(row.state_json);
  const side = sideOf(row, player);
  const own = state.players[side];
  const other = state.players[side === "you" ? "bot" : "you"];
  return { id: row.id, revision: row.revision, turn: state.turn, yourTurn: side === state.active,
    result: row.winner ? row.winner === side ? "win" : "loss" : null,
    you: { ...publicSide(own), hand: own.hand }, opponent: publicSide(other), log: state.log.slice(-10) };
}

export async function queueStatus(db, player, now) {
  const match = await currentMatch(db, player);
  if (match) return json({ match: view(match, player), queued: false });
  const queued = await db.prepare("SELECT 1 FROM formation_queue WHERE player_id = ? AND expires_at > ?")
    .bind(player, now()).first();
  return json({ match: null, queued: Boolean(queued) });
}

export async function joinQueue(db, player, now) {
  const timestamp = now();
  const matchId = crypto.randomUUID();
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x1_0000_0000;
  const state = JSON.stringify(createMatch({ random, realm: PLAYTEST_REALM, humanOpponent: true }));
  const first = random() < 0.5;
  await db.batch([
    db.prepare("DELETE FROM formation_queue WHERE expires_at <= ?").bind(timestamp),
    db.prepare(`
      INSERT INTO formation_queue (player_id, queued_at, expires_at)
      SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM formation_matches WHERE ${ACTIVE_PLAYER} AND finished_at IS NULL)
      ON CONFLICT(player_id) DO UPDATE SET expires_at = excluded.expires_at
    `).bind(player, timestamp, timestamp + QUEUE_LIFETIME, player, player),
    db.prepare(`
      INSERT INTO formation_matches (id, player_one, player_two, state_json, created_at)
      SELECT ?, CASE WHEN ? THEN own.player_id ELSE rival.player_id END,
        CASE WHEN ? THEN rival.player_id ELSE own.player_id END, ?, ?
      FROM formation_queue own JOIN formation_queue rival ON own.player_id <> rival.player_id
      WHERE own.player_id = ? AND own.expires_at > ? AND rival.expires_at > ?
      ORDER BY rival.queued_at, rival.player_id LIMIT 1
    `).bind(matchId, Number(first), Number(first), state, timestamp, player, timestamp, timestamp)
  ]);
  return queueStatus(db, player, now);
}

export async function leaveQueue(db, player, now) {
  await db.prepare("DELETE FROM formation_queue WHERE player_id = ?").bind(player).run();
  return queueStatus(db, player, now);
}

export async function getMatch(db, player, id) {
  const match = await ownMatch(db, player, id);
  return match ? json({ match: view(match, player) }) : json({ error: "Match not found." }, 404);
}

function parseCommand(input) {
  if (!idPattern.test(input?.id ?? "") || !Number.isSafeInteger(input?.revision) || input.revision < 0
      || !commandTypes.has(input.type)) return null;
  const { id, revision, type, card, units, attacker, target } = input;
  if (type === "play" && cardPattern.test(card ?? "")) return { id, revision, type, card };
  if (type === "form" && cardPattern.test(card ?? "") && Array.isArray(units) && units.length <= 5
      && units.every(unit => typeof unit === "string" && entityPattern.test(unit))) return { id, revision, type, card, units };
  if (type === "attack" && entityPattern.test(attacker ?? "") && (target === null || entityPattern.test(target ?? ""))) {
    return { id, revision, type, attacker, target };
  }
  return type === "endTurn" || type === "concede" ? { id, revision, type } : null;
}

function advance(state, side, command) {
  if (command.type === "play") return playCard(state, side, command.card);
  if (command.type === "form") return formUnits(state, side, command.card, command.units);
  if (command.type === "attack") return attack(state, side, command.attacker, command.target);
  if (command.type === "endTurn") return endTurn(state, side);
  return concede(state, side);
}

async function replay(db, player, match, command) {
  const row = await db.prepare("SELECT command_json FROM formation_commands WHERE match_id = ? AND player_id = ? AND command_id = ?")
    .bind(match.id, player, command.id).first();
  if (!row) return null;
  return row.command_json === JSON.stringify(command)
    ? json({ match: view(await ownMatch(db, player, match.id), player) })
    : json({ error: "This command ID already belongs to a different action." }, 409);
}

export async function submitCommand(request, db, player, id, now) {
  const body = await readJson(request, 2048);
  if (body.response) return body.response;
  const command = parseCommand(body.data);
  if (!command) return json({ error: "Invalid match command." }, 422);
  const match = await ownMatch(db, player, id);
  if (!match) return json({ error: "Match not found." }, 404);
  const repeated = await replay(db, player, match, command);
  if (repeated) return repeated;
  if (match.finished_at || match.revision !== command.revision) {
    return json({ error: "The match has moved on.", match: view(match, player) }, 409);
  }

  const state = JSON.parse(match.state_json);
  const side = sideOf(match, player);
  try {
    advance(state, side, command);
  } catch (error) {
    return json({ error: error.message }, 422);
  }
  state.log = state.log.slice(-50);
  const updated = await db.prepare(`
    UPDATE formation_matches SET state_json = ?, revision = revision + 1, winner = ?, finished_at = ?,
      command_id = ?, command_actor = ?, command_json = ?
    WHERE id = ? AND revision = ? AND finished_at IS NULL RETURNING *
  `).bind(JSON.stringify(state), state.winner, state.winner ? now() : null, command.id, player, JSON.stringify(command),
    id, command.revision).first();

  if (updated) return json({ match: view(updated, player) });
  const latest = await ownMatch(db, player, id);
  return await replay(db, player, latest, command)
    ?? json({ error: "The match has moved on.", match: view(latest, player) }, 409);
}

export async function matchHistory(db, player) {
  const rows = await db.prepare(`
    SELECT id, winner, player_one, finished_at FROM formation_matches
    WHERE ${ACTIVE_PLAYER} AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 50
  `).bind(player, player).all();
  return json({ matches: rows.results.map(row => ({
    id: row.id, result: row.winner === sideOf(row, player) ? "win" : "loss", finishedAt: row.finished_at
  })) });
}
