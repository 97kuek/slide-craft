import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { slideFonts } from '../web/public/slide-defaults.js';

export const maxDeckBytes = 12 * 1024 * 1024;
export const recordId = /^(?:legacy|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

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

export function openLocalWorkspace(directory) {
  const root = resolve(directory);
  const decks = join(root, 'decks');
  const outlines = join(root, 'outlines');
  const skills = join(root, 'skills');
  const trash = join(root, 'trash');
  const defaultsFile = join(root, 'settings.json');
  for (const folder of [root, decks, outlines, skills, trash]) mkdirSync(folder, { recursive: true, mode: 0o700 });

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

  function readRecord(folder, id) {
    const path = jsonPath(folder, id);
    const text = read(path);
    if (text === null) return null;
    return { ...JSON.parse(text), id, path, updatedAt: statSync(path).mtime.toISOString(), revision: digest(text) };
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
      .map(entry => readRecord(folder, entry.name.slice(0, -5))).filter(Boolean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function saveOutline(id, body) {
    const { title, input, template, pages, turns = [] } = body ?? {};
    if (!bounded(title, 100) || !bounded(input, 1200) || !bounded(template, 100) ||
        !Array.isArray(pages) || pages.length > 100 ||
        !pages.every(page => bounded(page?.title, 100) && bounded(page.message, 240) && bounded(page.evidence, 260)) ||
        !Array.isArray(turns) || !turns.every(turn => ['user', 'assistant'].includes(turn?.role) && bounded(turn.content, 1200))) {
      throw invalid('骨子の入力内容を確認してください。');
    }
    return saveRecord(outlines, id, body.revision, {
      title, input, template,
      pages: pages.map(({ title, message, evidence }) => ({ title, message, evidence })),
      turns: turns.map(({ role, content }) => ({ role, content })),
    });
  }

  function saveSkill(id, body) {
    if (!bounded(body?.name, 80) || !body.name.trim() || !bounded(body.markdown, 14000) || !body.markdown.trim()) {
      throw invalid('スキル名と指示本文を入力してください。');
    }
    return saveRecord(skills, id, body.revision, { name: body.name.trim(), markdown: body.markdown });
  }

  function preferences() {
    const text = read(defaultsFile);
    const font = text === null ? null : JSON.parse(text).font;
    return { font: slideFonts.some(option => option.id === font) ? font : 'template' };
  }

  function savePreferences(body) {
    if (!slideFonts.some(option => option.id === body?.font)) throw invalid('一覧からフォントを選んでください。');
    writeAtomic(defaultsFile, JSON.stringify({ font: body.font }, null, 2) + '\n');
    return preferences();
  }

  return {
    listDecks, deck, createDeck, updateDeck, deleteDeck: id => remove(decks, id),
    listOutlines: () => listRecords(outlines).map(({ id, title, pages, turns, input, updatedAt }) =>
      ({ id, name: (title || pages[0]?.title || input || turns[0]?.content || '無題の骨子').trim().slice(0, 80), updatedAt })),
    outline: id => readRecord(outlines, id), saveOutline,
    deleteOutline: id => remove(outlines, id + '.json'),
    listSkills: () => listRecords(skills).map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
    skill: id => readRecord(skills, id), saveSkill,
    deleteSkill: id => remove(skills, id + '.json'),
    preferences, savePreferences,
  };
}
