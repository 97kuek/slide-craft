# アイコンの場所

| 用途 | 素材 | 探し方 |
|---|---|---|
| 研究発表・ゼミ | [Lucide 1.84.0](https://lucide.dev/icons/)、[SVG](../assets/icons/research/icons/)、[ライセンス](../assets/icons/research/LICENSE) | [tags.json](../assets/icons/research/tags.json) |
| neoAIの資料 | [Tabler Icons 3.54.0](https://tabler.io/icons)、[SVG](../assets/icons/neoai/icons/)、[ライセンス](../assets/icons/neoai/LICENSE) | [icons.json](../assets/icons/neoai/icons.json) |

SVGの中身をHTMLに直接書き、`stroke` をテーマの色にする。ファイル名と索引の語で検索する。

製品ロゴは、アプリの `~/.local/share/slide-craft/runtime/dist/slide-kit/neoai/theme/assets/logos/` にある。HTMLに `<img src="assets/logos/teams.svg">` と書き、`build.py img` で埋め込む。
