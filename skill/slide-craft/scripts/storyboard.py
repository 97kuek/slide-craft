#!/usr/bin/env python3
"""ストーリーボード（スライドを書く前に、タイトルとメッセージで話の筋を固める）。

仮のスライド HTML をいつもどおり作り、それをボードで開く（ボード用の HTML は作らない）。

  python3 scripts/storyboard.py open [slides.html]   # コマンドで開く（省略すると資料の一覧）
  python3 scripts/storyboard.py dump <slides.html>   # 1ページ1行（タイトル｜メッセージ｜中身）で読む
  python3 scripts/storyboard.py watch <slides.html> --agent "Claude Code"   # ボードの送るボタンを待つ（バックグラウンドで実行）

open : 手元だけで動く保存用サーバ（127.0.0.1:47615。Slide Craft アプリ）経由で開く。
       文字の編集、ページの追加、複製、並べ替え、削除は元の HTML にそのまま書き戻される。
       仮の中身は <div class="sb-ph">流れ図：A → B → C</div> と書く（点線の枠で表示される）
dump : スライド HTML を読むときはこれを使う（HTML 全体を読まない）。ボードで付けたコメントも各ページの下に出る
       コメントは <template class="sb-notes"><p data-note="id">…</p></template> と、対象要素の data-sb-note="id"。
       対応したら、その <p data-note> と data-sb-note の id を消す
watch: ボードの「AIに送る」ボタンで送られたコメントを受け取る。届くまで待ち、届いたら文面を出して終わる。
       Claude Code はバックグラウンドで実行しておくと、届いた時点で起こされる。対応後にまた watch を実行する
"""
import json
import os
import re
import sys
import time
from pathlib import Path

PORT = 47615
SEC_RE = re.compile(r'<section\b[^>]*\bclass="[^"]*\bslide\b[^"]*"[^>]*>.*?</section>', re.S)
NOTES_RE = re.compile(r'<template class="sb-notes">(.*?)</template>', re.S)
NOTE_RE = re.compile(r'<p data-note="([^"]+)">(.*?)</p>', re.S)
NOTE_TARGETS = [("ttl", "タイトル"), ("big", "タイトル"), ("tm", "タイトル"), ("st", "タイトル"), ("lead", "メッセージ"),
                ("sb-ph", "中身の案"), ("to", "宛先"), ("dt", "日付"), ("foot", "フッター")]
NOTE_TAGS = {"th": "表の見出し", "td": "表のセル", "tr": "表の行", "table": "表", "svg": "図", "img": "画像", "li": "箇条書きの項目",
             "ul": "箇条書き", "ol": "箇条書き"}


def strip_tags(s: str) -> str:
    import html as h
    return h.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", " / ", s)))).strip()


def note_target(sec: str, note_id: str) -> str:
    """コメントの付いた要素を「メッセージ」「表のセル」などの名前で返す（付いていなければページ全体）"""
    m = re.search(r'<(\w+)\b([^>]*\bdata-sb-note="[^"]*\b%s\b[^"]*"[^>]*)>' % re.escape(note_id), sec)
    if not m:
        return "ページ全体"
    classes = (re.search(r'class="([^"]*)"', m.group(2)) or [None, ""])[1].split()
    for cls, name in NOTE_TARGETS:
        if cls in classes:
            return name
    return NOTE_TAGS.get(m.group(1).lower(), "要素")


def dump_deck(text: str) -> str:
    """スライド HTML を、1ページ1行（タイトル｜メッセージ｜中身）で出す。コメントはその下の行に出す"""
    out, number = [], 0
    text = re.sub(r"<template data-slide-craft-page-layout[^>]*>.*?</template>", "", text, flags=re.S)  # アプリが置くページの型は数えない
    for i, sec in enumerate(SEC_RE.findall(text)):
        notes = [(nid, strip_tags(body)) for block in NOTES_RE.findall(sec) for nid, body in NOTE_RE.findall(block)]
        sec = NOTES_RE.sub("", sec)
        cls = re.search(r'class="([^"]*)"', sec).group(1).split()
        pick = lambda c: (re.search(r'<div class="%s"[^>]*>(.*?)</div>' % c, sec, re.S) or [None, ""])[1]
        if "memo-page" in cls:
            out.append(f"{i + 1}. [社内メモ]")
        elif "cover" in cls or "title-slide" in cls:
            out.append(f"{i + 1}. [表紙] {strip_tags(pick('big') or pick('tm'))}")
        elif "section" in cls:
            out.append(f"{i + 1}. [章扉] {strip_tags(pick('no'))} {strip_tags(pick('st'))}")
        else:
            ph = re.search(r'<div class="sb-ph"[^>]*>(.*?)</div>', sec, re.S)
            body = f"｜中身：{strip_tags(ph.group(1))}" if ph and strip_tags(ph.group(1)) else ("" if ph else "｜（中身あり）")
            lead = strip_tags(pick("lead"))
            ttl = strip_tags(re.sub(r'<span class="sec">.*?</span>', "", pick("ttl")))
            msg = (f"｜{lead}" if lead else "｜（メッセージ未記入）") if 'class="lead"' in sec else ""
            out.append(f"{i + 1}. {ttl or '（タイトル未記入）'}" + msg + body)
        for nid, body in notes:
            number += 1
            out.append(f"   コメント{number}［{note_target(sec, nid)}］{body}（id：{nid}）")
    return "\n".join(out)


def open_(path: Path):
    import subprocess
    import urllib.parse
    if path is not None:
        path = path.expanduser().resolve()
        if not path.is_file():
            sys.exit(f"ファイルがありません: {path}")

    def up():  # 同じポートを別のものが使っていないかも確かめる
        import urllib.request
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/ping", timeout=2) as result:
                response = result.read()
            return response == b"storyboard" or json.loads(response).get("app") == "slide-craft"
        except (OSError, ValueError, AttributeError):
            return False
    for _ in range(20):  # アプリは最初のアクセスで起動する
        if up():
            break
        time.sleep(0.5)
    else:
        sys.exit("Slide Craft アプリにつながりません。アプリのリポジトリで npm run install:local を実行してください")
    url = f"http://127.0.0.1:{PORT}/" + ("?f=" + urllib.parse.quote(str(path.resolve())) if path else "")
    subprocess.run(["open", url])
    print(url)


def watch(path: Path, agent: str):
    """ボードの送るボタンを待つ。コメントが届いたら、その文面を出して終わる（AI はこれをバックグラウンドで動かしておく）"""
    import urllib.error
    import urllib.parse
    import urllib.request
    path = path.expanduser().resolve()
    if not path.is_file():
        sys.exit(f"ファイルがありません: {path}")
    query = urllib.parse.urlencode({"path": str(path), "agent": agent, "timeout": 50000})
    url = f"http://127.0.0.1:{PORT}/api/notes/wait?{query}"
    failures = 0
    while True:
        try:
            with urllib.request.urlopen(url, timeout=70) as result:
                prompt = json.loads(result.read()).get("prompt")
            failures = 0
        except (OSError, ValueError) as error:  # サーバの再起動中など。少し待ってつなぎ直す
            failures += 1
            if failures > 120:
                sys.exit(f"保存用サーバにつながりません: {error}")
            time.sleep(5)
            continue
        if prompt:
            print(prompt)
            print()
            print(f"対応が済んだら、次のコメントを待つため、もう一度バックグラウンドで実行してください: "
                  f"python3 {Path(__file__).resolve()} watch {path} --agent \"{agent}\"")
            return


def main():
    args = sys.argv[1:]
    if len(args) in (2, 4) and args[0] == "watch":
        agent = args[3] if len(args) == 4 and args[2] == "--agent" else "AI"
        if len(args) == 4 and args[2] != "--agent":
            sys.exit(__doc__)
        return watch(Path(args[1]), agent)
    if args == ["open"]:  # 引数なしは資料の一覧を開く
        return open_(None)
    if len(args) != 2 or args[0] not in ("dump", "open"):
        sys.exit(__doc__)
    mode, target = args[0], Path(args[1])
    if mode == "dump":
        print(dump_deck(target.read_text(encoding="utf-8")))
    else:
        open_(target)


if __name__ == "__main__":
    main()
