import { ELITEBORN_CARDS } from "../platform/game/eliteborn-catalogue.mjs";
import { REALM_CATALOGUE } from "../platform/game/realms.mjs";
import { validateDeck } from "../platform/game/deck-validation.mjs";
import { json, readJson } from "./http.mjs";

export const deckIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MAX_DRAFTS = 100;
const deckColumns = "id, name, realm_id, cards_json, revision, updated_at";

function toDraft(row) {
  return {
    id: row.id, name: row.name, realm: row.realm_id, cards: JSON.parse(row.cards_json),
    revision: row.revision, updatedAt: row.updated_at
  };
}

export async function listDrafts(db, playerId) {
  const items = await db.prepare(`
    SELECT ${deckColumns} FROM deck_drafts WHERE player_id = ? ORDER BY updated_at DESC, id ASC
  `).bind(playerId).all();
  return json({ drafts: items.results.map(toDraft) });
}

export async function saveDraft(request, db, playerId, deckId, now) {
  const { data, response } = await readJson(request);
  if (response) return response;
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  const realm = REALM_CATALOGUE.find(candidate => candidate.id === data?.realm);
  if (!name || name.length > 48 || !realm || !Number.isSafeInteger(data.revision) || data.revision < 0
      || !Array.isArray(data.cards) || data.cards.length > 120
      || data.cards.some(id => typeof id !== "string" || !/^[A-Z0-9-]{1,32}$/.test(id))) {
    return json({ error: "Provide a deck name, Realm, card IDs, and current draft revision." }, 422);
  }

  const catalogue = realm.id === "upper-strata" ? ELITEBORN_CARDS : [];
  const validation = validateDeck({ cards: data.cards, realm, catalogue });
  if (!validation.valid) return json({ error: "Review the card list before syncing.", validation }, 422);

  const timestamp = now();
  const cards = JSON.stringify(data.cards);
  const draft = data.revision === 0
    ? await db.prepare(`
        INSERT INTO deck_drafts (player_id, id, name, realm_id, cards_json, revision, updated_at)
        SELECT ?, ?, ?, ?, ?, 1, ?
        WHERE (SELECT COUNT(*) FROM deck_drafts WHERE player_id = ?) < ?
        ON CONFLICT(player_id, id) DO NOTHING RETURNING ${deckColumns}
      `).bind(playerId, deckId, name, realm.id, cards, timestamp, playerId, MAX_DRAFTS).first()
    : await db.prepare(`
        UPDATE deck_drafts SET name = ?, realm_id = ?, cards_json = ?, revision = revision + 1, updated_at = ?
        WHERE player_id = ? AND id = ? AND revision = ? RETURNING ${deckColumns}
      `).bind(name, realm.id, cards, timestamp, playerId, deckId, data.revision).first();

  if (draft) return json({ draft: toDraft(draft), validation }, data.revision === 0 ? 201 : 200);

  const existing = await db.prepare(`SELECT ${deckColumns} FROM deck_drafts WHERE player_id = ? AND id = ?`)
    .bind(playerId, deckId).first();
  if (existing && existing.name === name && existing.realm_id === realm.id && existing.cards_json === cards) {
    return json({ draft: toDraft(existing), validation });
  }
  if (!existing && data.revision === 0) return json({ error: "You have reached the synced draft limit." }, 409);
  return json({ error: "This draft changed on another device. Load the latest version before saving." }, 409);
}
