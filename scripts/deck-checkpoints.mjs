import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeAtomic, WorkspaceError } from './local-store.mjs';

// Each file is self-contained. Listing only needs filenames, even for large decks.
const stamp = /^(\d{13})-([a-f0-9]{64})-([a-f0-9-]{36})\.html$/;
export function deckCheckpoints(directory) {
  function list(id) {
    let files;
    try { files = readdirSync(join(directory, 'checkpoints', id)); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return files.sort().reverse().flatMap(key => {
      const match = stamp.exec(key);
      return match ? [{ key, date: new Date(Number(match[1])).toISOString(), revision: match[2] }] : [];
    });
  }
  function capture(deck) {
    const versions = list(deck.id);
    if (versions[0]?.revision === deck.revision) return versions;
    const folder = join(directory, 'checkpoints', deck.id);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const time = Math.max(Date.now(), (Date.parse(versions[0]?.date) || 0) + 1);
    const key = time + '-' + deck.revision + '-' + randomUUID() + '.html';
    writeAtomic(join(folder, key), deck.sourceHtml ?? deck.html);
    for (const old of versions.slice(19)) unlinkSync(join(folder, old.key));
    return list(deck.id);
  }
  function read(id, key) {
    if (typeof key !== 'string' || !stamp.test(key)) throw new WorkspaceError(400, '復元する版を選んでください。');
    try { return readFileSync(join(directory, 'checkpoints', id, key), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') throw new WorkspaceError(404, '指定した版が見つかりません。'); throw error; }
  }
  return { list, capture, read };
}
