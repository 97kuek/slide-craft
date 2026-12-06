# Web版の運用

## フォルダ構成

| 場所 | 内容 |
| --- | --- |
| `web/public/`、`web/board-base.css` | ブラウザのボード画面、元のボードのスタイル、HTML処理、素材の埋め込み |
| `web/auth.js`、`web/worker.js` | Google IDトークンの検証、アプリのセッション、API |
| `web/workspace.js`、`web/skills.js`、`migrations/` | 個人の資料とスキル、更新バージョン、AI利用回数 |
| `web/ai.js` | Workers AIへの修正依頼と応答の検証 |
| `slide-kit/`、`examples/` | Web版のテンプレート設定、雛形、サンプル |
| `scripts/` | ビルドとローカルプレビュー |

## テンプレートを追加する

1. `slide-kit/<id>/template.json`、`starter.html`、`theme/` を作る。テンプレートの登録例は [neoAI](../slide-kit/neoai/template.json) にある。
2. 設定に表示名 `name`、説明 `description`、雛形のパス `starter`、テーマ直下のCSS名 `stylesheets` を記載する。サンプルがあれば、リポジトリ直下からのパスを `example` に指定する。
3. 雛形に `<meta name="storyboard-template" content="<id>">` を付け、CSSのURLに `/slide-kit/<id>/theme/<CSS名>` を使う。資料内では同じ親要素に `section.slide` を並べる。編集欄は `.ttl`、`.lead`、`.body` などの既存クラスを使う。プレビューは1280×720を基準にする。
4. `npm run build` で一覧を生成し、雛形作成、読み込み、編集、HTML書き出しを確認する。

既存のneoAI資料は、CSS名と素材パスをもとにWeb版の共通テーマを解決する。新しいテンプレートは、それぞれの `theme/` にCSSと素材を置く。ボードの操作アイコンにはLucideを使用し、ビルドでSVGとライセンスを配信する。

## ローカルで動かす

Node.js 22.13以降を使用する。

```bash
npm ci
npm run preview
```

プレビューは `127.0.0.1:8787` だけで待ち受け、ローカルの試用アカウントとメモリ内の資料保存を使う。

```bash
STORYBOARD_CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm test
```

Chromeの代わりにPlaywrightのChromiumを使う場合は `npx playwright install chromium` を実行し、`STORYBOARD_CHROME` を省略する。

## 本番にデプロイする

1. CloudflareのWranglerにログインする。先にCloudflareでD1データベースを作成する。D1の接続先は `wrangler.jsonc` の `d1_databases` に指定する。
2. `npx wrangler d1 migrations apply storyboard-kit --remote` を実行し、`npm run deploy` で公開する。
3. Google Auth PlatformでWebアプリケーション用OAuthクライアントを作り、Cloudflareの本番オリジンを承認済みJavaScript生成元に登録する。公開対象は「外部」、プライバシーポリシーのURLは公開サイトの `/privacy.html`。一般公開時はGoogle側の公開ステータスを「本番環境」にする。
4. Workerに `GOOGLE_CLIENT_ID` と、32文字以上のランダムな `SESSION_SECRET` を登録する。前者はGoogleの公開クライアントIDで、クライアントシークレットは使用しない。後者の変更後は、各ユーザーの再ログインが必要になる。
5. 本番URLを開き、Googleログイン、HTML保存と再読み込み、AIの修正提案、書き出しを確認する。

Workers AIは `wrangler.jsonc` の `AI` バインディングを使う。モデルは環境変数 `AI_MODEL` で変更できる。AIの利用上限は、スライドへの提案とスキルへの提案を合計し、UTCの1日あたり1アカウント5回、アプリ全体50回。`web/workspace.js` で管理する。スキルの本文は1件12,000文字、1アカウント50件まで。

アカウント削除依頼は、対象を本人と確認したあと、D1で該当アカウントの `decks`、`skills`、`ai_usage`、`accounts` の順に削除する。
