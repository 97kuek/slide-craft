import { maxDeckBytes, WorkspaceError } from './local-store.mjs';

export function createDeckHistory(store, sources) {
  const records = new Map();
  let bytes = 0;
  const raw = deck => deck.sourceHtml ?? deck.html;
  const get = id => id.startsWith('file-') ? sources.deck(id) : store.deck(id);
  const conflict = () => new WorkspaceError(409, 'ファイルが別の場所で更新されました。開き直してから編集してください。');

  function remove(entries, index) {
    const [entry] = entries.splice(index, 1);
    if (entry) bytes -= entry.size;
  }

  function clear(id) {
    const record = records.get(id);
    if (record) for (const entry of record.entries) bytes -= entry.size;
    records.delete(id);
  }

  function withHistory(deck) {
    if (!deck) return null;
    const record = records.get(deck.id);
    if (record && record.revision !== deck.revision) clear(deck.id);
    const { sourceHtml, writePath, mode, ...fields } = deck;
    return { ...fields, canUndo: Boolean(records.get(deck.id)?.entries.length) };
  }

  async function requireCurrent(id, revision) {
    const deck = await get(id);
    if (!deck) throw new WorkspaceError(404, '保存した資料が見つかりません。');
    if (deck.revision !== revision) throw conflict();
    return deck;
  }

  function write(deck, html, restore = false) {
    return deck.direct ? sources.update(deck, html, restore) : store.updateDeck(deck.id, { html, revision: deck.revision });
  }

  async function update(id, html, revision, restore = false) {
    const before = await requireCurrent(id, revision);
    withHistory(before);
    const after = write(before, html, restore);
    if (after.revision === revision) return withHistory(after);
    let record = records.get(id);
    if (!record) {
      record = { entries: [] };
      records.set(id, record);
    }
    const htmlBefore = raw(before);
    const entry = { html: htmlBefore, size: Buffer.byteLength(htmlBefore) };
    record.entries.push(entry);
    record.revision = after.revision;
    bytes += entry.size;
    if (record.entries.length > 50) remove(record.entries, 0);
    while (bytes > maxDeckBytes * 50) {
      const oldest = records.values().next().value;
      remove(oldest.entries, 0);
      if (!oldest.entries.length) records.delete(records.keys().next().value);
    }
    return withHistory(after);
  }

  async function undo(id, revision) {
    const before = await requireCurrent(id, revision);
    withHistory(before);
    const record = records.get(id);
    const entry = record?.entries.at(-1);
    if (!entry) return withHistory(before);
    const after = write(before, entry.html, true);
    remove(record.entries, record.entries.length - 1);
    record.revision = after.revision;
    if (!record.entries.length) records.delete(id);
    return withHistory(after);
  }

  const pending = new Map();

  function run(id, operation) {
    const previous = pending.get(id);
    const result = (previous ? previous.catch(() => {}) : Promise.resolve()).then(operation);
    pending.set(id, result);
    return result.finally(() => {
      if (pending.get(id) === result) pending.delete(id);
    });
  }

  return {
    get: id => run(id, async () => withHistory(await get(id))),
    withHistory, clear,
    update: (id, html, revision, restore) => run(id, () => update(id, html, revision, restore)),
    undo: (id, revision) => run(id, () => undo(id, revision)),
  };
}
