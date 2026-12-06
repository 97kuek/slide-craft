import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { output } from './build-web.mjs';
import worker from '../web/worker.js';
import { sessionCookies } from '../web/auth.js';

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};

export async function makeLocalDatabase() {
  const database = new DatabaseSync(':memory:');
  const directory = new URL('../migrations/', import.meta.url);
  for (const filename of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    database.exec(await readFile(new URL(filename, directory), 'utf8'));
  }
  return {
    close: () => database.close(),
    prepare(sql) {
      const query = database.prepare(sql);
      return {
        bind(...parameters) {
          return {
            run: async () => ({ meta: query.run(...parameters) }),
            first: async () => query.get(...parameters) ?? null,
            all: async () => ({ results: query.all(...parameters) }),
          };
        },
      };
    },
  };
}

async function serve(request) {
  const path = decodeURIComponent(new URL(request.url).pathname);
  const file = resolve(output, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(output + sep)) return new Response('Not found', { status: 404 });
  try {
    return new Response(await readFile(file), {
      headers: { 'content-type': mime[extname(file)] ?? 'application/octet-stream' },
    });
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
    return new Response('Not found', { status: 404 });
  }
}

export async function startPreview({ port = 8787, suggest } = {}) {
  const db = await makeLocalDatabase();
  const user = { id: 'local-preview', email: 'local-preview@example.test' };
  const env = {
    GOOGLE_CLIENT_ID: 'local-preview.apps.googleusercontent.com',
    SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    DB: db,
    ASSETS: { fetch: serve },
  };
  if (suggest) {
    env.AI = { run: async (_, input) => ({ response: JSON.stringify(await suggest(JSON.parse(input.messages[1].content))) }) };
  }
  await db.prepare('INSERT INTO accounts (id, email) VALUES (?, ?)').bind(user.id, user.email).run();
  const [cookie] = await sessionCookies(user, env);

  const server = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers(incoming.headers);
      headers.set('cookie', cookie.split(';')[0]);
      const request = new Request('http://' + incoming.headers.host + incoming.url, {
        method: incoming.method,
        headers,
        body: ['GET', 'HEAD'].includes(incoming.method) ? undefined : Readable.toWeb(incoming),
        duplex: 'half',
      });
      const response = await worker.fetch(request, env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
      else outgoing.end();
    } catch {
      outgoing.writeHead(500).end('Preview error');
    }
  });
  server.once('close', () => db.close());
  return new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => ready(server));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await startPreview({ port: Number(process.env.STORYBOARD_PORT || 8787) });
  console.log('Storyboard preview at http://127.0.0.1:' + server.address().port);
}
