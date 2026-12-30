#!/usr/bin/env node
// スライドHTMLのコードブロックを、Shiki（VS Codeと同じ文法定義）で色付けして書き戻す。
// ボードはスライド内のスクリプトを実行しないため、色はspanのstyleとしてHTMLに埋め込む。
//
//   node 00_system/slide-kit/highlight.mjs <slides.html> [--theme github-light]
//
// 対象は data-lang の付いた <pre class="code">。中身の文字だけを読み直すので、何度実行してもよい。
//   <pre class="code" data-lang="python" data-title="train.py">…</pre>
// data-lang のない <pre class="code"> は擬似コードとして色付けしない。
// class に ln を足すと行番号、data-mark="3,5-6" でその行に印が付く。
import { readFile, writeFile } from 'node:fs/promises';
import { codeToHtml, bundledLanguages } from 'shiki';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const themeAt = args.indexOf('--theme');
const theme = themeAt >= 0 ? args[themeAt + 1] : 'github-light';
if (!file) {
  console.error('使い方: node 00_system/slide-kit/highlight.mjs <slides.html> [--theme github-light]');
  process.exit(2);
}

const decode = s => s.replace(/&(lt|gt|quot|#39|#x27|nbsp|amp);/g, (_, e) =>
  ({ lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ', amp: '&' })[e]);
const textOf = html => decode(html.replace(/<[^>]*>/g, ''));

const html = await readFile(file, 'utf8');
const blocks = /<pre\b([^>]*\bclass="[^"]*\bcode\b[^"]*"[^>]*)>([\s\S]*?)<\/pre>/g;
let count = 0;
const unknown = new Set();
const parts = [];
let last = 0;
for (const m of html.matchAll(blocks)) {
  const lang = m[1].match(/\bdata-lang="([^"]+)"/)?.[1];
  if (!lang) continue;
  if (!(lang in bundledLanguages)) { unknown.add(lang); continue; }
  const code = textOf(m[2]).replace(/\n+$/, '');
  const out = await codeToHtml(code, { lang, theme });
  let inner = out.match(/<code>([\s\S]*)<\/code>/)[1];
  // data-mark="3,5-6" の行に印を付ける
  const marks = new Set((m[1].match(/\bdata-mark="([^"]+)"/)?.[1] ?? '').split(',').flatMap(r => {
    const [a, b = a] = r.split('-').map(Number);
    return Number.isInteger(a) && Number.isInteger(b) ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
  }));
  let n = 0;
  inner = inner.replace(/<span class="line">/g, s => (marks.has(++n) ? '<span class="line hl">' : s));
  parts.push(html.slice(last, m.index), `<pre${m[1]}><code>${inner}</code></pre>`);
  last = m.index + m[0].length;
  count++;
}
parts.push(html.slice(last));
if (count) await writeFile(file, parts.join(''));
console.log(`${count} 個のコードブロックを色付けしました（${theme}）`);
if (unknown.size) {
  console.error(`Shikiにない言語名: ${[...unknown].join(', ')}（python, js, ts, bash, json, yaml などを使う）`);
  process.exit(1);
}
