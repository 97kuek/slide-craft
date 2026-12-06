import { WorkspaceError } from './local-store.mjs';
import { applyLegacyAction, replaceLegacyData } from './source-html.mjs';

export const compatibilityPaths = new Set(['/list', '/deck', '/deck/save', '/deck/op', '/save']);

export async function legacyRoute({ request, path, search, sources, history, readBody }) {
  const { method } = request;
  if (path === '/list' && method === 'GET') {
    const { decks } = await sources.list();
    return decks.filter(deck => !deck.legacy).map(deck => ({
      path: deck.path, name: deck.name.replace(/\.html?$/i, ''), dir: deck.folder || '.',
      mtime: Date.parse(deck.updatedAt) / 1000, n: deck.count,
    }));
  }
  const direct = search.has('w');
  const deck = await sources.open(search.get(direct ? 'w' : 'f'), direct);
  const folder = deck.folder.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const base = '/w/' + (folder ? folder + '/' : '');
  const response = (html, revision, cur) => ({ html, mtime: revision, base, view: base + encodeURIComponent(deck.name), cur });
  if (path === '/deck' && method === 'GET') return response(deck.sourceHtml, deck.revision);
  if (method !== 'POST') throw new WorkspaceError(404, '項目が見つかりません。');
  const data = await readBody(request, Infinity);
  if (path === '/save') {
    const updated = replaceLegacyData(deck.sourceHtml, data);
    await history.update(deck.id, updated.html, deck.revision, true);
    return { rev: updated.rev };
  }
  if (path !== '/deck/save' && path !== '/deck/op') throw new WorkspaceError(404, '項目が見つかりません。');
  if (data?.mtime !== deck.revision) throw new WorkspaceError(409, 'ファイルが別の場所で更新されました。開き直してから編集してください。');
  if (path === '/deck/op' && data.op === 'undo') {
    const saved = await history.undo(deck.id, deck.revision);
    return response(saved.html, saved.revision);
  }
  const { html, current } = applyLegacyAction(deck.sourceHtml, data, path === '/deck/save');
  const saved = await history.update(deck.id, html, deck.revision, true);
  if (path === '/deck/save') return { mtime: saved.revision };
  return response(saved.html, saved.revision, current);
}
