import { deckCheckpoints } from './deck-checkpoints.mjs';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { maxDeckBytes, openLocalWorkspace, recordId, WorkspaceError } from './local-store.mjs';
import { inspectSource } from './source-html.mjs';
import { createSourceFiles } from './source-files.mjs';
import { createDeckHistory } from './deck-history.mjs';
import { compatibilityPaths, legacyRoute } from './legacy-routes.mjs';

const assetRoot = fileURLToPath(new URL('../dist/', import.meta.url));
export const defaultDataDirectory = join(homedir(), '.local', 'share', 'slide-craft', 'workspace');
export const defaultPort = 47615;

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
};
const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': [
    "default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    "script-src 'self'", "style-src 'self' 'unsafe-inline'", "connect-src 'self' blob:",
    "frame-src 'self'", "img-src 'self' data: blob:", "font-src 'self' data: blob:", "form-action 'self'",
  ].join('; '),
};

function json(response, status, data) {
  response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function bodyOf(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new WorkspaceError(400, '送信形式を確認してください。');
  }
  const parts = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new WorkspaceError(413, '保存できるファイルの大きさを超えています。');
    }
    parts.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(parts).toString()); }
  catch { throw new WorkspaceError(400, '送信内容を読み込めませんでした。'); }
}

function missing() {
  return new WorkspaceError(404, '項目が見つかりません。');
}

function required(record) {
  if (!record) throw missing();
  return record;
}

async function api(request, response, store, sources, history, path, search) {
  if (path === '/api/source-files' && request.method === 'GET') {
    return json(response, 200, await sources.list());
  }
  if (path === '/api/source-file' && request.method === 'GET') {
    const relative = search.has('w');
    const value = search.get(relative ? 'w' : 'f');
    if (!relative && value && !value.includes('\0')) {
      const saved = store.listDecks().find(deck => deck.path === resolve(value));
      if (saved) return json(response, 200, await history.get(saved.id));
    }
    return json(response, 200, history.withHistory(await sources.open(value, relative)));
  }
  if (path.startsWith('/api/source-assets/') && ['GET', 'HEAD'].includes(request.method)) {
    const [, , , key, ...parts] = path.split('/');
    const { file, info } = await sources.asset(key, parts.join('/'));
    return sendFile(request, response, file, info, { 'content-security-policy': "sandbox; default-src 'none'" });
  }
  const [, , resource, id, extra] = path.split('/');
  const method = request.method;
  const sourceId = resource === 'decks' && /^file-[0-9a-f]{32}$/.test(id ?? '');
  if (id !== undefined && !sourceId && !recordId.test(id)) throw missing();
  const historyAction = resource === 'decks' && id && ['undo', 'redo'].includes(extra) && method === 'POST' &&
    path === '/api/decks/' + id + '/' + extra;
  if (resource === 'templates' && id && method === 'GET' && path === '/api/templates/' + id + '/html') {
    const template = required(store.template(id));
    response.writeHead(200, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
    return response.end(template.html);
  }
  if (resource === 'decks' && id && path === '/api/decks/' + id + '/checkpoints') {
    if (method === 'GET') return json(response, 200, await history.versions(id));
    if (method === 'POST') return json(response, 200, await history.checkpoint(id));
  }
  if (resource === 'decks' && id && path === '/api/decks/' + id + '/restore' && method === 'POST') {
    const body = await bodyOf(request, 2048);
    return json(response, 200, await history.restore(id, body.revision, body.key));
  }
  if (extra !== undefined && !historyAction) throw missing();

  if (resource === 'decks') {
    if (historyAction) {
      const body = await bodyOf(request, 1024);
      return json(response, 200, await history[extra](id, body.revision));
    }
    if (!id && method === 'GET') return json(response, 200, store.listDecks());
    if (id && method === 'GET') return json(response, 200, required(await history.get(id)));
    if (id && method === 'DELETE') {
      if (sourceId) throw missing();
      store.deleteDeck(id);
      history.clear(id);
      return json(response, 200, { deleted: true });
    }
    if ((!id && method === 'POST') || (id && method === 'PUT')) {
      const body = await bodyOf(request, sourceId ? Infinity : maxDeckBytes * 2 + 4096);
      const saved = id ? await history.update(id, body.html, body.revision) : store.createDeck(body);
      const { name, path, revision, canUndo = false, canRedo = false } = saved;
      return json(response, id ? 200 : 201, { id: saved.id, name, path, revision, canUndo, canRedo });
    }
  }

  if (resource === 'outline-drafts') {
    if (!id && method === 'GET') return json(response, 200, store.listOutlines());
    if (id && method === 'GET') return json(response, 200, required(store.outline(id)));
    if (id && method === 'PUT') return json(response, 200, store.saveOutline(id, await bodyOf(request, 512 * 1024)));
    if (id && method === 'DELETE') {
      store.deleteOutline(id);
      return json(response, 200, { deleted: true });
    }
  }

  if (resource === 'templates') {
    if (!id && method === 'GET') return json(response, 200, store.listTemplates());
    if (id && method === 'GET') return json(response, 200, required(store.template(id)));
    if ((!id && method === 'POST') || (id && method === 'PUT')) {
      const body = await bodyOf(request, maxDeckBytes * 2 + 4096);
      const source = typeof body?.html === 'string' && inspectSource(body.html, { sameParent: true });
      if (!source || source.legacy || !source.count) {
        throw new WorkspaceError(400, 'スライドを含むHTMLを選んでください。');
      }
      const saved = store.saveTemplate(id ?? randomUUID(), { ...body, revision: id ? body.revision : 0 });
      return json(response, id ? 200 : 201, saved);
    }
    if (id && method === 'DELETE') {
      store.deleteTemplate(id);
      return json(response, 200, { deleted: true });
    }
  }

  throw missing();
}

async function serveAsset(request, response, assets, path) {
  if (!['GET', 'HEAD'].includes(request.method)) throw missing();
  const file = resolve(assets, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(assets + sep)) throw missing();
  let info;
  try { info = await stat(file); }
  catch (error) { if (error.code === 'ENOENT') throw missing(); throw error; }
  if (!info.isFile()) throw missing();
  return sendFile(request, response, file, info);
}

async function sendFile(request, response, file, info, extra = {}) {
  response.writeHead(200, {
    ...headers, ...extra, 'content-type': mime[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': info.size,
  });
  if (request.method === 'HEAD') return response.end();
  await pipeline(createReadStream(file), response);
}

export async function startLocalServer({
  port = defaultPort, socket, directory = defaultDataDirectory, assets = assetRoot, idleMs = 0, projectRoots = [],
} = {}) {
  const store = openLocalWorkspace(directory);
  const sources = createSourceFiles(directory, projectRoots);
  const history = createDeckHistory(store, sources, deckCheckpoints(directory));
  const staticFiles = resolve(assets);
  let timer;
  const server = createServer(async (request, response) => {
    resetIdle();
    try {
      const allowed = ['127.0.0.1:', 'localhost:'].map(host => host + server.address().port);
      const host = request.headers.host;
      if (!allowed.includes(host)) throw new WorkspaceError(403, 'このアドレスからはアクセスできません。');
      const origin = 'http://' + host;
      const target = new URL(request.url, origin);
      if (target.origin !== origin) throw new WorkspaceError(403, 'このアドレスからはアクセスできません。');
      const path = decodeURIComponent(target.pathname);
      if (path === '/ping' && request.method === 'GET') {
        response.writeHead(200, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
        return response.end('storyboard');
      }
      if (path === '/api/health' && request.method === 'GET') return json(response, 200, { app: 'slide-craft' });
      const legacy = compatibilityPaths.has(path);
      const workspaceFile = path.startsWith('/w/');
      if (!path.startsWith('/api/') && !legacy && !workspaceFile) return await serveAsset(request, response, staticFiles, path);
      const from = request.headers.origin;
      if ((from && from !== origin) || (!['GET', 'HEAD'].includes(request.method) && !from) ||
          request.headers['sec-fetch-site'] === 'cross-site') {
        throw new WorkspaceError(403, '別のサイトからのアクセスは受け付けていません。');
      }
      if (workspaceFile && ['GET', 'HEAD'].includes(request.method)) {
        const relative = path.slice(3);
        if (/\.html?$/i.test(relative)) {
          await sources.open(relative, true);
          response.writeHead(302, { ...headers, location: '/?' + new URLSearchParams({ w: relative, view: '1' }) });
          return response.end();
        }
        const { file, info } = await sources.asset(null, relative);
        return await sendFile(request, response, file, info, { 'content-security-policy': "sandbox; default-src 'none'" });
      }
      if (legacy) {
        const data = await legacyRoute({ request, path, search: target.searchParams, sources, history, readBody: bodyOf });
        return json(response, 200, data);
      }
      await api(request, response, store, sources, history, path, target.searchParams);
    } catch (error) {
      if (!response.headersSent) {
        json(response, error.status ?? (error instanceof URIError ? 400 : 500),
          { error: error instanceof WorkspaceError ? error.message : 'ファイルを読み書きできませんでした。' });
      }
    }
  });
  function resetIdle() {
    if (!idleMs) return;
    clearTimeout(timer);
    timer = setTimeout(() => server.close(), idleMs);
    timer.unref();
  }
  server.once('close', () => clearTimeout(timer));
  await new Promise((ready, reject) => {
    server.once('error', reject);
    const settings = socket === undefined ? { port, host: '127.0.0.1' } : { fd: socket };
    server.listen(settings, () => {
      server.removeListener('error', reject);
      ready();
    });
  });
  resetIdle();
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fd = process.env.SLIDE_CRAFT_SOCKET_FD;
  const server = await startLocalServer({
    port: Number(process.env.SLIDE_CRAFT_PORT || defaultPort),
    directory: process.env.SLIDE_CRAFT_DATA_DIR || defaultDataDirectory,
    projectRoots: [process.env.SLIDE_CRAFT_PROJECT_ROOT || fileURLToPath(new URL('../', import.meta.url))],
    socket: fd === undefined ? undefined : Number(fd),
    idleMs: fd === undefined ? 0 : 10 * 60 * 1000,
  });
  console.log('Slide Craft at http://127.0.0.1:' + server.address().port + '/');
}
