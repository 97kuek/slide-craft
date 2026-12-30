import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startLocalServer } from '../app/server/local-server.mjs';

async function harness(t) {
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-'));
  const assets = join(directory, 'assets');
  await mkdir(assets);
  await writeFile(join(assets, 'index.html'), '<title>Slide Craft</title>');
  const project = join(directory, '資料');
  await mkdir(project);
  const options = { directory: join(directory, 'workspace'), assets, port: 0, projectRoots: [project] };
  let server = await startLocalServer(options);
  const origin = () => 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  return {
    directory, project,
    async restart() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      server = await startLocalServer(options);
    },
    get(path, headers) { return fetch(origin() + path, { headers }); },
    send(path, method, body, from = origin()) {
      return fetch(origin() + path, { method, headers: { origin: from, 'content-type': 'application/json' },
        body: typeof body === 'undefined' ? undefined : JSON.stringify(body) });
    },
  };
}

test('local decks are regular HTML files and detect edits outside the browser', async t => {
  const app = await harness(t);
  assert.equal((await app.get('/')).status, 200);
  const original = { name: '研究報告.html', html: '<section class="slide">旧版</section>' };
  const create = await app.send('/api/decks', 'POST', original);
  assert.equal(create.status, 201);
  const saved = await create.json();
  assert.equal(await readFile(saved.path, 'utf8'), original.html);
  const path = '/api/decks/' + saved.id;
  const revised = original.html.replace('旧版', '外部更新');
  await writeFile(saved.path, revised);
  assert.equal((await app.send(path, 'PUT', { ...original, revision: saved.revision })).status, 409);
  const loaded = await (await app.get(path)).json();
  assert.equal(loaded.html, revised);
  assert.notEqual(loaded.revision, saved.revision);
  assert.equal((await app.send(path, 'PUT', { ...original, revision: loaded.revision })).status, 200);
  await app.restart();
  assert.equal((await (await app.get(path)).json()).html, original.html);
  assert.equal((await app.send(path, 'DELETE')).status, 200);
  assert.equal((await app.get(path)).status, 404);
  await assert.rejects(readFile(saved.path), { code: 'ENOENT' });
});

test('outlines and named templates survive restarting the local server', async t => {
  const app = await harness(t);
  const outlinePath = '/api/outline-drafts/' + randomUUID();
  const outline = { title: '研究報告', input: '検証条件を共有する', template: 'neoai',
    pages: [{ title: '背景', message: '条件を揃える', evidence: '' }], revision: 0 };
  const save = await app.send(outlinePath, 'PUT', outline);
  assert.equal(save.status, 200);
  const saved = await save.json();
  assert.equal(JSON.parse(await readFile(saved.path)).title, outline.title);
  assert.equal((await app.send(outlinePath, 'PUT', outline)).status, 409);
  const template = { name: ' 研究室 ', description: ' 進捗共有 ', html: '<section class="slide">研究</section>' };
  for (const invalid of [{ ...template, name: ' ' }, { ...template, description: 'x'.repeat(181) },
    { description: template.description, html: template.html }]) {
    assert.equal((await app.send('/api/templates', 'POST', invalid)).status, 400);
  }
  const created = await app.send('/api/templates', 'POST', template);
  assert.equal(created.status, 201);
  const { id, name, description, revision, path: templateFile } = await created.json();
  assert.match(templateFile, /\.html$/);
  assert.equal(await readFile(templateFile, 'utf8'), template.html);
  assert.equal(name, '研究室');
  assert.equal(description, '進捗共有');
  const templatePath = '/api/templates/' + id;
  assert.equal((await app.send(templatePath, 'PUT', { ...template, name: '', revision })).status, 400);
  // Name and description change on their own; built-in templates keep theirs as an override.
  assert.equal((await app.send('/api/template-labels/' + id, 'PUT', { name: '研究室', description: '進捗共有' })).status, 200);
  assert.equal((await app.send('/api/template-labels/neoai', 'PUT', { name: '社内', description: '' })).status, 200);
  assert.equal((await app.send('/api/template-labels/neoai', 'PUT', { name: ' ', description: '' })).status, 400);
  await app.restart();
  assert.equal((await (await app.get(outlinePath)).json()).pages[0].title, '背景');
  assert.deepEqual(await (await app.get('/api/templates')).json(), [{ id, name, description }]);
  assert.deepEqual(await (await app.get('/api/template-labels')).json(), { neoai: { name: '社内', description: '' } });
  const source = await app.get(templatePath + '/html');
  assert.equal(source.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await source.text(), template.html);
  const external = template.html.replace('研究', 'CLIで変更');
  await writeFile(templateFile, external);
  assert.equal((await app.send(templatePath, 'PUT', { ...template, revision })).status, 409);
  assert.equal(await (await app.get(templatePath + '/html')).text(), external);
  assert.equal((await app.send(outlinePath, 'DELETE')).status, 200);
  assert.equal((await app.send(templatePath, 'DELETE')).status, 200);

});

test('server rejects non-local origins and no longer exposes cloud routes', async t => {
  const app = await harness(t);
  assert.equal((await app.get('/api/decks', { origin: 'https://other.example' })).status, 403);
  assert.equal((await app.get('/api/decks', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await app.send('/api/templates', 'POST', {}, 'https://other.example')).status, 403);
  assert.equal((await app.get('/api/skills')).status, 404);
  assert.equal((await app.get('/api/slide-defaults')).status, 404);
  assert.equal((await app.get('/api/session')).status, 404);
  assert.equal((await app.get('/api/mcp-tokens')).status, 404);
  assert.equal((await app.get('/mcp')).status, 404);
});

test('original links, project assets, scoped writes and undo work on the source file', async t => {
  const app = await harness(t);
  const sourceDir = join(app.project, '検証資料');
  await mkdir(sourceDir);
  const outside = join(app.directory, 'outside.css');
  await writeFile(outside, 'html{color:red}');
  await symlink(outside, join(sourceDir, 'outside.css'));
  await writeFile(join(sourceDir, 'theme.css'), 'html{color:purple}');
  const path = join(sourceDir, 'deck.html');
  const head = "<!doctype html>\n<HTML lang='ja'><head><link href='theme.css' rel='stylesheet'></head><body><main class=deck>";
  const first = "<section class='slide'><div class=ttl>先頭</div><section><div>入れ子</div></section></section>";
  const second = "<section class='slide'><div class=ttl>次のページ</div></section>";
  const tail = '<!--末尾--></main></body></HTML>';
  const source = head + first + '\n<!--境界-->\n' + second + tail;
  await writeFile(path, source);
  const list = await (await app.get('/api/source-files')).json();
  assert.equal(list.decks.length, 1);
  assert.equal(list.decks[0].count, 2);
  assert.equal(await (await app.get('/ping')).text(), 'storyboard');
  const params = '?' + new URLSearchParams({ f: path });
  const original = await (await app.get('/api/source-file' + params)).json();
  assert.equal(original.path, path);
  const sourceUrl = '/api/decks/' + original.id;
  const asset = new URL('theme.css', 'http://localhost' + original.source).pathname;
  assert.equal(await (await app.get(asset)).text(), 'html{color:purple}');
  assert.equal((await app.get(asset.replace('theme.css', 'outside.css'))).status, 404);
  assert.equal((await app.get('/api/source-file?f=' + encodeURIComponent(outside))).status, 404);
  assert.equal((await app.send(sourceUrl, 'DELETE')).status, 404);
  const changed = first.replace('先頭', '変更済み') + second;
  const saved = await (await app.send(sourceUrl, 'PUT', { html: changed, revision: original.revision })).json();
  assert.equal(saved.canUndo, true);
  assert.equal(await readFile(path, 'utf8'), source.replace('先頭', '変更済み'));
  const movedResponse = await app.send(sourceUrl, 'PUT', { html: second + first.replace('先頭', '変更済み'), revision: saved.revision });
  assert.equal(movedResponse.status, 200);
  const moved = await movedResponse.json();
  assert.match(await readFile(path, 'utf8'), /次のページ[\s\S]*変更済み/);
  const undo = sourceUrl + '/undo';
  const reverted = await (await app.send(undo, 'POST', { revision: moved.revision })).json();
  assert.match(reverted.html, /変更済み[\s\S]*次のページ/);
  assert.equal((await app.send(undo, 'POST', { revision: reverted.revision })).status, 200);
  assert.equal(await readFile(path, 'utf8'), source);
  await writeFile(path, source.replace('先頭', 'CLIの変更'));
  assert.equal((await app.send(sourceUrl, 'PUT', { html: changed, revision: reverted.revision })).status, 409);
});

test('old storyboard formats and URLs are no longer served', async t => {
  const app = await harness(t);
  const path = join(app.project, '骨子.html');
  await writeFile(path, '<!doctype html><title>骨子</title><script type="application/json" id="sb-data">{"meta":{},"pages":[]}</script>');
  // A storyboard kept only as embedded JSON has no slides to edit.
  assert.equal((await app.get('/api/source-file?f=' + encodeURIComponent(path))).status, 400);
  const deck = join(app.project, 'deck.html');
  await writeFile(deck, '<section class="slide">本文</section>');
  for (const route of ['/list', '/deck?' + new URLSearchParams({ f: deck }), '/w/deck.html']) {
    assert.equal((await app.get(route)).status, 404, route);
  }
  for (const route of ['/save', '/deck/save', '/deck/op']) {
    assert.equal((await app.send(route + '?' + new URLSearchParams({ f: deck }), 'POST', {})).status, 404, route);
  }
});

test('structural edits save slides inside their actual source wrappers', async t => {
  const app = await harness(t);
  const path = join(app.project, 'nested.html');
  const a = "<section class='slide'>A</section>";
  const b = "<section class='slide'>B</section>";
  const c = "<section class='slide'>C</section>";
  const html = (left, right) => "<!doctype html><body><main id='left'>" + left +
    "<aside data-note='保つ'>区切り</aside></main><!-- keep -->" + "<main id='right'>" + right + "</main></body>";
  const original = html(a, b);
  await writeFile(path, original);
  const query = '?' + new URLSearchParams({ f: path });
  const opened = await (await app.get('/api/source-file' + query)).json();
  const api = '/api/decks/' + opened.id;
  const operations = [
    [html(a + a, b), html(a + '\n\n' + a, b)],
    [html(a + c + a, b), html(a + '\n\n' + c + '\n\n' + a, b)],
    [html(b + c + a, a), html(b + '\n\n' + c + '\n\n' + a, a)],
    [html('', a), html('\n\n\n\n', a)],
    [html(c, a), html('\n\n\n\n' + c, a)],
  ];
  let { revision } = opened;
  for (const [edited, expected] of operations) {
    const response = await app.send(api, 'PUT', { html: edited, revision });
    const saved = await response.json();
    assert.equal(response.status, 200, saved.error);
    assert.equal(await readFile(path, 'utf8'), expected);
    revision = saved.revision;
  }
  assert.equal((await app.send(api + '/undo', 'POST', { revision })).status, 200);
  assert.equal(await readFile(path, 'utf8'), operations.at(-2)[1]);
});

test('an invalid outline does not hide other drafts or overwrite unrecoverable data', async t => {
  const app = await harness(t);
  const route = '/api/outline-drafts';
  const outline = { title: '読める骨子', input: '', template: 'neoai', pages: [], revision: 0 };
  assert.equal((await app.send(route + '/' + randomUUID(), 'PUT', outline)).status, 200);
  for (const damaged of ['{ "broken"', '{ "pages": null }']) {
    const id = randomUUID();
    const file = join(app.directory, 'workspace', 'outlines', id + '.json');
    await writeFile(file, damaged);
    const list = await app.get(route);
    assert.equal(list.status, 200);
    const entries = await list.json();
    assert.ok(entries.some(entry => entry.name === '読める骨子'));
    assert.ok(entries.some(entry => entry.id === id && entry.name === '読み込めない骨子'));
    const result = await app.get(route + '/' + id);
    assert.equal(result.status, 422);
    assert.ok((await result.json()).error.includes(file));
    assert.equal((await app.send(route + '/' + id, 'PUT', outline)).status, 422);
    assert.equal(await readFile(file, 'utf8'), damaged);
    await writeFile(file, JSON.stringify(outline));
    assert.equal((await app.get(route + '/' + id)).status, 200);
  }
});


test('previously registered templates can still be opened and edited', async t => {
  const app = await harness(t);
  const id = randomUUID();
  const route = '/api/templates/' + id;
  const html = '<section class="slide">以前のテンプレート</section>';
  const record = { name: '以前の設定', description: '以前の説明', html };
  await writeFile(join(app.directory, 'workspace', 'templates', id + '.json'), JSON.stringify(record));
  const previous = await (await app.get(route)).json();
  assert.equal(previous.html, html);
  const updated = await app.send(route, 'PUT', { ...record, description: '今の説明', revision: previous.revision });
  assert.equal(updated.status, 200);
  const saved = await updated.json();
  assert.equal(saved.description, '今の説明');
  assert.equal(await readFile(saved.path, 'utf8'), html);
});

test('a folder picked in Finder is registered and gets new decks; other places stay closed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-folder-'));
  const home = join(directory, 'home');
  const desktop = join(home, 'Desktop');
  await mkdir(desktop, { recursive: true });
  const assets = join(directory, 'assets');
  await mkdir(assets);
  await writeFile(join(assets, 'index.html'), '<title>Slide Craft</title>');
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  let choice = desktop;
  const options = { directory: join(directory, 'workspace'), assets, port: 0, projectRoots: [], pickFolder: async () => choice };
  let server = await startLocalServer(options);
  async function stop() {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => {
    process.env.HOME = previousHome;
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  const origin = () => 'http://127.0.0.1:' + server.address().port;
  const send = (path, body) => fetch(origin() + path, { method: 'POST', headers: { origin: origin(), 'content-type': 'application/json' },
    body: JSON.stringify(body) });
  const folders = async () => (await (await fetch(origin() + '/api/folders')).json()).folders;

  assert.deepEqual(await folders(), []);
  const picked = await (await send('/api/folders/pick', {})).json();
  assert.equal(picked.folders.length, 1);
  assert.equal(picked.folders[0].label, '~/Desktop');
  const html = '<!doctype html><main><section class="slide"><div class="ttl">表紙</div></section></main>';
  const first = await send('/api/source-files', { folder: picked.key, name: '定例資料', html });
  assert.equal(first.status, 201);
  const created = await first.json();
  assert.equal(created.direct, true);
  assert.match(created.path, /Desktop\/定例資料\.html$/);
  assert.equal(await readFile(created.path, 'utf8'), html);
  const second = await (await send('/api/source-files', { folder: picked.key, name: '定例資料.html', html })).json();
  assert.match(second.path, /Desktop\/定例資料 2\.html$/);
  assert.equal(await readFile(created.path, 'utf8'), html);
  const opened = await (await fetch(origin() + '/api/source-file?' + new URLSearchParams({ f: created.path }))).json();
  assert.equal(opened.id, created.id);

  await stop();
  server = await startLocalServer(options);
  assert.equal((await folders())[0].key, picked.key);

  assert.equal((await send('/api/source-files', { folder: 'unknown', name: '別の資料', html })).status, 404);
  choice = home;
  assert.equal((await send('/api/folders/pick', {})).status, 400);
  choice = directory;
  assert.equal((await send('/api/folders/pick', {})).status, 400);
  choice = null;
  assert.equal((await (await send('/api/folders/pick', {})).json()).canceled, true);
  assert.equal((await folders()).length, 1);
});

test('decks can be renamed in place without replacing another file', async t => {
  const app = await harness(t);
  const html = '<!doctype html><main><section class="slide"><div class="ttl">表紙</div></section></main>';
  const saved = await (await app.send('/api/decks', 'POST', { name: '旧名.html', html })).json();
  const renamed = await app.send('/api/decks/' + saved.id + '/rename', 'POST', { name: '新しい名前' });
  assert.equal(renamed.status, 200);
  const deck = await renamed.json();
  assert.equal(deck.id, saved.id);
  assert.equal(deck.name, '新しい名前.html');
  assert.equal(await readFile(deck.path, 'utf8'), html);
  await assert.rejects(readFile(saved.path), { code: 'ENOENT' });

  const original = join(app.project, '定例.html');
  const other = join(app.project, '別の資料.html');
  await writeFile(original, html);
  await writeFile(other, html.replace('表紙', '別'));
  const opened = await (await app.get('/api/source-file?' + new URLSearchParams({ f: original }))).json();
  assert.equal((await app.send('/api/decks/' + opened.id + '/rename', 'POST', { name: '別の資料' })).status, 409);
  assert.match(await readFile(other, 'utf8'), /別/);
  const moved = await (await app.send('/api/decks/' + opened.id + '/rename', 'POST', { name: '第17回定例' })).json();
  assert.notEqual(moved.id, opened.id);
  assert.match(moved.path, /第17回定例\.html$/);
  assert.equal(await readFile(moved.path, 'utf8'), html);
  await assert.rejects(readFile(original), { code: 'ENOENT' });
  const changed = await app.send('/api/decks/' + moved.id, 'PUT', { html: html.replace('表紙', '改訂'), revision: moved.revision });
  assert.equal(changed.status, 200);
  assert.match(await readFile(moved.path, 'utf8'), /改訂/);
});

test('the old version routes are gone', async t => {
  const app = await harness(t);
  const saved = await (await app.send('/api/decks', 'POST', { name: '資料.html', html: '<section class="slide">本文</section>' })).json();
  assert.equal((await app.get('/api/decks/' + saved.id + '/checkpoints')).status, 404);
  assert.equal((await app.send('/api/decks/' + saved.id + '/checkpoints', 'POST', {})).status, 404);
  assert.equal((await app.send('/api/decks/' + saved.id + '/restore', 'POST', { revision: saved.revision, key: 'x' })).status, 404);
});

test('comments sent from the board reach the session waiting on the same file, or wait for the next one', async () => {
  const { createNoteInbox } = await import('../app/server/note-inbox.mjs');
  const inbox = createNoteInbox();
  const file = join(tmpdir(), 'inbox-deck.html');
  const never = () => {};
  assert.deepEqual(inbox.send(file, '先に送ったコメント'), { delivered: false, agents: [] });
  assert.deepEqual(await inbox.wait(file, 'Codex', 1000, never), { prompt: '先に送ったコメント' });
  const waiting = inbox.wait(file, 'Claude Code', 5000, never);
  assert.ok(inbox.listeners(file).includes('Claude Code'));
  assert.deepEqual(inbox.send(file, 'あとのコメント'), { delivered: true, agent: 'Claude Code' });
  assert.deepEqual(await waiting, { prompt: 'あとのコメント' });
  assert.deepEqual(await inbox.wait(file, 'Claude Code', 1000, never), { prompt: null });
  let cancel;
  const dropped = inbox.wait(file, 'Claude Code', 5000, stop => { cancel = stop; });
  cancel();
  assert.equal(await dropped, null);
  assert.equal(inbox.send(join(tmpdir(), 'other.html'), 'x').delivered, false);
  assert.throws(() => inbox.send(file, '  '), /送るコメントがありません/);
});
