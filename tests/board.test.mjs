import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { build } from '../scripts/build-web.mjs';
import { startLocalServer } from '../scripts/local-server.mjs';

test('local board edits, shows, saves, undoes and reopens the same slides', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-browser-'));
  const project = join(directory, 'projects');
  await mkdir(project);
  const server = await startLocalServer({ directory, port: 0, projectRoots: [project] });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({
    executablePath: process.env.STORYBOARD_CHROME,
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.goto(origin);
  await page.getByRole('heading', { name: '資料を選ぶ', exact: true }).waitFor();
  assert.equal(await page.getByText('Googleでログイン').count(), 0);
  const settingsButton = page.getByRole('button', { name: 'テンプレート設定', exact: true });
  await settingsButton.click();
  const settings = page.getByRole('dialog', { name: 'テンプレート設定', exact: true });
  assert.equal(await settings.getByText('マイスキル', { exact: true }).count(), 0);
  assert.equal(await settings.getByLabel('新しい資料のフォント').count(), 0);
  assert.equal(await settings.locator('#html-file').count(), 0);
  await settings.getByText('neoAIテンプレート', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'テンプレートを作成', exact: true }).click();
  assert.match(await settings.getByRole('textbox', { name: 'HTML', exact: true }).inputValue(), /<section class="slide/);
  const templateName = settings.getByRole('textbox', { name: 'テンプレート名' });
  const description = settings.getByRole('textbox', { name: '説明', exact: true });
  const saveTemplate = settings.getByRole('button', { name: 'テンプレートを保存', exact: true });
  assert.ok(await templateName.evaluate(input => input.required && input.validity.valueMissing));
  await templateName.fill('セミナーテンプレート');
  assert.ok(await description.evaluate(input => input.required && input.validity.valueMissing));
  await description.fill('発表用の白紙テンプレート');
  await saveTemplate.click();
  await settings.getByText('セミナーテンプレート', { exact: true }).waitFor();
  await settings.locator('#template-file').setInputFiles({
    name: '研究室テンプレート.html', mimeType: 'text/html',
    buffer: Buffer.from('<style>body{font-family:Georgia,serif}</style><section class="slide"><div class="ttl">研究の背景</div><div class="lead"></div><div class="body"></div></section>'),
  });
  await templateName.waitFor();
  assert.equal(await templateName.inputValue(), '研究室テンプレート');
  assert.ok(await description.evaluate(input => input.validity.valueMissing));
  await description.fill('研究室の進捗共有に使用');
  await saveTemplate.click();
  await settings.getByText('テンプレートを保存しました。', { exact: true }).waitFor();
  await settings.getByText('研究室テンプレート', { exact: true }).waitFor();
  await settings.getByText('セミナーテンプレート', { exact: true }).waitFor();
  await settings.getByRole('button', { name: '閉じる', exact: true }).click();

  const source = await readFile(new URL('../examples/neoai.html', import.meta.url));
  await page.locator('#html-file').setInputFiles({ name: '見本.html', mimeType: 'text/html', buffer: source });
  const title = page.locator('[data-message-for="1"]').getByRole('textbox', { name: 'タイトル', exact: true });
  await title.fill('手動で直したタイトル');
  const slide = page.frameLocator('.slide-card iframe[title="2ページ目のプレビュー"]');
  await slide.getByText('手動で直したタイトル', { exact: true }).waitFor();
  assert.equal(await slide.locator('body').evaluate(async body =>
    (await body.ownerDocument.fonts.load('600 24px "Noto Sans JP"', '研究')).some(face => face.status === 'loaded')), true);
  await slide.locator('.lead').fill('スライドの上で直したメッセージ');
  const count = await page.locator('.slide-card').count();
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 820, height: 750 });
  await page.getByRole('button', { name: '1枚', exact: true }).click();
  assert.equal(await page.locator('.slide-card:visible').count(), 1);
  await page.getByRole('button', { name: '一覧', exact: true }).click();
  assert.equal(await page.locator('#slides').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length), 2);
  await page.setViewportSize(viewport);

  await page.getByRole('button', { name: 'スライド表示', exact: true }).click();
  const viewer = page.frameLocator('#slide-view-frame');
  await viewer.getByText('スライドの上で直したメッセージ', { exact: true }).waitFor();
  assert.equal(await viewer.locator('[data-slide-view-page]').count(), count);
  assert.equal(await viewer.locator('[contenteditable], script').count(), 0);
  await page.getByRole('button', { name: '編集に戻る', exact: true }).click();
  await page.getByRole('button', { name: /^ページを並べ替え/ }).nth(1).press('ArrowUp');
  assert.match(await page.locator('.slide-card').first().locator('.selector').getAttribute('aria-label'), /手動で直したタイトル/);
  await page.locator('.slide-card').first().getByRole('button', { name: 'ページを複製' }).click();
  await page.locator('.slide-card').nth(1).getByRole('button', { name: 'ページを削除' }).click();
  assert.equal(await page.locator('.slide-card').count(), count);
  const undo = page.getByRole('button', { name: '編集を元に戻す', exact: true });
  await undo.click();
  assert.equal(await page.locator('.slide-card').count(), count + 1);
  await undo.click();
  assert.equal(await page.locator('.slide-card').count(), count);
  await page.keyboard.press('Meta+z');
  assert.match(await page.locator('.slide-card').nth(1).locator('.selector').getAttribute('aria-label'), /手動で直したタイトル/);
  assert.equal(await undo.isDisabled(), false);

  await slide.locator('.lead').press('Meta+s');
  await page.getByText('マイ資料に保存しました。', { exact: true }).waitFor();
  const decks = await (await page.request.get(origin + '/api/decks')).json();
  const localPath = decks[0].path;
  const saved = await readFile(localPath, 'utf8');
  assert.match(saved, /http:\/\/127\.0\.0\.1:[0-9]+\/slide-kit\/neoai/);
  await writeFile(localPath, saved.replace('手動で直したタイトル', 'CLIで直したタイトル'));
  await page.getByRole('button', { name: 'HTMLを開き直す', exact: true }).click();
  await slide.getByText('CLIで直したタイトル', { exact: true }).waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '資料を書き出す', exact: true }).click();
  await page.getByRole('button', { name: 'HTML', exact: true }).click();
  assert.match(await readFile(await (await download).path(), 'utf8'), /CLIで直したタイトル/);

  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  await page.getByRole('button', { name: '骨子をつくる', exact: true }).click();
  const outline = page.getByRole('dialog', { name: '骨子をつくる', exact: true });
  await outline.getByRole('textbox', { name: '資料名', exact: true }).fill('実験計画');
  await outline.getByRole('textbox', { name: 'メモ', exact: true }).fill('測定条件を検討');
  const add = outline.getByRole('button', { name: 'ページを追加' });
  await add.click();
  await outline.getByRole('textbox', { name: 'タイトル', exact: true }).fill('実験の目的');
  await outline.getByRole('textbox', { name: 'メッセージ', exact: true }).fill('条件の影響を調べる');
  await add.click();
  await outline.getByRole('textbox', { name: 'タイトル', exact: true }).nth(1).fill('測定条件');
  await outline.getByRole('textbox', { name: 'メッセージ', exact: true }).nth(1).fill('条件を揃えて測る');
  await outline.getByRole('button', { name: '2ページ目を上へ移動' }).click();
  await outline.getByText('保存済み', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '実験計画', exact: true }).click();
  await outline.getByText('保存済み', { exact: true }).waitFor();
  assert.equal(await outline.getByRole('textbox', { name: 'メモ', exact: true }).inputValue(), '測定条件を検討');
  assert.equal(await outline.getByRole('textbox', { name: 'タイトル', exact: true }).first().inputValue(), '測定条件');
  const template = outline.getByRole('combobox', { name: 'テンプレート', exact: true });
  await template.selectOption({ label: '研究室テンプレート' });
  await outline.getByRole('button', { name: '骨子をボードで開く', exact: true }).click();
  await page.getByText('実験計画.html', { exact: true }).waitFor();
  const newSlide = page.frameLocator('iframe[title="1ページ目のプレビュー"]');
  await newSlide.getByText('測定条件', { exact: true }).waitFor();
  assert.match(await newSlide.locator('body').evaluate(body => getComputedStyle(body).fontFamily), /Georgia/);
});


test('browser opens and edits original files, including text undo after reloading', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-source-'));
  const project = join(directory, '資料');
  const folder = join(project, '報告');
  await mkdir(folder, { recursive: true });
  await writeFile(join(project, 'report.css'), '.title-mark{color:rgb(73, 48, 188)}');
  const path = join(folder, 'ストーリー.html');
  const head = "<!doctype html><html><head><link rel='stylesheet' href='../report.css'></head><body><main class=deck>";
  const slide = "<section class='slide'><div class='ttl title-mark'>元のタイトル</div><div class='lead'>元のメッセージ</div>" +
    "<div class='body'><svg viewBox='0 0 300 70' width='300' height='70'><text x='30' y='42'>元の図中ラベル</text></svg></div></section>";
  const tail = '</main><!--元のHTML--></body></html>';
  await writeFile(path, head + slide + tail);
  const server = await startLocalServer({ directory: join(directory, 'workspace'), port: 0, projectRoots: [project] });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.goto(origin);
  const search = page.locator('#draft-search');
  await search.fill('報告');
  await search.press('Enter');
  const title = page.locator('#messages').getByRole('textbox', { name: 'タイトル' });
  const preview = page.frameLocator('iframe[title="1ページ目のプレビュー"]');
  await preview.getByText('元のタイトル', { exact: true }).waitFor();
  assert.equal(await preview.locator('.ttl').evaluate(node => getComputedStyle(node).color), 'rgb(73, 48, 188)');
  await title.fill('ブラウザから修正');
  await preview.getByText('ブラウザから修正', { exact: true }).waitFor();
  await preview.getByText('元の図中ラベル', { exact: true }).click();
  const input = preview.locator('.sb-svg-input');
  await input.fill('図中ラベルを修正');
  await input.press('Enter');
  await page.locator('#save').click();
  await page.locator('#deck-state').getByText('元のHTMLに保存済み').waitFor();
  const raw = await readFile(path, 'utf8');
  assert.ok(raw.startsWith(head) && raw.endsWith(tail));
  assert.match(raw, /ブラウザから修正[\s\S]*図中ラベルを修正/);

  await page.locator('.slide-card').getByRole('button', { name: 'ページを複製' }).click();
  await page.locator('.slide-card').nth(1).getByRole('button', { name: 'ページを削除' }).click();
  await page.locator('#deck-state').getByText('元のHTMLに保存済み').waitFor();
  await page.reload();
  await preview.getByText('ブラウザから修正', { exact: true }).waitFor();
  const undo = page.locator('#undo-page-action');
  await undo.click();
  await page.locator('.slide-card').nth(1).waitFor();
  await undo.click();
  await page.locator('.slide-card').nth(1).waitFor({ state: 'detached' });
  await undo.click();
  await preview.getByText('元のタイトル', { exact: true }).waitFor();
  assert.equal(await readFile(path, 'utf8'), head + slide + tail);
  await page.locator('.slide-card').getByRole('button', { name: 'ページを削除' }).click();
  await page.locator('#add-first-page').waitFor();
  await page.reload();
  await page.locator('#add-first-page').waitFor();
  await page.locator('#add-first-page').click();
  await preview.getByText('新しいスライド', { exact: true }).waitFor();
  await page.locator('#deck-state').getByText('元のHTMLに保存済み').waitFor();
  assert.match(await readFile(path, 'utf8'), /新しいスライド/);
});
