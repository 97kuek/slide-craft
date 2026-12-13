import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renameWithoutReplacing, WorkspaceError, writeAtomic } from './local-store.mjs';
import { inspectSource, mergeSource } from './source-html.mjs';

const ignored = new Set(['node_modules', '_downloads', '_trash', 'venv', '__pycache__', 'assets', 'dist', 'build', 'mock-kit']);
const validFile = name => /\.html?$/i.test(name);
const media = /\.(?:css|png|jpe?g|gif|webp|svg|avif|ico|bmp|woff2?|ttf|otf)$/i;
const digest = value => createHash('sha256').update(value).digest('hex');
const missing = () => new WorkspaceError(404, '作業フォルダにHTMLが見つかりません。');
const inaccessible = () => new WorkspaceError(403, '作業フォルダを読み取れません。macOSのアクセス許可を確認するか、HTMLと素材を別の作業フォルダに移してください。');

function statFile(path) {
  try {
    const info = statSync(path);
    return info.isFile() ? info : null;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    if (['EACCES', 'EPERM'].includes(error.code)) throw inaccessible();
    throw error;
  }
}

const inside = (root, path) => path.startsWith(root + sep);
const publicPath = path => path.split(sep).every(part => !part.startsWith('.') && part !== 'node_modules');
const encodePath = path => path.split(sep).map(encodeURIComponent).join('/');

function deckFileName(name) {
  if (typeof name !== 'string' || name.length > 240 || !name.trim()) throw new WorkspaceError(400, '資料名を入力してください。');
  const clean = basename(name.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean.replace(/\.html?$/i, '').replace(/^\.+/, '').slice(0, 70) || '資料');
}

export function createSourceFiles(dataDirectory, projectRoots) {
  const projects = join(resolve(dataDirectory), 'projects');
  mkdirSync(projects, { recursive: true, mode: 0o700 });
  // Folders the person picked in Finder as places to create decks. Only these (and the fixed roots) can be written.
  const registry = join(resolve(dataDirectory), 'folders.json');
  const location = root => ({ root, key: digest(root).slice(0, 16) });
  const fixed = [...new Set([...projectRoots.map(path => resolve(path)), projects])];
  const picked = [];
  try {
    for (const path of JSON.parse(readFileSync(registry, 'utf8')).folders ?? []) {
      if (typeof path === 'string' && isAbsolute(path) && !fixed.includes(path) && !picked.includes(path)) picked.push(path);
    }
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  const locations = [...fixed, ...picked].map(location);
  const files = new Map();
  const checks = new Map();

  function readable(location) {
    let check = checks.get(location.root);
    if (!check) {
      check = readdir(location.root, { withFileTypes: true })
        .catch(() => null)
        .finally(() => checks.delete(location.root));
      checks.set(location.root, check);
    }
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(null), 1500);
      check.then(result => {
        clearTimeout(timer);
        resolve(result);
      });
    });
  }

  function inspect(location, path, expected = false) {
    const rel = relative(location.root, path);
    if (!inside(location.root, path) || !publicPath(rel) || !validFile(path)) throw missing();
    const info = statFile(path);
    if (!info) throw missing();
    const actualRoot = realpathSync(location.root);
    const actualPath = realpathSync(path);
    if (!inside(actualRoot, actualPath) || !publicPath(relative(actualRoot, actualPath))) throw missing();
    const raw = readFileSync(path, 'utf8');
    const source = inspectSource(raw);
    if (!source && !expected) throw missing();
    if (!source) throw new WorkspaceError(400, '編集できるスライドが見つかりません。');
    const id = 'file-' + digest(path).slice(0, 32);
    files.set(id, { location, path });
    const base = '/api/source-assets/' + location.key + '/' + encodePath(rel);
    return { id, path, name: basename(path), projectRoot: location.root, folder: relative(location.root, resolve(path, '..')),
      updatedAt: info.mtime.toISOString(), source: base, count: source.count, direct: true,
      html: source.html, revision: digest(raw), sourceHtml: raw, writePath: actualPath, mode: info.mode & 0o777 };
  }

  async function list() {
    const candidates = new Map();
    const unavailable = [];
    function walk(location, folder, rootEntries) {
      let entries;
      try { entries = rootEntries ?? readdirSync(folder, { withFileTypes: true }); }
      catch (error) {
        if (folder === location.root && ['EACCES', 'EPERM'].includes(error.code)) unavailable.push(folder);
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const path = join(folder, entry.name);
        // A picked folder such as the Desktop can hold anything, so only its top level is listed.
        if (entry.isDirectory() && !ignored.has(entry.name) && !picked.includes(location.root)) walk(location, path);
        if (!entry.isFile() || !validFile(path) || /(?:_単体|^(?:sample|board|storyboard))\.html$/i.test(entry.name)) continue;
        try {
          const mtime = statFile(path)?.mtimeMs;
          if (mtime != null && !candidates.has(path)) candidates.set(path, { location, path, mtime });
        } catch (error) { if (!(error instanceof WorkspaceError)) throw error; }
      }
    }
    const accessible = await Promise.all(locations.map(readable));
    for (const [i, location] of locations.entries()) {
      if (accessible[i]) walk(location, location.root, accessible[i]);
      else unavailable.push(location.root);
    }
    const decks = [];
    for (const { location, path } of [...candidates.values()].sort((a, b) => b.mtime - a.mtime).slice(0, 300)) {
      try {
        const { html, sourceHtml, revision, writePath, mode: fileMode, ...summary } = inspect(location, path);
        decks.push(summary);
        if (decks.length === 120) break;
      } catch (error) { if (!(error instanceof WorkspaceError) && error.code !== 'ENOENT') throw error; }
    }
    return { decks, projects, unavailable };
  }

  async function open(value) {
    if (typeof value !== 'string' || !value || value.includes('\0')) throw missing();
    if (value.startsWith('file://')) {
      try { value = fileURLToPath(value); } catch { throw missing(); }
    }
    const candidates = [value.startsWith('~/') ? join(homedir(), value.slice(2)) : value];
    let error;
    for (const path of candidates) {
      if (!isAbsolute(path)) continue;
      const clean = resolve(path);
      const location = locations.find(({ root }) => inside(root, clean));
      if (!location) continue;
      try {
        if (!await readable(location)) throw inaccessible();
        return inspect(location, clean, true);
      } catch (failure) { error ??= failure; }
    }
    throw error ?? new WorkspaceError(404, '作業フォルダ内のスライドHTMLを指定してください。');
  }

  async function deck(id) {
    if (!files.has(id)) await list();
    const file = files.get(id);
    if (!file) return null;
    if (!await readable(file.location)) throw inaccessible();
    return inspect(file.location, file.path, true);
  }

  function update(current, html, restore = false) {
    const next = restore ? html : mergeSource(current.sourceHtml, html);
    if (next !== current.sourceHtml) {
      if (digest(readFileSync(current.writePath, 'utf8')) !== current.revision) {
        throw new WorkspaceError(409, 'ファイルが別の場所で更新されました。開き直してから編集してください。');
      }
      writeAtomic(current.writePath, next, current.mode);
    }
    const { location, path } = files.get(current.id);
    return inspect(location, path, true);
  }

  async function asset(key, path) {
    if (!publicPath(path) || !media.test(extname(path))) throw missing();
    const eligible = locations.filter(item => item.key === key);
    for (const location of eligible) {
      if (!await readable(location)) continue;
      const result = findAsset(location, path);
      if (result) return result;
    }
    throw missing();
  }

  function findAsset(location, path) {
    const absolute = resolve(location.root, path);
    if (!inside(location.root, absolute)) throw missing();
    const info = statFile(absolute);
    if (!info) return null;
    const actualRoot = realpathSync(location.root);
    const file = realpathSync(absolute);
    if (!inside(actualRoot, file) || !publicPath(relative(actualRoot, file))) throw missing();
    return { file, info };
  }

  function folders() {
    let home = homedir();
    try { home = realpathSync(home); } catch {}
    return picked.map(root => ({ key: location(root).key, path: root, name: basename(root),
      label: inside(home, root) ? '~/' + relative(home, root) : root, available: existsSync(root) }));
  }

  function addFolder(value) {
    if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0')) throw new WorkspaceError(400, 'フォルダを選んでください。');
    let root;
    try {
      root = realpathSync(resolve(value));
      if (!statSync(root).isDirectory()) throw new Error();
    } catch { throw new WorkspaceError(400, 'フォルダを開けませんでした。'); }
    const home = realpathSync(homedir());
    // The whole home folder or anything outside it would let the board write too widely.
    if (!inside(home, root) || !publicPath(relative(home, root))) {
      throw new WorkspaceError(400, 'ホームフォルダの中のフォルダを選んでください（ホームフォルダそのものや隠しフォルダは選べません）。');
    }
    if (!fixed.includes(root) && !picked.includes(root)) {
      picked.push(root);
      locations.push(location(root));
      writeAtomic(registry, JSON.stringify({ folders: picked }, null, 2) + '\n');
    }
    return { key: location(root).key, folders: folders() };
  }

  function create(key, name, html) {
    const target = locations.find(item => item.key === key && picked.includes(item.root));
    if (!target) throw new WorkspaceError(404, '保存先のフォルダが見つかりません。もう一度選んでください。');
    if (typeof html !== 'string' || !inspectSource(html)) throw new WorkspaceError(400, '編集できるスライドが見つかりません。');
    const stem = deckFileName(name);
    let path;
    for (let n = 1; !path || existsSync(path); n++) {
      if (n > 99) throw new WorkspaceError(409, '同じ名前の資料が多すぎます。資料名を変えてください。');
      path = join(target.root, (n === 1 ? stem : stem + ' ' + n) + '.html');
    }
    writeAtomic(path, html, 0o644);
    return inspect(target, path, true);
  }

  // Renames an original HTML file in its own folder. The id follows the path, so the caller gets a new id.
  async function rename(id, name) {
    const current = await deck(id);
    if (!current) throw missing();
    const { location, path } = files.get(id);
    const next = join(dirname(path), deckFileName(name) + extname(path));
    if (next.toLowerCase() !== path.toLowerCase()) renameWithoutReplacing(path, next);
    else if (next !== path) renameSync(path, next);
    files.delete(id);
    return inspect(location, next, true);
  }

  return { list, open, deck, update, asset, folders, addFolder, create, rename };
}
