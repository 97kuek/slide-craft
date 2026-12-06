import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';

test('opens the legacy deck, edits the selected slide and exports a reusable HTML deck', async (t) => {
  const { build } = await import('../scripts/build-web.mjs');
  const { startPreview } = await import('../scripts/preview.mjs');
  await build();
  const server = await startPreview({
    port: 0,
    suggest: input => input.fields
      ? { edits: [{ id: 'title', value: '短いタイトル' }] }
      : { markdown: input.markdown + '\n観測結果の根拠を示す。' },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.STORYBOARD_CHROME,
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByRole('heading', { name: '資料を選ぶ', exact: true }).waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'テンプレートを選ぶ', exact: true }).click();
  const templates = page.getByRole('dialog', { name: 'テンプレートを選ぶ' });
  await templates.getByRole('button', { name: 'サンプルを開く' }).waitFor();
  await templates.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: 'マイスキル', exact: true }).click({ timeout: 3000 });
  const skills = page.getByRole('dialog', { name: 'マイスキル', exact: true });
  await skills.locator('#skill-file').setInputFiles({
    name: 'SKILL.md', mimeType: 'text/markdown',
    buffer: Buffer.from('---\nname: 研究発表\n---\n# 研究発表\n主張を先に書く。'),
  });
  const writingRules = skills.getByRole('textbox', { name: 'Markdown', exact: true });
  await skills.getByRole('button', { name: 'スキルを保存', exact: true }).click();
  await skills.getByText('スキルを保存しました。', { exact: true }).waitFor();
  await skills.getByRole('textbox', { name: 'スキルの修正指示', exact: true }).fill('根拠を示すルールを足して');
  await skills.getByRole('button', { name: 'AIにスキル修正を依頼', exact: true }).click();
  await skills.getByRole('button', { name: '修正案を適用', exact: true }).waitFor();
  assert.doesNotMatch(await writingRules.inputValue(), /観測結果の根拠/);
  await skills.getByRole('button', { name: '修正案を適用', exact: true }).click();
  await skills.getByText('修正案を適用して保存しました。', { exact: true }).waitFor();
  assert.match(await writingRules.inputValue(), /観測結果の根拠/);
  await skills.getByRole('button', { name: '閉じる', exact: true }).click();
  const source = await readFile(new URL('../examples/neoai.html', import.meta.url));
  await page.locator('#html-file').setInputFiles({ name: '見本.html', mimeType: 'text/html', buffer: source });
  await page.getByRole('button', { name: /^2ページ目 / }).click();
  await page.getByRole('heading', { name: 'メッセージライン' }).waitFor({ timeout: 4000 });
  const slideCount = await page.locator('.slide-card').count();
  const title = page.locator('[data-message-for="1"]').getByRole('textbox', { name: 'タイトル', exact: true });
  await title.fill('手動で直したタイトル');
  const slide = page.frameLocator('iframe[title="2ページ目のプレビュー"]');
  await slide.getByText('手動で直したタイトル', { exact: true }).waitFor();
  await slide.locator('.lead').fill('スライドの上で直したメッセージ');
  await page.locator('[data-message-for="1"]').getByText('スライドの上で直したメッセージ', { exact: true }).waitFor();
  await page.getByRole('button', { name: '1枚', exact: true }).click();
  assert.equal(await page.locator('.slide-card:visible').count(), 1);
  await page.getByRole('button', { name: '一覧', exact: true }).click();
  assert.equal(await page.locator('.slide-card:visible').count(), slideCount);
  const zoom = page.locator('.slide-card').nth(1).getByRole('button', { name: 'スライドを拡大' });
  assert.match(await zoom.locator('.icon-maximize-2').evaluate(icon => getComputedStyle(icon).maskImage), /maximize-2\.svg/);
  await zoom.click();
  await page.locator('.slide-card.zoom').getByRole('button', { name: '拡大表示を閉じる' }).click();
  assert.equal(await page.locator('.slide-card.zoom').count(), 0);
  await page.getByRole('button', { name: 'AIで文章を整える', exact: true }).click();
  const selection = page.getByLabel('使うスキル', { exact: true });
  assert.equal(await selection.inputValue(), '');
  await selection.selectOption({ label: '研究発表' });
  await page.getByLabel('AIへの指示').fill('短くして');
  await page.getByRole('button', { name: 'AIに修正を依頼' }).click();
  await page.getByRole('button', { name: '提案を適用' }).waitFor();
  assert.equal(await title.textContent(), '手動で直したタイトル');
  await page.getByRole('button', { name: '提案を適用' }).click();
  assert.equal(await title.textContent(), '短いタイトル');
  await page.locator('.slide-card').nth(1).getByRole('button', { name: 'ページを複製' }).click();
  assert.equal(await page.locator('.slide-card').count(), slideCount + 1);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'HTMLを書き出す' }).click();
  const html = await readFile(await (await downloaded).path(), 'utf8');
  assert.match(html, /短いタイトル/);
  assert.match(html, /スライドの上で直したメッセージ/);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  await page.locator('#html-file').setInputFiles({ name: '書き出し.html', mimeType: 'text/html', buffer: Buffer.from(html) });
  await page.getByText('書き出し.html', { exact: true }).waitFor();
  assert.equal(await page.locator('.slide-card').count(), slideCount + 1);
  await page.getByRole('button', { name: 'マイ資料に保存' }).click();
  await page.getByText('マイ資料に保存しました。', { exact: true }).waitFor({ timeout: 4000 });
  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  const search = page.getByRole('searchbox', { name: '資料名で絞り込む', exact: true });
  await search.fill('見つからない資料');
  await page.getByText('一致する資料がありません。', { exact: true }).waitFor();
  await search.fill('書き出し');
  await search.press('Enter');
  await page.getByRole('button', { name: /2ページ目.*短いタイトル/ }).waitFor();
  const autosave = page.waitForResponse(response => response.request().method() === 'PUT' && response.ok());
  await page.locator('[data-message-for="1"]').getByRole('textbox', { name: 'メッセージ', exact: true }).fill('自動保存で直したメッセージ');
  await autosave;
  await page.getByText('マイ資料に保存済み', { exact: true }).waitFor();
  await page.getByRole('button', { name: '‹ マイ資料', exact: true }).click();
  await page.getByRole('button', { name: '書き出し.html', exact: true }).click();
  await page.getByText('自動保存で直したメッセージ', { exact: true }).waitFor();
});
