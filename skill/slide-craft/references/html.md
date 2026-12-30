# HTMLの書き方

見た目は共通CSSが持つ。HTMLには中身と、足りない分のCSSだけを書く。

## 1ページの形

```html
<section class="slide"><div class="ttl">題</div><div class="lead">主張の1文</div><div class="body">…</div><div class="cite">出典</div><div class="foot"></div></section>
```

- `.foot` は空で書く。フッターとページ番号はCSSが付ける。
- 章や問いの番号は `<span class="sec">RQ1：</span>` をタイトルの先頭に置く。
- 部品の見本は `themes/<テーマ>/sample.html`。`grep -n "部品:"` で行を探し、使う部分だけ読む。

## ボードで編集できる形を保つ

- 文字は、HTMLの文字かSVGの `<text>` で書く。画像にした文字は編集できない。
- 1つの文は1つの要素に入れる。`flex` や `grid` の中に、文字と `<br>` を直接並べない。
- グリッドの列は `minmax(0,1fr)` か固定幅。
- CSSで `span` を直接指定しない。ボードが編集用に文を `span` で包む。
- 画像は `data:` で埋め込む。`<img src="相対パス">` と書いて `python3 scripts/build.py img <html>` を実行する。
- まだない画像は `<img src="ph:回答画面" width="800" height="450" alt="">` と書き、同じコマンドで仮の画像にする。本物に替えるときは、`src` を画像のパスにし、`data-ph` を消して、もう一度実行する。

## 資料だけのCSS

- 資料の `<style>` に書き、クラスは `deck-` で始める。共通の部品（`.ttl`、`.sh`、`.st` など）の見た目は変えない。
- `style` 属性は配置だけに使う。
- 繰り返しの数を変えたら、`grid-template-rows` の `repeat(n, …)` と `grid-row` も合わせる。
- 修正は該当するページだけに加える。

## コメント

```html
<div class="lead" data-sb-note="n1a2b3">…</div>
<template class="sb-notes"><p data-note="n1a2b3">確認：集計期間。例：2025年4月〜9月</p></template>
```

`template` は同じ `section` の最後に1つだけ置く。`data-sb-note` を付けなければ、ページ全体へのコメントになる。PDFと単体HTMLからは自動で除かれる。

## コマンド

| やること | コマンド（`python3 scripts/build.py` に続ける） |
|---|---|
| 検査 | `check <html>`（お客様に渡すものは `--client`） |
| 画像で見る | `png <html> 3,5-6` か `png <html> all --r 96` |
| PDF | `pdf <html>`。同じ名前の古いPDFは消える（残すなら `--keep`） |
| 1つのHTMLにまとめる | `bundle <html>` |
| PDFの結合 | `merge <out.pdf> <in1.pdf> <in2.pdf>` |

- 仮の中身（`.sb-ph`）や仮の画像が残っていると、PDF化は止まる。骨子のまま出すときだけ `--draft`。
- 他のお客様の社名も調べるときは、環境変数 `SLIDE_CRAFT_CLIENT_NAMES` に社名リストのパスを指定する。
- 発表者ノートの機能はアプリにない。同じフォルダの `発表者ノート.md` にページ番号つきで書く。
