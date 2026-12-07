import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startLocalServer } from '../scripts/local-server.mjs';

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
  for (const invalid of [{ ...template, name: ' ' }, { ...template, description: ' ' },
    { name: template.name, html: template.html }]) {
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
  assert.equal((await app.send(templatePath, 'PUT', { ...template, description: '', revision })).status, 400);
  await app.restart();
  assert.equal((await (await app.get(outlinePath)).json()).pages[0].title, '背景');
  assert.deepEqual(await (await app.get('/api/templates')).json(), [{ id, name, description }]);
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
  const oldList = await (await app.get('/list')).json();
  assert.equal(oldList[0].n, 2);
  assert.equal(await (await app.get('/ping')).text(), 'storyboard');
  const rel = '検証資料/deck.html';
  const params = '?' + new URLSearchParams({ w: rel });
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
  const legacy = await (await app.get('/deck' + params)).json();
  assert.equal(legacy.mtime, saved.revision);
  const oldMove = await app.send('/deck/op' + params, 'POST', { op: 'move', i: 1, j: 0, n: 2, mtime: legacy.mtime });
  assert.equal(oldMove.status, 200);
  const moved = await oldMove.json();
  assert.match(moved.html, /次のページ[\s\S]*変更済み/);
  const undo = sourceUrl + '/undo';
  const reverted = await (await app.send(undo, 'POST', { revision: moved.mtime })).json();
  assert.match(reverted.html, /変更済み[\s\S]*次のページ/);
  assert.equal((await app.send(undo, 'POST', { revision: reverted.revision })).status, 200);
  assert.equal(await readFile(path, 'utf8'), source);
  await writeFile(path, source.replace('先頭', 'CLIの変更'));
  assert.equal((await app.send(sourceUrl, 'PUT', { html: changed, revision: reverted.revision })).status, 409);
});

test('embedded STORYBOARD JSON stays editable by the old and new interfaces', async t => {
  const app = await harness(t);
  const path = join(app.project, '骨子.html');
  const meta = { id: 'sb123', title: '発表', client: '研究室', date: '2027/01/01', purpose: '目的' };
  const pages = [{ id: 'p000', layout: 'cover' }, { id: 'p001', layout: 'body',
    title: 'はじめに', message: '主張', content: '中身', memo: '手元のメモ' }];
  const head = '<!doctype html><title>骨子</title><script type="application/json" id="sb-data">';
  const tail = '</script><!--既存のファイル構造-->';
  const original = head + JSON.stringify({ meta, pages, rev: 1 }) + tail;
  await writeFile(path, original);
  const loaded = await (await app.get('/api/source-file?f=' + encodeURIComponent(path))).json();
  assert.equal(loaded.count, 2);
  assert.match(loaded.html, /はじめに/);
  const route = '/api/decks/' + loaded.id;
  const update = await app.send(route, 'PUT', { html: loaded.html.replace('はじめに', '検証結果'), revision: loaded.revision });
  assert.equal(update.status, 200);
  const changed = await readFile(path, 'utf8');
  const data = JSON.parse(changed.slice(head.length, -tail.length));
  assert.equal(data.meta.purpose, meta.purpose);
  assert.equal(data.pages[1].title, '検証結果');
  assert.equal(data.pages[1].memo, '手元のメモ');
  assert.ok(changed.startsWith(head) && changed.endsWith(tail));
  const oldSave = await app.send('/save?' + new URLSearchParams({ f: path }), 'POST',
    { base: data.rev, data: { meta, pages } });
  assert.equal(oldSave.status, 200);
  const saved = await (await app.get(route)).json();
  assert.match(saved.html, /はじめに/);
  await app.send(route + '/undo', 'POST', { revision: saved.revision });
  assert.equal(await readFile(path, 'utf8'), changed);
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
  const query = '?w=nested.html';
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
  const legacy = await app.send('/deck/op' + query, 'POST', { op: 'dup', i: 0, n: 2, mtime: revision });
  assert.equal(legacy.status, 200);
  const duplicated = await legacy.json();
  assert.equal(await readFile(path, 'utf8'), html('\n\n\n\n' + c + '\n' + c, a));
  assert.equal((await app.send(api + '/undo', 'POST', { revision: duplicated.mtime })).status, 200);
  assert.equal(await readFile(path, 'utf8'), operations.at(-1)[1]);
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
