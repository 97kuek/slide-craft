export async function registerAccount(db, user) {
  await db.prepare(`INSERT INTO accounts (id, email) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET email = excluded.email`).bind(user.id, user.email).run();
}

export async function listDecks(db, owner) {
  const { results } = await db.prepare(`SELECT id, name, revision, updated_at AS updatedAt
    FROM decks WHERE owner_id = ? ORDER BY updated_at DESC, id LIMIT 100`).bind(owner).all();
  return results;
}

export function readDeck(db, owner, id) {
  return db.prepare('SELECT id, name, html, revision FROM decks WHERE owner_id = ? AND id = ?')
    .bind(owner, id).first();
}

export async function createDeck(db, owner, name, html) {
  const id = crypto.randomUUID();
  // Check the per-account limit in the same statement that creates the draft.
  const result = await db.prepare(`INSERT INTO decks (id, owner_id, name, html)
    SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM decks WHERE owner_id = ?) < 100`)
    .bind(id, owner, name, html, owner).run();
  return result.meta.changes ? { id, revision: 1 } : null;
}

export function updateDeck(db, owner, id, { name, html, revision }) {
  return db.prepare(`UPDATE decks SET name = ?, html = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE owner_id = ? AND id = ? AND revision = ? RETURNING id, revision`)
    .bind(name, html, owner, id, revision).first();
}

export async function deleteDeck(db, owner, id) {
  const result = await db.prepare('DELETE FROM decks WHERE owner_id = ? AND id = ?').bind(owner, id).run();
  return !!result.meta.changes;
}

export async function useAiQuota(db, owner) {
  const day = new Date().toISOString().slice(0, 10);
  const result = await db.prepare(`INSERT INTO ai_usage (day, owner_id, requests)
    SELECT ?, ?, 1 WHERE (SELECT COALESCE(SUM(requests), 0) FROM ai_usage WHERE day = ?) < 50
    ON CONFLICT(day, owner_id) DO UPDATE SET requests = requests + 1 WHERE requests < 5`)
    .bind(day, owner, day).run();
  return !!result.meta.changes;
}
