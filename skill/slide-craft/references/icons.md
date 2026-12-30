# アイコンの場所

| 用途 | 素材 | 探し方 |
|---|---|---|
| 研究ゼミ | [Lucide 1.84.0](https://lucide.dev/icons/)、[SVG](../themes/lab-seminar/icons/icons/)、[ライセンス](../themes/lab-seminar/icons/LICENSE) | [tags.json](../themes/lab-seminar/icons/tags.json) |
| neoAI | [Tabler Icons 3.54.0](https://tabler.io/icons)、[SVG](../themes/neoai/icons/icons/)、[ライセンス](../themes/neoai/icons/LICENSE) | [icons.json](../themes/neoai/icons/icons.json) |

SVGの中身をHTMLに直接書き、`stroke` をテーマの色にする。ファイル名と索引の語で検索する。

製品ロゴは、アプリの `~/.local/share/slide-craft/runtime/dist/slide-kit/neoai/theme/assets/logos/` にある。HTMLに `<img src="assets/logos/teams.svg">` と書き、`build.py img` で埋め込む。
