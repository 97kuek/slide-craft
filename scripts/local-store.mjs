import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export const maxDeckBytes = 12 * 1024 * 1024;
export const recordId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class WorkspaceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const invalid = message => new WorkspaceError(400, message);
const missing = () => new WorkspaceError(404, '保存した項目が見つかりません。');
const conflict = () => new WorkspaceError(409, 'ファイルが別の場所で更新されました。開き直してから編集してください。');
const digest = value => createHash('sha256').update(value).digest('hex');
const bounded = (value, max) => typeof value === 'string' && value.length <= max;

function validOutline({ title, input, template, pages, turns = [] } = {}) {
  return bounded(title, 100) && bounded(input, 1200) && bounded(template, 100) &&
    Array.isArray(pages) && pages.length <= 100 &&
    pages.every(page => bounded(page?.title, 100) && bounded(page.message, 240) && bounded(page.evidence, 260)) &&
    Array.isArray(turns) && turns.every(turn => ['user', 'assistant'].includes(turn?.role) && bounded(turn.content, 1200));
}

function read(path) {
  try { return readFileSync(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function writeAtomic(path, text, mode = 0o600) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, text, { flag: 'wx', mode });
  try { renameSync(temporary, path); }
  finally {
    try { unlinkSync(temporary); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function fileName(name) {
  if (!bounded(name, 240) || !name.trim()) throw invalid('資料名を入力してください。');
  const clean = basename(name.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean.replace(/\.html?$/i, '').replace(/^\.+/, '').slice(0, 70) || '資料') + '.html';
}

// Renames a file without replacing another one: link fails with EEXIST when the name is taken.
export function renameWithoutReplacing(from, to) {
  if (from === to) return;
  try { linkSync(from, to); }
  catch (error) {
    if (error.code === 'EEXIST') throw new WorkspaceError(409, '同じ名前の資料がすでにあります。別の名前にしてください。');
    throw error;
  }
  unlinkSync(from);
}

export function openLocalWorkspace(directory) {
  const root = resolve(directory);
  const decks = join(root, 'decks');
  const outlines = join(root, 'outlines');
  const templates = join(root, 'templates');
  const trash = join(root, 'trash');
  for (const folder of [root, decks, outlines, templates, trash]) mkdirSync(folder, { recursive: true, mode: 0o700 });

  function deckInfo(id) {
    const folder = join(decks, id);
    let name;
    try {
      name = readdirSync(folder, { withFileTypes: true }).find(entry => entry.isFile() && /\.html?$/i.test(entry.name))?.name;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!name) return null;
    const path = join(folder, name);
    try { return { id, name, path, updatedAt: statSync(path).mtime.toISOString() }; }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  function deck(id) {
    const info = deckInfo(id);
    if (!info) return null;
    const { path } = info;
    const html = read(path);
    if (html === null) return null;
    return { ...info, html, revision: digest(html) };
  }

  function validateDeck(body) {
    if (typeof body?.html !== 'string' || !body.html.trim() || Buffer.byteLength(body.html) > maxDeckBytes) {
      throw invalid('保存できるHTMLは12 MBまでです。資料の内容を確認してください。');
    }
  }

  function createDeck(body, id = randomUUID()) {
    validateDeck(body);
    if (!recordId.test(id)) throw invalid('資料の形式を確認してください。');
    const existing = deck(id);
    if (existing) return existing;
    const name = fileName(body.name);
    const folder = join(decks, id);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeAtomic(join(folder, name), body.html);
    return deck(id);
  }

  function updateDeck(id, body) {
    validateDeck(body);
    const current = deck(id);
    if (!current) throw missing();
    if (current.revision !== body.revision) throw conflict();
    if (current.html !== body.html) writeAtomic(current.path, body.html);
    return deck(id);
  }

  function renameDeck(id, name) {
    const current = deckInfo(id);
    if (!current) throw missing();
    const next = fileName(name);
    if (next.toLowerCase() !== current.name.toLowerCase()) renameWithoutReplacing(current.path, join(decks, id, next));
    else if (next !== current.name) renameSync(current.path, join(decks, id, next));
    return deck(id);
  }

  function remove(folder, id) {
    try { renameSync(join(folder, id), join(trash, basename(folder) + '-' + id + '-' + randomUUID())); }
    catch (error) { if (error.code === 'ENOENT') throw missing(); throw error; }
  }

  function listDecks() {
    return readdirSync(decks, { withFileTypes: true }).filter(entry => entry.isDirectory() && recordId.test(entry.name))
      .map(entry => deckInfo(entry.name)).filter(Boolean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function jsonPath(folder, id) {
    return join(folder, id + '.json');
  }

  function readRecord(folder, id, listing = false) {
    const path = jsonPath(folder, id);
    const text = read(path);
    if (text === null) return null;
    const updatedAt = statSync(path).mtime.toISOString();
    let data;
    try { data = JSON.parse(text); }
    catch (error) {
      if (folder !== outlines || !(error instanceof SyntaxError)) throw error;
    }
    if (folder === outlines && !validOutline(data ?? {})) {
      if (listing) return { id, updatedAt, unreadable: true };
      throw new WorkspaceError(422, '骨子を読み込めません。CLIで内容を確認してください。 ' + path);
    }
    return { ...data, id, path, updatedAt, revision: digest(text) };
  }

  function saveRecord(folder, id, revision, data) {
    const record = readRecord(folder, id);
    if ((!record && revision !== 0) || (record && record.revision !== revision)) throw conflict();
    writeAtomic(jsonPath(folder, id), JSON.stringify(data, null, 2) + '\n');
    return readRecord(folder, id);
  }

  function listRecords(folder) {
    return readdirSync(folder, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.json') && recordId.test(entry.name.slice(0, -5)))
      .map(entry => readRecord(folder, entry.name.slice(0, -5), true)).filter(Boolean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function saveOutline(id, body) {
    const { title, input, template, pages, turns = [] } = body ?? {};
    if (!validOutline(body ?? {})) throw invalid('骨子の入力内容を確認してください。');
    return saveRecord(outlines, id, body.revision, {
      title, input, template,
      pages: pages.map(({ title, message, evidence }) => ({ title, message, evidence })),
      turns: turns.map(({ role, content }) => ({ role, content })),
    });
  }

  function template(id) {
    const metadata = readRecord(templates, id);
    if (!metadata?.sourceFile) return metadata;
    const path = join(templates, id + '.html');
    const html = read(path);
    if (html === null) throw new WorkspaceError(422, 'テンプレートのHTMLが見つかりません。 ' + path);
    return { ...metadata, html, path, revision: digest(metadata.revision + '\0' + html) };
  }

  function saveTemplate(id, body) {
    validateDeck(body);
    if (!bounded(body.name, 80) || !body.name.trim() || !bounded(body.description ?? '', 180)) {
      throw invalid('テンプレート名を入力してください。');
    }
    const previous = template(id);
    if (previous ? previous.revision !== body.revision : body.revision !== 0) throw conflict();
    const name = body.name.trim();
    const description = (body.description ?? '').trim();
    const path = join(templates, id + '.html');
    const changed = !previous?.sourceFile || previous.html !== body.html;
    if (changed) writeAtomic(path, body.html);
    try {
      if (!previous?.sourceFile || name !== previous.name || description !== previous.description) {
        writeAtomic(jsonPath(templates, id), JSON.stringify({ name, description, sourceFile: true }, null, 2) + '\n');
      }
    } catch (error) {
      if (changed && read(path) === body.html) {
        if (previous?.sourceFile) writeAtomic(path, previous.html);
        else unlinkSync(path);
      }
      throw error;
    }
    return template(id);
  }

  // Name and description of a template. Saved templates keep them in their record; built-in ones get an override.
  const labels = join(root, 'template-labels.json');
  function templateLabels() {
    try { return JSON.parse(read(labels) ?? '{}'); }
    catch { return {}; }
  }
  function labelTemplate(id, body) {
    if (!bounded(body?.name, 80) || !body.name.trim() || !bounded(body?.description ?? '', 180)) {
      throw invalid('テンプレート名を入力してください。');
    }
    const name = body.name.trim();
    const description = (body.description ?? '').trim();
    const metadata = recordId.test(id) ? readRecord(templates, id) : null;
    if (metadata) {
      writeAtomic(jsonPath(templates, id), JSON.stringify({ name, description, sourceFile: Boolean(metadata.sourceFile) }, null, 2) + '\n');
    } else {
      writeAtomic(labels, JSON.stringify({ ...templateLabels(), [id]: { name, description } }, null, 2) + '\n');
    }
    return { id, name, description };
  }

  function deleteTemplate(id) {
    const metadata = readRecord(templates, id);
    if (!metadata) throw missing();
    remove(templates, id + '.json');
    if (metadata.sourceFile && read(join(templates, id + '.html')) !== null) remove(templates, id + '.html');
  }

  return {
    listDecks, deck, createDeck, updateDeck, renameDeck, deleteDeck: id => remove(decks, id),
    listOutlines: () => listRecords(outlines).map(({ id, title, pages, turns = [], input, updatedAt, unreadable }) => {
      const name = unreadable ? '読み込めない骨子' : (title || pages[0]?.title || input || turns[0]?.content || '無題の骨子').trim().slice(0, 80);
      return { id, name, updatedAt };
    }),
    outline: id => readRecord(outlines, id), saveOutline,
    deleteOutline: id => remove(outlines, id + '.json'),
    listTemplates: () => listRecords(templates).map(({ id, name, description }) => ({ id, name, description })),
    template, saveTemplate, deleteTemplate, templateLabels, labelTemplate,
  };
}
