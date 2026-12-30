# Slide Craft

Macで使うローカルのストーリーボードです。ブラウザでページの見た目とメッセージラインを確認し、編集したHTMLを手元のファイルに保存できます。

## フォルダ

```
app/            アプリ
  web/          ブラウザの画面
  server/       保存用サーバー
  build/        ビルドとMacへのインストール
templates/      スライドのテンプレート
  neoai/        template.json、starter.html、example.html、theme/
  lab-seminar/  （同じ構成）
skill/          Claude CodeとCodexのスキル
  slide-craft/  SKILL.md、references/、scripts/
    themes/     neoai/ と lab-seminar/ に guide.md、sample.html、icons/
tests/          テスト
docs/           機能の説明
```

テンプレートを足すときは、`templates/neoai/` と同じ構成のフォルダを作ります。配信先のURLは、保存済みの資料が参照しているため `/slide-kit/<名前>/` のままです。

## Macで使う

初回と、アプリのコードを更新したときに、プロジェクトのルートで次を実行します。ビルドにはNode.js 22以上が必要です。

```sh
npm ci
npm run install:local
```

そのあとは [Slide Craft](http://127.0.0.1:47615/) をブラウザで開きます。macOSがアクセス時にアプリを起動し、使われなくなると終了します。毎回ターミナルを開く手順はありません。

インストールせずに開発用サーバーを試す場合は、`SLIDE_CRAFT_PORT=8787 npm start` を使います。別の保存先で試す場合は `SLIDE_CRAFT_DATA_DIR` も指定できます。

## 資料を編集する

1. ホームに表示される作業フォルダのHTMLを開く。資料名・フォルダ名で検索でき、HTMLの絶対パスを貼っても開ける。ホームにHTML・PowerPoint・PDFをドロップして取り込める。「スライドを作る」で資料名を入れると、編集用のHTMLが保存されてボードが開く。
2. ボードでは、ページ上の文字または右のメッセージラインを編集する。カードの操作から追加・複製・削除でき、左端のハンドルで並べ替えられる。「スライド表示」では編集操作を隠して資料を通しで確認できる。
3. 作業フォルダから開いたHTMLは元のファイルに自動保存される。取り込んだ資料や新規資料は保存ボタンか `⌘S` でマイ資料に保存する。文字編集やページ操作は資料ごとに直近50件まで `⌘Z` で戻せる。
4. 「資料を書き出す」からHTML、編集可能な部分を残したPowerPoint、PDFを作成できる。複雑な見た目は画像として再現する場合がある。

Claude CodeやCodexに続きを頼むときは、保存した骨子や資料の「CLIで編集」を開きます。表示されたフォルダにターミナルで移動して `claude` または `codex` を起動し、対象ファイルと依頼内容を伝えます。ブラウザ側も編集中なら、そのまま保存すると別ページの変更が統合されます。同じページの競合は採用する内容を選べます。CLIだけで変更した場合は再読み込みで表示を更新できます。編集前の版は「CLIで編集」から復元できます。図や表を作るときは、CLIに対象ページのHTMLやSVGを編集するよう依頼します。

「テンプレート設定」では、テンプレート名と説明を入力し、HTMLを登録するか画面上で編集して保存できます。配色や書体はテンプレートのHTMLとCSSに記述します。保存したテンプレートは、骨子をボードで開くときにも選べます。

## Claude CodeとCodexのスキル

骨子の相談、スライドの作成、検査、PDF化の手順は [skill/slide-craft](skill/slide-craft/SKILL.md) にあります。次のコマンドで入れます。

```sh
npx skills add 97kuek/slide-craft
```

スキルは、インストール済みのSlide CraftからCSSとフォントを読みます。先に「Macで使う」の手順を済ませてください。PDFと画像の書き出しにはGoogle Chromeを使います。

## 保存先と元のSTORYBOARD

資料・骨子・テンプレートは `~/.local/share/slide-craft/workspace/` に保存します。HTMLを取り込むと、初回の保存でこのフォルダに編集用のファイルが作られます。資料・骨子・テンプレートを削除すると同じフォルダの `trash/` へ移ります。

スキルの `scripts/storyboard.py open <資料.html>` からもSlide Craftが開きます。Finderのほかのフォルダにある資料もホームに並べるときは、`SLIDE_CRAFT_PROJECT_ROOT=<フォルダ>` を付けて `npm run install:local` を実行します。追加した操作と引き継いだ機能は [元のSTORYBOARDからの変更](docs/local-storyboard.md) を参照してください。
