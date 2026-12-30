import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright';
import { build } from '../app/build/build-web.mjs';
import { startLocalServer } from '../app/server/local-server.mjs';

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
  const settings = page.locator('#template-settings');
  assert.equal(await settings.evaluate(screen => screen.tagName), 'SECTION');
  assert.equal(await page.locator('#workspace').isVisible(), false);
  assert.equal(await settings.getByText('マイスキル', { exact: true }).count(), 0);
  assert.equal(await settings.getByLabel('新しい資料のフォント').count(), 0);
  assert.equal(await settings.locator('#html-file').count(), 0);
  await settings.getByText('neoAIテンプレート', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'テンプレートを作成', exact: true }).click();
  await settings.locator('#templates').getByRole('textbox', { name: 'テンプレート名' }).fill('セミナーテンプレート');
  await settings.locator('#templates').getByRole('textbox', { name: '説明', exact: true }).fill('発表用のテンプレート');
  await settings.locator('#templates').getByRole('textbox', { name: '説明', exact: true }).press('Enter');
  const author = page.locator('#editor');
  await author.waitFor();
  assert.equal(await settings.isVisible(), false);
  const templateCode = author.getByRole('textbox', { name: 'HTML', exact: true });
  assert.equal(await templateCode.count(), 0);
  assert.equal(await page.locator('#template-details').isVisible(), false);
  const templateName = page.locator('#template-name');
  const description = page.locator('#template-description');

  const sampleCards = author.locator('#slides .slide-card');
  assert.deepEqual((await sampleCards.locator('.selector-title').allTextContents()).map(text => text.trim()),
    ['表紙', '数値比較', '割合', '比較表', '前後比較', '手順']);
  assert.match(await sampleCards.nth(0).locator('.selector').getAttribute('aria-label'), /定型質問への回答を自動化し/);
  const report = [
    '問い合わせは1年で1.5倍、担当者は3名のまま',
    '担当者の時間の6割が、定型質問への回答に使われている',
    '定型質問はAIが答え、個別の判断は担当者が担う',
    '1か月後に再測定し、定型回答の時間が減ったか確かめる',
    '1か月試し、結果を見て継続するか決める',
  ];
  const preview = pageNumber => author.frameLocator('iframe[title="' + pageNumber + 'ページ目のプレビュー"]');
  for (const [number, component] of [[1, '.cover'], [2, '.st'], [3, '.mock-time-bar'], [4, 'table'], [5, 'meter'], [6, '.mock-steps']]) {
    await sampleCards.nth(number - 1).locator('.selector').click();
    await preview(number).locator(component).first().waitFor();
    assert.ok(await preview(number).locator('section.slide').evaluate(slide => slide.scrollHeight <= slide.clientHeight + 1));
    if (number > 1) await preview(number).getByText(report[number - 2], { exact: true }).waitFor();
  }
  for (const [number, selector, minFontSize] of [
    [1, '.big', 64], [2, '.mock-fact-number', 58], [3, '.mock-time-legend strong', 60],
    [4, '.mock-table td', 24], [5, '.mock-bars .sc-bar-row', 23], [6, '.mock-steps strong', 26],
  ]) {
    assert.ok(await preview(number).locator(selector).first().evaluate((node, size) =>
      parseFloat(getComputedStyle(node).fontSize) >= size, minFontSize));
  }
  for (const [number, selector, minWidth, minHeight] of [
    [3, '.mock-time-bar', 1120, 130], [4, '.mock-table', 1120, 240], [5, 'figure', 790, 215],
  ]) {
    const size = await preview(number).locator(selector).first().evaluate(node => {
      const { width, height } = node.getBoundingClientRect();
      return { width, height };
    });
    assert.ok(size.width >= minWidth && size.height >= minHeight, JSON.stringify({ number, ...size }));
  }
  assert.equal(await preview(5).locator('meter').count(), 2);
  assert.equal(await preview(5).locator('meter').first().getAttribute('value'), '60');
  await preview(5).locator('[data-sc-missing] .sc-pending').waitFor();
  await author.getByRole('button', { name: '1枚', exact: true }).click();
  assert.equal(await author.locator('.slide-card:visible').count(), 1);
  await author.getByRole('button', { name: '前のページ', exact: true }).click();
  assert.equal(await author.locator('#page-number').textContent(), '5 / 6');
  const fontSize = author.getByRole('slider', { name: '文字サイズ', exact: true });
  const padding = author.getByRole('slider', { name: '余白', exact: true });
  await fontSize.fill('130');
  await padding.fill('96');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await author.locator('#template-layout-warning button').count(), 0);
  await fontSize.fill('100');
  await padding.fill('64');
  const accentField = author.getByLabel('アクセント', { exact: true });
  await accentField.fill('#eeeeee');
  const warning = author.locator('#template-layout-warning button').filter({ hasText: '3枚目' });
  await warning.click();
  assert.equal(await author.locator('#page-number').textContent(), '3 / 6');
  await accentField.fill('#5636ad');
  await warning.waitFor({ state: 'detached' });
  await author.getByRole('button', { name: '次のページ', exact: true }).click();
  await author.getByRole('button', { name: '次のページ', exact: true }).click();
  const originalViewport = page.viewportSize();
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 600, height: 790 }]) {
    await page.setViewportSize(viewport);
    const fit = await author.evaluate(board => {
      const stage = board.querySelector('#stage').getBoundingClientRect();
      const frame = board.querySelector('.slide-card.cur .fr').getBoundingClientRect();
      const nav = board.querySelector('#page-navigation').getBoundingClientRect();
      return {
        width: frame.width,
        ratio: frame.width / frame.height,
        fits: frame.top >= stage.top && frame.bottom <= nav.top && stage.bottom - nav.bottom < 20,
      };
    });
    assert.ok(fit.fits);
    assert.ok(Math.abs(fit.ratio - 16 / 9) < 0.02);
    if (viewport.width > 1000) assert.ok(fit.width > 1100);
  }
  await page.setViewportSize(originalViewport);
  await author.getByRole('button', { name: '一覧', exact: true }).click();
  assert.equal(await author.locator('.slide-card:visible').count(), 6);
  await sampleCards.nth(3).getByRole('button', { name: /^ページを並べ替え/ }).press('ArrowUp');
  assert.match(await sampleCards.nth(2).locator('.selector-title').textContent(), /比較表/);
  await author.getByRole('button', { name: '編集を元に戻す', exact: true }).click();
  assert.match(await sampleCards.nth(2).locator('.selector-title').textContent(), /割合/);

  const authorLayout = await author.evaluate(screen => {
    const bounds = selector => screen.querySelector(selector).getBoundingClientRect();
    const left = bounds('#stage');
    const right = bounds('#message-panel');
    return {
      fullPage: screen.getBoundingClientRect().height === window.innerHeight,
      columns: left.right <= right.left && left.top === right.top,
    };
  });
  assert.ok(authorLayout.fullPage && authorLayout.columns);
  await preview(3).locator('.ttl').fill('ボードで更新');

  const authorViewport = page.viewportSize();
  await page.setViewportSize({ width: 590, height: 740 });
  assert.equal(await author.locator('#message-panel').evaluate(panel => getComputedStyle(panel).position), 'absolute');
  await author.getByRole('button', { name: 'テンプレート設定を閉じる' }).click();
  await author.locator('#message-panel').waitFor({ state: 'hidden' });
  await author.getByRole('button', { name: 'テンプレート設定を開く' }).click();
  await page.setViewportSize(authorViewport);

  await sampleCards.nth(2).locator('.selector').click();
  const part = author.getByRole('combobox', { name: '追加する部品' });
  const insert = author.getByRole('button', { name: '部品を追加' });
  await part.selectOption('chart');
  await insert.click();
  await preview(3).locator('meter').first().waitFor();
  await sampleCards.nth(2).getByRole('button', { name: 'この後ろにページを追加' }).click();
  await author.getByRole('group', { name: '追加するスライドの型' }).getByRole('button', { name: '表紙', exact: true }).click();
  await preview(4).locator('.cover').getByText('定型質問への回答を自動化し、1か月試す').waitFor();
  await sampleCards.nth(2).locator('.selector').click();
  assert.ok(await author.locator('.template-font-options label').evaluateAll(labels => labels.every(label => {
    const { left, right } = label.getBoundingClientRect();
    const text = label.querySelector('span').getBoundingClientRect();
    return text.left >= left && text.right <= right;
  })));
  await author.getByRole('radio', { name: 'Noto Sans JP' }).check();
  await page.waitForFunction(() => {
    const slide = document.querySelector('#slides iframe[title="3ページ目のプレビュー"]')
      ?.contentDocument?.querySelector('section.slide');
    return slide && getComputedStyle(slide).fontFamily.includes('Noto Sans JP');
  });
  const previewDocument = await preview(3).locator('html').elementHandle();
  await author.getByLabel('背景', { exact: true }).fill('#f4f1ff');
  await author.getByRole('slider', { name: '文字サイズ', exact: true }).fill('117');
  await author.getByRole('slider', { name: '余白', exact: true }).fill('83');
  await author.getByRole('slider', { name: '部品の角', exact: true }).fill('13');
  assert.equal(await author.getByRole('slider', { name: '余白' }).getAttribute('aria-valuetext'), '83 px');
  const styles = await previewDocument.evaluate(html => {
    const slide = html.querySelector('section.slide');
    const style = getComputedStyle(slide);
    return [style.backgroundColor, style.paddingTop, style.fontSize, style.getPropertyValue('--sc-radius')];
  });
  assert.deepEqual(styles, ['rgb(244, 241, 255)', '83px', '23px', '13px']);
  await part.selectOption('image-file');
  await author.locator('#template-image').setInputFiles({ name: '配置図.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="32"><rect width="100" height="32"/></svg>') });
  await preview(3).getByRole('img', { name: '配置図' }).evaluate(async img => { await img.decode(); });
  const unload = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const confirmation = await unload;
  assert.equal(confirmation.type(), 'beforeunload');
  await confirmation.dismiss();
  assert.equal(await templateName.inputValue(), 'セミナーテンプレート');
  assert.equal(await description.inputValue(), '発表用のテンプレート');
  await author.getByRole('button', { name: 'CLIで編集' }).click();
  const templateGuide = page.getByRole('dialog', { name: 'CLIで編集', exact: true });
  const templatePathCopy = templateGuide.getByRole('button', { name: 'ファイルのパスをコピー', exact: true });
  await templatePathCopy.click();
  await templateGuide.getByRole('button', { name: 'ファイルのパスをコピー済み', exact: true }).waitFor();
  const templatePath = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(templatePath.endsWith('.html'));
  const savedTemplateHtml = await readFile(templatePath, 'utf8');
  assert.match(savedTemplateHtml, /data-text-size="117"/);
  assert.match(savedTemplateHtml, /data-padding="83"/);
  assert.match(savedTemplateHtml, /data-radius="13"/);
  const cliHtml = savedTemplateHtml.replace('ボードで更新', 'CLIで変更');
  await writeFile(templatePath, cliHtml);
  await templateGuide.getByRole('button', { name: '閉じる' }).click();
  await author.getByRole('button', { name: 'CLIの変更を読み込む' }).click();
  await preview(3).getByText('CLIで変更').waitFor();
  // A layout problem from a CLI edit shows as a warning that jumps to the page.
  await writeFile(templatePath, cliHtml.replace('</head>', '<style>.mock-steps{width:1900px}</style></head>'));
  await author.getByRole('button', { name: 'CLIの変更を読み込む' }).click();
  // The page added above (an image) moved the steps sample to the 7th page.
  const overflowWarning = author.locator('#template-layout-warning button').filter({ hasText: /7枚目.*はみ出し/ });
  await overflowWarning.click();
  assert.equal(await author.locator('.slide-card.cur').getAttribute('data-index'), '6');
  await writeFile(templatePath, cliHtml);
  await author.getByRole('button', { name: 'CLIの変更を読み込む' }).click();
  await overflowWarning.waitFor({ state: 'detached' });
  assert.equal(await author.getByRole('slider', { name: '余白' }).inputValue(), '83');
  await author.getByRole('button', { name: 'テンプレートを保存', exact: true }).click();
  await settings.getByText('セミナーテンプレート', { exact: true }).waitFor();
  // Names and descriptions change from the list, for built-in and saved templates alike.
  await settings.getByRole('button', { name: 'neoAIテンプレートの名前と説明を変更' }).click();
  const labelName = settings.locator('#templates').getByRole('textbox', { name: 'テンプレート名' });
  await labelName.fill('社内テンプレート');
  await settings.locator('#templates').getByRole('textbox', { name: '説明', exact: true }).fill('社内向けの資料');
  await labelName.press('Enter');
  await settings.getByText('社内テンプレート', { exact: true }).waitFor();
  await settings.getByText('社内向けの資料', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'セミナーテンプレートの名前と説明を変更' }).click();
  await labelName.fill('セミナー用');
  await labelName.press('Enter');
  await settings.getByText('セミナー用', { exact: true }).waitFor();
  await settings.getByText('発表用のテンプレート', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'セミナー用の名前と説明を変更' }).click();
  await labelName.fill('セミナーテンプレート');
  await labelName.press('Enter');
  await settings.getByText('セミナーテンプレート', { exact: true }).waitFor();
  const saveTemplate = settings.getByRole('button', { name: 'テンプレートを保存', exact: true });
  const kit = join(directory, 'template-assets');
  await mkdir(join(kit, 'slides', 'styles'), { recursive: true });
  await mkdir(join(kit, 'slides', 'figures'));
  const registered = join(kit, 'slides', '研究室テンプレート.html');
  await writeFile(registered, `<!doctype html><link rel="stylesheet" href="styles/theme.css">
    <main>
      <section class="slide cover"><div class="big">表紙</div></section>
      <section class="slide lab-page" data-storyboard-repeat>
        <div class="ttl">研究の背景</div><div class="lead"></div>
        <div class="body"><img alt="研究室のロゴ" srcset="figures/lab.svg 1x"><div class="sb-ph"></div></div>
      </section>
      <section class="slide section"><div class="st">固定ページ</div></section>
    </main>`);
  await writeFile(join(kit, 'slides', 'styles', 'theme.css'), '@import "text.css"; .lab-page { background-image:url("../figures/lab.svg"); }');
  await writeFile(join(kit, 'slides', 'styles', 'text.css'), 'body{font-family:Georgia,serif}');
  await writeFile(join(kit, 'slides', 'figures', 'lab.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="32"><rect width="100" height="32"/></svg>');
  await settings.locator('#template-file').setInputFiles(registered);
  await templateName.waitFor();
  assert.equal(await templateName.inputValue(), '研究室テンプレート');
  assert.equal(await description.inputValue(), '');
  await description.fill('研究室の進捗共有に使用');
  await saveTemplate.click();
  await settings.getByText(/素材を読み込めません.*theme.css/).waitFor();
  await settings.locator('#template-assets').setInputFiles(kit);
  await saveTemplate.click();
  await settings.getByText('テンプレートを保存しました。', { exact: true }).waitFor();
  await settings.getByText('研究室テンプレート', { exact: true }).waitFor();
  await settings.getByText('セミナーテンプレート', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'セミナーテンプレートで新規作成', exact: true }).click();
  await page.locator('#outline-name').fill('セミナー報告');
  await page.getByRole('button', { name: '作る', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#deck-name').value === 'セミナー報告');
  assert.equal(await page.locator('.slide-card').count(), 3);
  const coverFromTemplate = page.frameLocator('iframe[title="1ページ目のプレビュー"]');
  await coverFromTemplate.getByText('セミナー報告', { exact: true }).waitFor();
  assert.equal(await coverFromTemplate.locator('.mock-title-flow').count(), 1);
  const bodyFromTemplate = page.frameLocator('iframe[title="2ページ目のプレビュー"]');
  await bodyFromTemplate.getByText('根拠の見出し', { exact: true }).waitFor();
  // The text shows as soon as the preview is parsed; the board makes fields editable once the frame has loaded.
  const fraction = bodyFromTemplate.locator('.mock-time [data-sc-number][contenteditable]');
  await fraction.waitFor();
  await fraction.fill('45');
  await fraction.press('Enter');
  async function assertFraction(expected) {
    const band = bodyFromTemplate.getByRole('meter', { name: '項目名' });
    await band.locator('.mock-time-fill').waitFor({ state: 'attached' });
    assert.equal(await band.getAttribute('aria-valuetext'), expected + '%');
    const width = await band.evaluate(node => node.firstElementChild.getBoundingClientRect().width / node.getBoundingClientRect().width);
    assert.ok(Math.abs(width - expected / 100) < .001);
  }
  await assertFraction(45);
  for (const value of ['0', '100', '45']) {
    await fraction.fill(value);
    await fraction.press('Enter');
    await assertFraction(Number(value));
  }
  await fraction.fill('150');
  await fraction.press('Enter');
  assert.equal(await fraction.textContent(), '45');
  await assertFraction(45);
  await page.locator('.slide-card').nth(1).getByRole('button', { name: 'この後ろにページを追加' }).click();
  const chooser = page.getByRole('group', { name: '追加するスライドの型' });
  await chooser.getByRole('button', { name: '比較表', exact: true }).click();
  const tablePage = page.frameLocator('iframe[title="3ページ目のプレビュー"]');
  await tablePage.getByRole('table', { name: '比較のテーマ' }).waitFor();
  assert.doesNotMatch(await tablePage.locator('section.slide').textContent(), /問い合わせ|定型質問|AIが自動回答/);
  await page.locator('.slide-card').nth(2).getByRole('button', { name: 'この後ろにページを追加' }).click();
  await chooser.getByRole('button', { name: '前後比較', exact: true }).click();
  const chart = page.frameLocator('iframe[title="4ページ目のプレビュー"]').locator('.sc-bar-row').last();
  await chart.locator('[data-sc-number]').fill('32.5');
  await chart.locator('[data-sc-number]').press('Enter');
  assert.equal(await chart.locator('meter').getAttribute('value'), '32.5');
  assert.equal(await chart.locator('.sc-pending').isVisible(), false);
  await page.locator('#save').click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  await page.reload();
  await assertFraction(45);
  await chart.locator('meter').waitFor();
  assert.equal(await chart.locator('meter').getAttribute('aria-valuetext'), '32.5%');
  const [{ path: createdPath }] = await (await page.request.get(origin + '/api/decks')).json();
  const generatedHtml = await readFile(createdPath, 'utf8');
  assert.match(generatedHtml, /data-sc-number[^>]*>45</);
  await writeFile(createdPath, generatedHtml.replace(/(data-sc-number[^>]*>)45</, (_, prefix) => prefix + '72<'));
  await page.reload();
  await assertFraction(72);
  await page.getByRole('button', { name: '資料を書き出す' }).click();
  const nativeDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PowerPoint (.pptx)', exact: true }).click();
  const pptxFile = await (await nativeDownload).path();
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await readFile(pptxFile));
  const tableXml = await zip.file('ppt/slides/slide3.xml').async('string');
  assert.match(tableXml, /<a:tbl>/);
  assert.match(tableXml, /<a:t>条件A<\/a:t>/);
  const chartXml = await zip.file('ppt/slides/slide4.xml').async('string');
  assert.match(chartXml, /<mc:Choice[^>]*Requires="c"[^>]*>[\s\S]*?<c:chart /);
  assert.match(chartXml, /<mc:Fallback>[\s\S]*?<p:pic>/);
  const books = zip.file(/^ppt\/embeddings\/.*\.xlsx$/);
  const sheets = await Promise.all(books.map(async file => {
    const book = await JSZip.loadAsync(await file.async('uint8array'));
    return book.file('xl/worksheets/sheet1.xml').async('string');
  }));
  assert.ok(sheets.some(sheet => sheet.includes('<v>0.72</v>')));
  assert.ok(sheets.some(sheet => sheet.includes('<v>0.325</v>') && /<c r="B2"><v><\/v>/.test(sheet)));
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#back').click();
  await settingsButton.waitFor();

  const source = await readFile(new URL('../templates/neoai/example.html', import.meta.url));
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
  const redo = page.getByRole('button', { name: '編集をやり直す', exact: true });
  await redo.click();
  assert.match(await page.locator('.slide-card').first().locator('.selector').getAttribute('aria-label'), /手動で直したタイトル/);
  await undo.click();
  assert.match(await page.locator('.slide-card').nth(1).locator('.selector').getAttribute('aria-label'), /手動で直したタイトル/);
  assert.equal(await undo.isDisabled(), false);

  await slide.locator('.lead').press('Meta+s');
  await page.getByText('マイ資料に保存しました。', { exact: true }).waitFor();
  const decks = await (await page.request.get(origin + '/api/decks')).json();
  const localPath = decks[0].path;
  const saved = await readFile(localPath, 'utf8');
  assert.match(saved, /http:\/\/127\.0\.0\.1:[0-9]+\/slide-kit\/neoai/);
  await writeFile(localPath, saved.replace('手動で直したタイトル', 'CLIで直したタイトル'));
  assert.equal(await page.getByRole('button', { name: '元のPowerPointを保持して開き直す' }).count(), 0);
  await page.reload();
  await slide.getByText('CLIで直したタイトル', { exact: true }).waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '資料を書き出す', exact: true }).click();
  await page.getByRole('button', { name: 'HTML', exact: true }).click();
  assert.match(await readFile(await (await download).path(), 'utf8'), /CLIで直したタイトル/);

  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 755 });
  await page.getByRole('button', { name: 'スライドを作る', exact: true }).click();
  const outline = page.getByRole('dialog', { name: 'スライドを作る', exact: true });
  const name = outline.getByRole('textbox', { name: '資料名' });
  const openBoard = outline.getByRole('button', { name: '作る', exact: true });
  await name.waitFor();
  assert.equal(await outline.getByRole('textbox', { name: 'メモ' }).count(), 0);
  assert.equal(await outline.getByRole('button', { name: 'ページを追加' }).count(), 0);
  assert.equal(await openBoard.isDisabled(), true);
  await name.fill('新しい骨子');
  const guide = page.getByRole('dialog', { name: 'CLIで編集' });
  await openBoard.click();
  await page.waitForFunction(() => document.querySelector('#deck-name').value === '新しい骨子');
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'CLIで編集' }).click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー', exact: true }).click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー済み', exact: true }).waitFor();
  const seedPath = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(await readFile(seedPath, 'utf8'), /<title>新しい骨子<\/title>/);
  await guide.getByRole('button', { name: '閉じる' }).click();

  const legacy = await page.request.put(origin + '/api/outline-drafts/' + randomUUID(), {
    headers: { origin },
    data: { title: '既存の骨子', input: '', pages: [], turns: [], template: 'neoai', revision: 0 },
  });
  assert.ok(legacy.ok());
  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  await page.getByRole('button', { name: '既存の骨子', exact: true }).click();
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
  assert.ok(new URL(page.url()).searchParams.get('outline'));
  await page.reload();
  await outline.getByText('保存済み', { exact: true }).waitFor();
  assert.equal(await outline.getByRole('textbox', { name: 'メモ', exact: true }).inputValue(), '測定条件を検討');
  assert.equal(await outline.getByRole('textbox', { name: 'タイトル', exact: true }).first().inputValue(), '測定条件');
  assert.equal(await outline.getByRole('button', { name: '骨子ファイルのパスをコピー' }).count(), 0);
  await outline.getByRole('button', { name: 'CLIで編集', exact: true }).click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー', exact: true }).click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー済み', exact: true }).waitFor();
  const outlinePath = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(outlinePath.endsWith('.json'));
  assert.match(await guide.locator('#cli-command').textContent(), /cd '.*\/outlines'/);
  assert.equal(await guide.locator('#cli-file').textContent(), outlinePath.split('/').at(-1));
  assert.equal(await guide.locator('textarea').count(), 0);
  await guide.getByRole('button', { name: 'コマンドをコピー' }).click();
  await guide.getByRole('button', { name: 'コマンドをコピー済み', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await guide.locator('#cli-command').textContent());
  const pathCopy = guide.getByRole('button', { name: 'ファイルのパスをコピー', exact: true });
  const commandCopy = guide.getByRole('button', { name: 'コマンドをコピー', exact: true });
  await Promise.all([pathCopy.waitFor(), commandCopy.waitFor()]);
  await pathCopy.click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー済み', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), outlinePath);
  await guide.getByRole('button', { name: '閉じる' }).click();
  const changedOutline = JSON.parse(await readFile(outlinePath, 'utf8'));
  changedOutline.pages[0].evidence = '比較条件を示す図';
  await writeFile(outlinePath, JSON.stringify(changedOutline));
  assert.equal(await outline.getByRole('button', { name: '骨子を開き直す' }).count(), 0);
  await page.reload();
  await page.waitForFunction(() => [...document.querySelectorAll('#outline-pages textarea')].some(node => node.value === '比較条件を示す図'));
  const template = outline.getByRole('combobox', { name: 'テンプレート', exact: true });
  await template.selectOption({ label: '研究室' });
  await openBoard.click();
  await page.waitForFunction(() => document.querySelector('#deck-name').value === '実験計画');
  const cover = page.frameLocator('iframe[title="1ページ目のプレビュー"]');
  await cover.locator('.cover').getByText('実験計画', { exact: true }).waitFor();
  const newSlide = page.frameLocator('iframe[title="2ページ目のプレビュー"]');
  await newSlide.getByText('測定条件', { exact: true }).waitFor();
  await newSlide.locator('.lab-page').getByText('比較条件を示す図', { exact: true }).waitFor();
  assert.match(await newSlide.locator('body').evaluate(body => getComputedStyle(body).fontFamily), /Georgia/);
  assert.match(await newSlide.locator('.lab-page').evaluate(node => getComputedStyle(node).backgroundImage), /data:image\/svg\+xml/);
  await newSlide.getByRole('img', { name: '研究室のロゴ' }).evaluate(async img => { await img.decode(); });
  await page.frameLocator('iframe[title="4ページ目のプレビュー"]').getByText('固定ページ', { exact: true }).waitFor();
  await page.reload();
  const card = page.locator('.slide-card').nth(1);
  await card.getByRole('button', { name: 'この後ろにページを追加' }).click();
  const added = page.frameLocator('iframe[title="3ページ目のプレビュー"]');
  await added.locator('.lab-page').getByText('新しいスライド', { exact: true }).waitFor();
  await added.getByRole('img', { name: '研究室のロゴ' }).evaluate(async img => { await img.decode(); });
  assert.equal(await added.locator('.lead').textContent(), '');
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
  await page.getByRole('button', { name: 'CLIで編集', exact: true }).click();
  const guide = page.getByRole('dialog', { name: 'CLIで編集', exact: true });
  assert.equal(await guide.locator('#cli-command').textContent(), "cd '" + project + "'");
  assert.equal(await guide.locator('#cli-file').textContent(), '報告/ストーリー.html');
  await guide.getByRole('button', { name: 'ファイルのパスをコピー', exact: true }).click();
  await guide.getByRole('button', { name: 'ファイルのパスをコピー済み', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), path);
  await guide.getByRole('button', { name: '閉じる' }).click();
  assert.equal(await preview.locator('.ttl').evaluate(node => getComputedStyle(node).color), 'rgb(73, 48, 188)');
  await title.fill('ブラウザから修正');
  await preview.getByText('ブラウザから修正', { exact: true }).waitFor();
  await preview.getByText('元の図中ラベル', { exact: true }).click();
  const input = preview.locator('.sb-svg-input');
  await input.fill('図中ラベルを修正');
  await input.press('Enter');
  await page.locator('#save').click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  const raw = await readFile(path, 'utf8');
  assert.ok(raw.startsWith(head) && raw.endsWith(tail));
  assert.match(raw, /ブラウザから修正[\s\S]*図中ラベルを修正/);

  await page.locator('.slide-card').getByRole('button', { name: 'ページを複製' }).click();
  await page.locator('.slide-card').nth(1).getByRole('button', { name: 'ページを削除' }).click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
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
  const redo = page.getByRole('button', { name: '編集をやり直す', exact: true });
  await page.reload();
  await redo.click();
  await preview.getByText('ブラウザから修正', { exact: true }).waitFor();
  assert.match(await readFile(path, 'utf8'), /図中ラベルを修正/);
  await undo.click();
  await preview.getByText('元のタイトル', { exact: true }).waitFor();

  await page.locator('.slide-card').getByRole('button', { name: 'ページを削除' }).click();
  await page.locator('#add-first-page').waitFor();
  await page.reload();
  await page.locator('#add-first-page').waitFor();
  await page.locator('#add-first-page').click();
  await preview.getByText('新しいスライド', { exact: true }).waitFor();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  assert.match(await readFile(path, 'utf8'), /新しいスライド/);
});

test('a line break inside a text is one field and saves back as <br>', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-lines-'));
  const project = join(directory, '資料');
  await mkdir(project, { recursive: true });
  const path = join(project, '改行.html');
  await writeFile(path, '<!doctype html><html><head></head><body><main class=deck>' +
    '<section class="slide"><div class="ttl">改行の扱い</div><div class="lead">一行目<br>二行目</div>' +
    '<div class="body"><div class="box" style="display:flex;width:200px">箱の<br>中身</div><p class="pp">段落の<br>\n    続き</p></div></section>' +
    '</main></body></html>');
  const server = await startLocalServer({ directory: join(directory, 'workspace'), port: 0, projectRoots: [project] });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  const search = page.locator('#draft-search');
  await search.fill('改行');
  await search.press('Enter');
  const preview = page.frameLocator('iframe[title="1ページ目のプレビュー"]');
  const box = preview.locator('.box');
  await box.waitFor();
  // The two lines stay one flex item, so they stack instead of sitting side by side.
  const fieldsIn = node => [node, ...node.querySelectorAll('[data-storyboard-field]')]
    .filter(item => item.dataset.storyboardField).map(item => item.innerText);
  assert.deepEqual(await box.evaluate(fieldsIn), ['箱の\n中身']);
  assert.deepEqual(await preview.locator('.pp').evaluate(fieldsIn), ['段落の\n続き']);
  const message = page.locator('#messages').getByRole('textbox', { name: 'メッセージ' });
  assert.equal(await message.evaluate(cell => cell.innerText), '一行目\n二行目');

  await message.fill('新しい一行目\n新しい二行目');
  await preview.locator('.lead br').waitFor({ state: 'attached' });
  await box.click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('上の行');
  await page.keyboard.press('Enter');
  await page.keyboard.type('下の行');
  await page.locator('#save').click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  const raw = await readFile(path, 'utf8');
  assert.match(raw, /<div class="lead">新しい一行目<br>新しい二行目<\/div>/);
  assert.match(raw, /<div class="box" style="display:flex;width:200px">上の行<br>下の行<\/div>/);
  assert.match(raw, /<p class="pp">段落の<br>\n    続き<\/p>/);
});

test('an earlier import cannot replace a newer deck with unsaved edits', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-import-race-'));
  const server = await startLocalServer({ directory, port: 0 });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  const [requested, release] = [Promise.withResolvers(), Promise.withResolvers()];
  await page.route('**/pdf-import.js', async route => {
    requested.resolve();
    await release.promise;
    await route.fulfill({
      contentType: 'text/javascript',
      body: `export async function importPdf() {
        setTimeout(() => { window.completedPdfImport = true; }, 0);
        return { html: '<section class="slide"><div class="ttl">古いPDF</div></section>', name: '古いPDF.html', source: '/古いPDF.html' };
      }`,
    });
  });
  try {
    await page.goto('http://127.0.0.1:' + server.address().port);
    const input = page.locator('#html-file');
    await input.setInputFiles({ name: '古いPDF.pdf', mimeType: 'application/pdf', buffer: Buffer.from('fixture') });
    await requested.promise;
    await input.setInputFiles({ name: '編集中.html', mimeType: 'text/html',
      buffer: Buffer.from('<section class="slide"><div class="ttl">新しい資料</div><div class="lead"></div></section>') });
    const field = page.locator('#messages').getByRole('textbox', { name: 'タイトル' });
    await field.fill('未保存の編集');
    release.resolve();
    await page.waitForFunction(() => window.completedPdfImport === true);
    assert.equal(await page.locator('#deck-name').inputValue(), '編集中');
    assert.equal(await field.textContent(), '未保存の編集');
    assert.equal(await page.locator('#deck-state').getAttribute('data-state'), 'dirty');
  } finally {
    release.resolve();
  }
});

test('template common parts inherit, follow page order, and export with a CLI layout', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'slide-craft-chrome-'));
  const server = await startLocalServer({ directory, port: 0, projectRoots: [] });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.locator('#open-template-settings').click();
  await page.locator('#new-template').click();
  await page.locator('#templates').getByRole('textbox', { name: 'テンプレート名' }).fill('共通パーツ検証');
  await page.locator('#templates').getByRole('textbox', { name: 'テンプレート名' }).press('Enter');
  const editor = page.locator('#editor');
  const cards = editor.locator('#slides .slide-card');
  const frame = index => editor.frameLocator('iframe[title="' + index + 'ページ目のプレビュー"]');
  const settings = editor.locator('#template-common-parts');
  const scope = settings.getByLabel('設定の適用先');
  assert.ok(await scope.evaluate(select => select.closest('.select-control').classList.contains('compact-select')));
  if (await scope.evaluate(() => CSS.supports('appearance', 'base-select'))) {
    await scope.click();
    await page.waitForFunction(() => document.getElementById('template-common-scope').matches(':open'));
    assert.equal(await scope.evaluate(select => getComputedStyle(select, '::picker(select)').appearance), 'base-select');
    await page.keyboard.press('Escape');
  }
  const numbering = settings.getByRole('switch', { name: 'ページ番号を表示' });
  assert.equal(await settings.locator('details').count(), 0);
  assert.equal(await settings.getByLabel('開始番号').isVisible(), false);
  await numbering.check();
  const switchSize = await numbering.boundingBox();
  assert.ok(switchSize.width <= 34 && switchSize.height <= 20);
  await settings.getByLabel('開始番号').fill('7');
  await settings.getByLabel('開始番号').blur();
  await frame(3).locator('.sc-common-number').filter({ hasText: /^7$/ }).waitFor();
  assert.equal(await frame(1).locator('.sc-common-number').count(), 0);
  assert.equal(await frame(2).locator('.sc-common-number').count(), 0);
  await settings.getByLabel('表紙も数える').check();
  await frame(1).locator('.sc-common-number').filter({ hasText: /^7$/ }).waitFor();
  await scope.selectOption('cover');
  await numbering.uncheck();
  await frame(1).locator('.sc-common-number').waitFor({ state: 'detached' });
  await frame(3).locator('.sc-common-number').filter({ hasText: /^8$/ }).waitFor();
  await scope.selectOption('all');

  assert.equal(await settings.getByLabel('ロゴの位置').isVisible(), false);
  await settings.locator('#template-logo-file').setInputFiles({ name: '研究室.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="blue"/></svg>') });
  await frame(3).getByRole('img', { name: '研究室', exact: true }).waitFor();
  await scope.selectOption('cover');
  await settings.getByLabel('ロゴの位置', { exact: true }).selectOption('bottom-right');
  assert.equal(await frame(1).getByRole('img', { name: '研究室' }).getAttribute('data-position'), 'bottom-right');
  assert.equal(await frame(3).getByRole('img', { name: '研究室' }).getAttribute('data-position'), 'top-right');

  await scope.selectOption('all');
  assert.equal(await settings.getByRole('slider', { name: '太さ' }).isVisible(), false);
  await settings.getByLabel('下帯の種類').selectOption('band');
  await settings.getByRole('slider', { name: '太さ' }).waitFor();
  assert.equal(await settings.locator('input[type=color]').count(), 0);
  const accent = editor.getByLabel('アクセント', { exact: true });
  for (const [hex, rgb] of [['#395ec4', 'rgb(57, 94, 196)'], ['#7947af', 'rgb(121, 71, 175)']]) {
    await accent.fill(hex);
    assert.equal(await frame(3).locator('.sc-common-bar').evaluate(bar => getComputedStyle(bar).backgroundColor), rgb);
  }
  assert.equal(await settings.getByLabel('フッターの文言').isVisible(), false);
  await settings.getByLabel('フッター文字を表示').check();
  await settings.getByLabel('フッターの文言').fill('Research footer');
  await frame(3).getByText('Research footer').waitFor();
  await cards.nth(2).locator('.selector').click();
  await scope.selectOption('page');
  await settings.getByLabel('フッターの文言').fill('Body only');
  await frame(3).getByText('Body only').waitFor();
  await frame(4).getByText('Research footer').waitFor();
  await settings.locator('[data-common-reset="footer"]').click();
  await frame(3).getByText('Research footer').waitFor();

  await cards.nth(3).getByRole('button', { name: /^ページを並べ替え/ }).press('ArrowUp');
  await frame(3).getByRole('table', { name: '質問の種類と回答担当' }).waitFor();
  assert.equal(await frame(3).locator('.sc-common-number').textContent(), '8');
  assert.equal(await frame(4).locator('.sc-common-number').textContent(), '9');
  await editor.getByRole('button', { name: '編集を元に戻す' }).click();
  await frame(4).getByRole('table', { name: '質問の種類と回答担当' }).waitFor();

  await cards.nth(4).locator('.selector').click();
  await editor.getByLabel('移動する部品').selectOption({ label: '指標' });
  await editor.getByLabel('配置先').selectOption({ label: '右' });
  await editor.getByRole('button', { name: '移動', exact: true }).click();
  await frame(5).locator('[data-slide-craft-slot="右"] .sc-metric').waitFor();
  await editor.getByLabel('追加する部品').selectOption('icon');
  await editor.getByLabel('アイコンを選ぶ').selectOption('lightbulb');
  await editor.getByRole('button', { name: '部品を追加' }).click();
  await frame(5).getByRole('img', { name: 'アイデア' }).evaluate(async img => img.decode());

  // A layout written in the CLI keeps working with the board's settings.
  await editor.getByRole('button', { name: 'CLIで編集' }).click();
  await page.getByRole('dialog', { name: 'CLIで編集', exact: true }).getByRole('button', { name: '閉じる' }).click();
  const [templateFile] = (await readdir(join(directory, 'templates'))).filter(name => name.endsWith('.html'));
  const templatePath = join(directory, 'templates', templateFile);
  const css = '<style>.custom-cli-layout .body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--sc-space)}</style>';
  await writeFile(templatePath, (await readFile(templatePath, 'utf8')).replace('</head>', css + '</head>')
    .replace('class="slide mock-page" data-storyboard-layout="比較表"', 'class="slide mock-page custom-cli-layout" data-storyboard-layout="比較表"'));
  await editor.getByRole('button', { name: 'CLIの変更を読み込む' }).click();
  await frame(4).locator('.custom-cli-layout').waitFor();
  await editor.getByRole('slider', { name: '文字サイズ' }).fill('113');
  await editor.getByRole('slider', { name: '余白' }).fill('72');
  await frame(4).locator('.custom-cli-layout').evaluate(slide => {
    if (getComputedStyle(slide).paddingTop !== '72px' || getComputedStyle(slide.querySelector('.body')).display !== 'grid') {
      throw new Error('The CLI layout or its UI parameter was lost');
    }
  });

  await editor.getByRole('button', { name: 'テンプレートを保存' }).click();
  const library = page.locator('#template-settings');
  await library.getByRole('button', { name: '共通パーツ検証で新規作成' }).click();
  await page.locator('#outline-name').fill('共通パーツの資料');
  await page.getByRole('button', { name: '作る', exact: true }).click();
  await frame(2).getByText('Research footer').waitFor();
  assert.equal(await frame(2).locator('.sc-common-number').textContent(), '8');
  async function download(name) {
    await editor.getByRole('button', { name: '資料を書き出す' }).click();
    const pending = page.waitForEvent('download');
    await editor.getByRole('button', { name, exact: true }).click();
    return (await pending).path();
  }
  const exported = await readFile(await download('HTML'), 'utf8');
  assert.match(exported, /sc-common-footer[^>]+>Research footer</);
  assert.match(exported, /sc-common-number[^>]+>8</);
  assert.match(exported, /sc-common-bar[^>]+background-color/);
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const pdf = await PDFDocument.load(await readFile(await download('PDF')));
  assert.equal(pdf.getPageCount(), 2);
  const images = pdf.context.enumerateIndirectObjects().map(([, object]) => object)
    .filter(object => object.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image');
  assert.ok(images.length >= 2);
  const source = Buffer.from(images.at(-1).getContents()).toString('base64');
  const color = await page.evaluate(async source => {
    const image = new Image();
    image.src = 'data:image/jpeg;base64,' + source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(image.width / 2, image.height - 2, 1, 1).data].slice(0, 3);
  }, source);
  assert.ok(color.every((value, index) => Math.abs(value - [121, 71, 175][index]) < 35), String(color));
  const { execFileSync } = await import('node:child_process');
  const pptx = await download('PowerPoint (.pptx)');
  const slideXml = execFileSync('unzip', ['-p', pptx, 'ppt/slides/slide2.xml'], { encoding: 'utf8' });
  assert.match(slideXml, /<a:t>Research footer<\/a:t>/);
  assert.match(slideXml, /<a:t>8<\/a:t>/);
});

test('browser and file edits merge by page; an overlapping edit can be resolved', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'sc-concurrent-'));
  const project = join(directory, 'project');
  await mkdir(project);
  const file = join(project, '並行編集.html');
  const slides = Array.from({ length: 6 }, (_, i) => '<section class="slide"><div class="ttl">ページ' + (i + 1) +
    '</div><div class="lead">元の主張' + (i + 1) + '</div></section>');
  const original = '<!doctype html><main>' + slides.join('\n') + '</main>';
  await writeFile(file, original);
  let server = await startLocalServer({ directory, projectRoots: [project], port: 0 });
  async function stop() {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = () => 'http://127.0.0.1:' + server.address().port + '/?f=' + encodeURIComponent(file);
  const message = n => page.locator('[data-message-for="' + (n - 1) + '"] [data-field=message]');
  const cli = () => page.getByRole('button', { name: 'CLIで編集', exact: true }).click();
  await page.goto(url());
  await cli();
  await page.locator('#cli-guide-steps').waitFor();
  assert.equal(await page.locator('#cli-versions').count(), 0);
  await page.locator('#close-cli-guide').click();
  // Interleave a real filesystem write after the browser edit but before its PUT reaches the server.
  const changeFile = (from, to) => page.route('**/api/decks/file-*', async route => {
    if (route.request().method() === 'PUT') await writeFile(file, (await readFile(file, 'utf8')).replace(from, to));
    await route.continue();
  }, { times: 1 });
  await changeFile('元の主張5', '外部で変更した5枚目');
  await message(2).fill('ブラウザで変更した2枚目');
  await page.locator('#save').click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  assert.match(await readFile(file, 'utf8'), /ブラウザで変更した2枚目[\s\S]*外部で変更した5枚目/);
  assert.equal(await message(5).textContent(), '外部で変更した5枚目');
  await page.reload();
  await message(2).waitFor();
  assert.equal(await message(2).textContent(), 'ブラウザで変更した2枚目');
  await changeFile('ブラウザで変更した2枚目', 'ファイル側の2枚目');
  await message(2).fill('ブラウザ側の2枚目');
  const conflict = page.getByRole('dialog', { name: '重なった変更を確認' });
  await conflict.waitFor();
  assert.match(await conflict.innerText(), /2枚目[\s\S]*ブラウザ側の2枚目[\s\S]*ファイル側の2枚目/);
  await conflict.getByText('あとで確認').click();
  assert.match(await readFile(file, 'utf8'), /ファイル側の2枚目/);
  assert.equal(await message(2).textContent(), 'ブラウザ側の2枚目');
  await page.locator('#save').click();
  await conflict.locator('input[value=mine]').check();
  await conflict.getByText('選んだ内容で保存').click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  assert.match(await readFile(file, 'utf8'), /ブラウザ側の2枚目[\s\S]*外部で変更した5枚目/);
});

test('the outline dialog creates the deck in a folder picked in Finder and edits that file', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'sc-folder-'));
  const home = join(directory, 'home');
  const desktop = join(home, 'Desktop');
  await mkdir(desktop, { recursive: true });
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  let picks = 0;
  const server = await startLocalServer({ directory: join(directory, 'workspace'), projectRoots: [], port: 0,
    pickFolder: async () => { picks++; return desktop; } });
  t.after(async () => {
    process.env.HOME = previousHome;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.getByRole('button', { name: 'スライドを作る', exact: true }).click();
  const outline = page.getByRole('dialog', { name: 'スライドを作る', exact: true });
  const folder = outline.getByRole('combobox', { name: '保存先' });
  await outline.getByRole('textbox', { name: '資料名' }).fill('デスクトップの資料');
  assert.equal(await folder.inputValue(), '');
  await folder.selectOption('pick');
  await page.waitForFunction(() => document.querySelector('#outline-folder').value && document.querySelector('#outline-folder').value !== 'pick');
  assert.equal(picks, 1);
  assert.equal(await folder.locator('option:checked').textContent(), '~/Desktop');
  await outline.getByRole('button', { name: '作る', exact: true }).click();
  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  const file = join(desktop, 'デスクトップの資料.html');
  assert.match(await readFile(file, 'utf8'), /<title>デスクトップの資料<\/title>/);
  assert.equal(new URL(page.url()).searchParams.get('f'), await import('node:fs').then(fs => fs.realpathSync(file)));
  // The name in the top bar renames the file in place.
  const title = page.getByRole('textbox', { name: '資料名', exact: true });
  assert.equal(await title.inputValue(), 'デスクトップの資料');
  await title.fill('改名した資料');
  await title.press('Enter');
  await page.getByText('資料名を変更しました。', { exact: true }).waitFor();
  const renamed = join(desktop, '改名した資料.html');
  assert.match(await readFile(renamed, 'utf8'), /<title>デスクトップの資料<\/title>/);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.equal(new URL(page.url()).searchParams.get('f'), await import('node:fs').then(fs => fs.realpathSync(renamed)));
  // The choice is remembered for the next outline.
  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  await page.getByRole('button', { name: 'スライドを作る', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#outline-folder').options.length > 2);
  assert.equal(await folder.locator('option:checked').textContent(), '~/Desktop');
});

test('comments attach to clicked elements, stay out of exports and are sent to a waiting AI', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'sc-notes-'));
  const server = await startLocalServer({ directory, port: 0, projectRoots: [] });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1280, height: 860 } });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const html = '<!doctype html><html lang="ja"><head><title>コメント</title></head><body><div class="deck">' +
    '<section class="slide"><div class="ttl">表紙</div></section>' +
    '<section class="slide"><div class="ttl">最終報告で示すこと</div><div class="lead">工数を示す</div><div class="body"><p>本文</p></div></section>' +
    '</div></body></html>';
  const created = await (await page.request.post(origin + '/api/decks', { headers: { origin }, data: { name: 'コメント.html', html } })).json();
  await page.goto(origin + '/?deck=' + created.id);
  const second = page.locator('.slide-card').nth(1).frameLocator('iframe');
  await second.locator('.lead').waitFor();

  await page.keyboard.press('c');
  assert.equal(await page.locator('#comment-mode').getAttribute('aria-pressed'), 'true');
  await second.locator('.lead').click();
  const editor = page.getByRole('dialog', { name: 'コメント' });
  await editor.waitFor();
  assert.match(await page.locator('#note-target').textContent(), /^メッセージ「工数を示す」/);
  assert.equal(await second.locator('.lead').textContent(), '工数を示す');
  await editor.getByRole('textbox').fill('もっと短く');
  await editor.getByRole('textbox').press('Enter');
  await second.locator('.sb-pin').waitFor();

  await second.locator('.ttl').click();
  await editor.getByRole('textbox').press('ArrowUp');
  assert.equal(await page.locator('#note-target').textContent(), 'ページ全体');
  await editor.getByRole('textbox').fill('流れが弱い');
  await editor.getByRole('button', { name: '保存' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#comment-mode').getAttribute('aria-pressed'), 'false');
  assert.equal(await second.locator('.sb-pin').count(), 2);
  const list = page.locator('#note-items li');
  assert.equal(await list.count(), 2);
  assert.match(await list.nth(0).textContent(), /2ページ・メッセージもっと短く/);

  await page.locator('#deck-state[data-state="saved"]').waitFor({ state: 'attached' });
  const saved = await readFile(created.path, 'utf8');
  assert.match(saved, /<div class="lead" data-sb-note="n[0-9a-f]{6}">工数を示す<\/div>/);
  assert.match(saved, /<template class="sb-notes"><p data-note="n[0-9a-f]{6}">もっと短く<\/p><p data-note="n[0-9a-f]{6}">流れが弱い<\/p><\/template>/);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '資料を書き出す', exact: true }).click();
  await page.getByRole('button', { name: 'HTML', exact: true }).click();
  const exported = await readFile(await (await download).path(), 'utf8');
  assert.doesNotMatch(exported, /sb-notes|data-sb-note|もっと短く/);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'コメント 1 を消す' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#note-items li').length === 1);
  let after = '';
  for (let tries = 0; tries < 50 && (!after || /もっと短く/.test(after)); tries++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    after = await readFile(created.path, 'utf8');
  }
  assert.doesNotMatch(after, /もっと短く|data-sb-note/);
  assert.match(after, /流れが弱い/);

  // A deck that already has comments opens normally and shows its pins.
  await page.reload();
  await second.locator('.sb-pin').waitFor();
  assert.equal(await page.locator('.slide-card').count(), 2);
  assert.equal(await page.locator('#note-items li').count(), 1);

  // Sending hands the comments to the waiting session and takes them out of the deck.
  const send = page.getByRole('button', { name: 'コメントをAIに送る' });
  const waitUrl = origin + '/api/notes/wait?' + new URLSearchParams({ path: created.path, agent: 'Claude Code', timeout: '20000' });
  const waiting = page.request.get(waitUrl);
  await page.waitForFunction(() => document.querySelector('#copy-notes')?.title.includes('Claude Code'), null, { timeout: 15000 });
  await send.click();
  await page.getByText('Claude Codeに送りました。').waitFor();
  const delivered = (await (await waiting).json()).prompt;
  assert.match(delivered, new RegExp('ファイル：' + created.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(delivered, /1\. 2ページ目「最終報告で示すこと」のページ全体\n {3}流れが弱い/);
  assert.equal(await page.locator('#note-items li').count(), 0);
  assert.equal(await second.locator('.sb-pin').count(), 0);
  assert.doesNotMatch(await readFile(created.path, 'utf8'), /sb-notes|data-sb-note|流れが弱い/);

  // Nobody waiting: the comment is kept for the next session that starts waiting.
  await page.keyboard.press('c');
  await second.locator('.lead').click();
  await editor.getByRole('textbox').fill('もっと短く');
  await editor.getByRole('textbox').press('Enter');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  await send.click();
  await page.getByText(/送信を預かりました/).waitFor();
  assert.equal(await page.locator('#note-items li').count(), 0);
  const queued = (await (await page.request.get(waitUrl)).json()).prompt;
  assert.match(queued, /1\. 2ページ目「最終報告で示すこと」のメッセージ（今の文字：「工数を示す」）\n {3}もっと短く/);

  // The AI edits the file; the board follows the change without a reload.
  await writeFile(created.path, (await readFile(created.path, 'utf8')).replace('工数を示す', '工数を短く示す'));
  await second.locator('.lead', { hasText: '工数を短く示す' }).waitFor({ timeout: 10000 });
  assert.equal(await second.locator('.sb-pin').count(), 0);
});

test('decks can be renamed from the list, both saved decks and original files', async t => {
  await build();
  const directory = await mkdtemp(join(tmpdir(), 'sc-rename-list-'));
  const project = join(directory, '資料');
  await mkdir(project, { recursive: true });
  const html = '<!doctype html><html><head></head><body><main class="deck"><section class="slide"><div class="ttl">表紙</div></section></main></body></html>';
  await writeFile(join(project, '元の資料.html'), html);
  const server = await startLocalServer({ directory: join(directory, 'workspace'), port: 0, projectRoots: [project] });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ executablePath: process.env.STORYBOARD_CHROME, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1:' + server.address().port;
  const created = await (await page.request.post(origin + '/api/decks', { headers: { origin }, data: { name: 'マイの資料.html', html } })).json();
  await page.goto(origin);

  // A saved deck: Esc keeps the name, Enter renames it.
  await page.getByRole('button', { name: 'マイの資料.htmlの名前を変更' }).click();
  const field = page.locator('#drafts').getByRole('textbox', { name: '資料名' });
  assert.equal(await field.inputValue(), 'マイの資料');
  await field.fill('取り消す名前');
  await field.press('Escape');
  await page.locator('#drafts').getByRole('button', { name: 'マイの資料.html', exact: true }).waitFor();
  await page.getByRole('button', { name: 'マイの資料.htmlの名前を変更' }).click();
  await field.fill('新しい資料');
  await field.press('Enter');
  await page.locator('#drafts').getByRole('button', { name: '新しい資料.html', exact: true }).waitFor();
  assert.match(await readFile(join(dirname(created.path), '新しい資料.html'), 'utf8'), /表紙/);

  // An original file is renamed on disk.
  await page.getByRole('button', { name: '元の資料.htmlの名前を変更' }).click();
  await field.fill('改名した元の資料');
  await field.press('Enter');
  await page.locator('#drafts').getByRole('button', { name: '改名した元の資料.html', exact: true }).waitFor();
  assert.match(await readFile(join(project, '改名した元の資料.html'), 'utf8'), /表紙/);
});
