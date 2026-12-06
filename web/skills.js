export const maxSkillLength = 12000;
export const skillIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function validSkill(skill) {
  return typeof skill?.name === 'string' && skill.name.trim().length > 0 && skill.name.length <= 80 &&
    typeof skill.markdown === 'string' && skill.markdown.trim().length > 0 && skill.markdown.length <= maxSkillLength;
}

export async function listSkills(db, owner) {
  const { results } = await db.prepare(`SELECT id, name, revision, updated_at AS updatedAt
    FROM skills WHERE owner_id = ? ORDER BY updated_at DESC, name, id`).bind(owner).all();
  return results;
}

export function readSkill(db, owner, id) {
  return db.prepare('SELECT id, name, markdown, revision FROM skills WHERE owner_id = ? AND id = ?')
    .bind(owner, id).first();
}

export async function createSkill(db, owner, { name, markdown }) {
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO skills (id, owner_id, name, markdown)
    SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM skills WHERE owner_id = ?) < 50`)
    .bind(id, owner, name.trim(), markdown, owner).run();
  return result.meta.changes ? { id, revision: 1 } : null;
}

export function updateSkill(db, owner, id, { name, markdown, revision }) {
  return db.prepare(`UPDATE skills SET name = ?, markdown = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE owner_id = ? AND id = ? AND revision = ? RETURNING id, revision`)
    .bind(name.trim(), markdown, owner, id, revision).first();
}

export async function deleteSkill(db, owner, id) {
  const result = await db.prepare('DELETE FROM skills WHERE owner_id = ? AND id = ?').bind(owner, id).run();
  return !!result.meta.changes;
}
