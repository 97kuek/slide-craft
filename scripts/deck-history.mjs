import { maxDeckBytes, WorkspaceError } from './local-store.mjs';

export function createDeckHistory(store, sources, checkpoints) {
  const records = new Map();
  let bytes = 0;
  const raw = deck => deck.sourceHtml ?? deck.html;
  const get = id => id.startsWith('file-') ? sources.deck(id) : store.deck(id);
  const conflict = () => new WorkspaceError(409, 'ファイルが別の場所で更新されました。開き直してから編集してください。');

  function remove(entries, index) {
    const [entry] = entries.splice(index, 1);
    if (entry) bytes -= entry.size;
  }

  function drop(entries) {
    for (const entry of entries) bytes -= entry.size;
    entries.length = 0;
  }

  function clear(id) {
    const record = records.get(id);
    if (!record) return;
    drop(record.undo);
    drop(record.redo);
    records.delete(id);
  }

  function withHistory(deck) {
    if (!deck) return null;
    const record = records.get(deck.id);
    if (record && record.revision !== deck.revision) clear(deck.id);
    const current = records.get(deck.id);
    const { sourceHtml, writePath, mode, ...fields } = deck;
    return { ...fields, canUndo: Boolean(current?.undo.length), canRedo: Boolean(current?.redo.length) };
  }

  function push(entries, html) {
    const size = Buffer.byteLength(html);
    entries.push({ html, size });
    bytes += size;
    if (entries.length > 50) remove(entries, 0);
    while (bytes > maxDeckBytes * 50) {
      const [id, oldest] = records.entries().next().value;
      remove(oldest.undo.length ? oldest.undo : oldest.redo, 0);
      if (!oldest.undo.length && !oldest.redo.length) records.delete(id);
    }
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
      record = { undo: [], redo: [] };
      records.set(id, record);
    }
    drop(record.redo);
    record.revision = after.revision;
    push(record.undo, raw(before));
    return withHistory(after);
  }

  async function replay(id, revision, action) {
    const before = await requireCurrent(id, revision);
    withHistory(before);
    const record = records.get(id);
    const entries = record?.[action];
    const entry = entries?.at(-1);
    if (!entry) return withHistory(before);
    const after = write(before, entry.html, true);
    remove(entries, entries.length - 1);
    record.revision = after.revision;
    push(action === 'undo' ? record.redo : record.undo, raw(before));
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
    versions: id => run(id, async () => {
      const current = await get(id);
      if (!current) throw new WorkspaceError(404, '資料が見つかりません。');
      return { revision: current.revision, versions: checkpoints.list(id) };
    }),
    checkpoint: id => run(id, async () => {
      const current = await get(id);
      if (!current) throw new WorkspaceError(404, '資料が見つかりません。');
      return { revision: current.revision, versions: checkpoints.capture(current) };
    }),
    restore: (id, revision, key) => run(id, async () => {
      const current = await requireCurrent(id, revision);
      const html = checkpoints.read(id, key);
      checkpoints.capture(current);
      return update(id, html, revision, true);
    }),
    withHistory, clear,
    update: (id, html, revision, restore) => run(id, () => update(id, html, revision, restore)),
    undo: (id, revision) => run(id, () => replay(id, revision, 'undo')),
    redo: (id, revision) => run(id, () => replay(id, revision, 'redo')),
  };
}
