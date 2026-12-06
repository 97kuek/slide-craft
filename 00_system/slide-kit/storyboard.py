#!/usr/bin/env python3
"""ストーリーボード（スライドを書く前に、タイトルとメッセージで話の筋を固める）。

基本の使い方：仮のスライド HTML をいつもどおり作り、それをボードで開く（ボード用の HTML は作らない）。

  スライド HTML をブラウザで開く → 右上の「ボードで開く」を押す          # ふだんの入口（build.py new の雛形に入っている）
  python3 00_system/slide-kit/storyboard.py open [slides.html]   # コマンドで開く（省略すると資料の一覧。パスを貼って開ける）
  python3 00_system/slide-kit/storyboard.py link <slides.html>   # 既存のスライド HTML に「ボードで開く」ボタンを足す
  python3 00_system/slide-kit/storyboard.py install              # 最初に1回。ボタンを押したときだけサーバが起動するよう登録（uninstall で外す）
  python3 00_system/slide-kit/storyboard.py dump <slides.html>   # 1ページ1行（タイトル｜メッセージ｜中身）で読む

open : 手元だけで動く保存用サーバ（127.0.0.1:47615）経由で開く。サーバは常駐せず、接続が来たときだけ launchd
       （jp.neoai.storyboard。install で登録）が起動し、使われなくなって10分で終了する。スライドを元の CSS のまま縮小して並べ、
       右にメッセージライン（章扉、各ページのタイトルとメッセージ）を出す。文字の編集、ページの追加、複製、並べ替え、削除は
       元の HTML にそのまま書き戻される（保存の操作は不要。編集したページの section だけを書き換える）
       仮の中身は <div class="sb-ph">流れ図：A → B → C</div> と書く（点線の枠で表示される）
dump : スライド HTML を読むときはこれを使う（HTML 全体を読まない）
"""
import datetime
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

KIT = Path(__file__).resolve().parent
sys.path.insert(0, str(KIT))
DATA_RE = re.compile(r'(<script type="application/json" id="sb-data">)(.*?)(</script>)', re.S)
LAY = {"cover": "表紙", "section": "章扉", "body": "本文", "plain": "タイトルのみ"}


def opt(args, name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return v
    return default


def read(path: Path):
    m = DATA_RE.search(path.read_text(encoding="utf-8"))
    if not m:
        sys.exit(f"ストーリーボードの HTML ではありません: {path}")
    return json.loads(m.group(2))


def write(path: Path, data, src: Path = None):
    data["rev"] = int(time.time() * 1000)  # ブラウザ内に残る古い編集より、ファイルを優先させる
    body = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    html = (src or path).read_text(encoding="utf-8")
    path.write_text(DATA_RE.sub(lambda m: m.group(1) + body + m.group(3), html, count=1), encoding="utf-8")
    return data["rev"]


def normalize(data, meta=None):
    if isinstance(data, list):
        data = {"pages": data}
    m = {"id": "", "title": "資料タイトル", "client": "〇〇", "date": "", "purpose": ""}
    m.update(data.get("meta") or {})
    m.update({k: v for k, v in (meta or {}).items() if v is not None})
    m["client"] = re.sub(r"(様|御中)$", "", m["client"]).strip()
    m["date"] = m["date"] or datetime.date.today().strftime("%Y/%m/%d")
    m["id"] = m["id"] or f"sb{int(time.time() * 1000):x}"
    pages = []
    for i, p in enumerate(data.get("pages") or []):
        lay = p.get("layout", "body")
        if lay not in LAY:
            sys.exit(f"{i + 1}ページ目の layout が不正です: {lay}（{' / '.join(LAY)}）")
        pages.append({"id": p.get("id") or f"p{i + 1:03d}", "layout": lay, "title": p.get("title", ""),
                      "message": p.get("message", ""), "content": p.get("content", ""), "memo": p.get("memo", "")})
    if not pages:
        pages = [{"id": "p001", "layout": "body", "title": "", "message": "", "content": "", "memo": ""}]
    if not any(p["layout"] == "cover" for p in pages):
        pages.insert(0, {"id": "p000", "layout": "cover", "title": "", "message": "", "content": "", "memo": ""})
    return {"meta": m, "pages": pages}


def chapters(pages):
    n, name, out = 0, "", []
    for p in pages:
        if p["layout"] == "section":
            n, name = n + 1, p["title"]
        out.append((f"{n:02d}", name if n else ""))
    return out


def dump(data) -> str:
    m, one = data["meta"], lambda s: re.sub(r"\s*\n\s*", " / ", s or "")
    out = [f"# {m['title']}（{m['client']} 御中）", f"目的とゴール：{one(m.get('purpose')) or '未記入'}",
           ""]
    for i, (p, (no, _)) in enumerate(zip(data["pages"], chapters(data["pages"]))):
        head, memo = f"{i + 1}. [{LAY[p['layout']]}] ", (f"｜メモ：{one(p['memo'])}" if p.get("memo") else "")
        if p["layout"] == "cover":
            out.append(head + m["title"] + memo)
        elif p["layout"] == "section":
            out.append(head + f"{no} {p['title']}" + memo)
        else:
            msg = f"｜{one(p['message']) or '（メッセージ未記入）'}" if p["layout"] == "body" else ""
            out.append(head + (p["title"] or "（タイトル未記入）") + msg + (f"｜中身：{one(p['content'])}" if p.get("content") else "") + memo)
    return "\n".join(out)


def slides(data, out: Path):
    import build  # 雛形（TEMPLATE、COVER）は build.py のものを使う
    import html as h
    if out.exists():
        sys.exit(f"既にあります: {out}")
    m = data["meta"]
    css = os.path.relpath(KIT / "neoai-slide-v2.css", out.parent.resolve())
    note = lambda label, s: f"\n    <!-- {label}：{s.replace('--', '—').strip()} -->" if s else ""
    secs = []
    for i, (p, (no, name)) in enumerate(zip(data["pages"], chapters(data["pages"]))):
        t, c = h.escape(p["title"]), f"<!-- {i + 1} {LAY[p['layout']]} -->\n"
        if p["layout"] == "cover":
            secs.append(c + build.COVER.format(client=h.escape(m["client"]), title=h.escape(m["title"]), date=h.escape(m["date"])).split("\n", 1)[1])
        elif p["layout"] == "section":
            secs.append(c + f'<section class="slide section"><div class="no">{no}</div><div class="st">{t}</div></section>')
        else:
            sec = f'<span class="sec">{no} | {h.escape(name)}</span>' if name else ""
            lead = f'\n  <div class="lead">{h.escape(p["message"])}</div>' if p["layout"] == "body" else ""
            secs.append(c + f'<section class="slide">\n  <div class="ttl">{sec}{t}</div>{lead}\n  <div class="body">'
                        f'\n    <div class="sb-ph">{h.escape(p["content"])}</div>{note("メモ", p["memo"])}\n  </div>\n  <div class="foot"></div>\n</section>')
    head, tail = build.TEMPLATE.split("{first}")
    tail = tail[tail.index("</div>\n</body>"):]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(head.format(title=h.escape(m["title"]), css=css) + "\n\n".join(secs) + "\n\n" + tail, encoding="utf-8")
    print(out)


PORT, WS = 47615, KIT.parents[1]
SEC_RE = re.compile(r'<section\b[^>]*\bclass="[^"]*\bslide\b[^"]*"[^>]*>.*?</section>', re.S)


def is_board(text: str) -> bool:
    return bool(DATA_RE.search(text))


def split(text: str):
    """スライド HTML を、section とその間の文字列に分ける（gaps は secs より1つ多い）"""
    secs, gaps, pos = [], [], 0
    for m in SEC_RE.finditer(text):
        gaps.append(text[pos:m.start()])
        secs.append(m.group(0))
        pos = m.end()
    gaps.append(text[pos:])
    return secs, gaps


def strip_tags(s: str) -> str:
    import html as h
    return h.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", " / ", s)))).strip()


def dump_deck(text: str) -> str:
    """スライド HTML を、1ページ1行（タイトル｜メッセージ｜中身）で出す"""
    out = []
    for i, sec in enumerate(split(text)[0]):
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
    return "\n".join(out)


LABEL = "jp.neoai.storyboard"
PLIST = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"


def install(remove=False):
    if not remove:
        subprocess.run(["npm", "run", "install:local"], cwd=WS, check=True)
        return
    domain = f"gui/{os.getuid()}"
    subprocess.run(["launchctl", "bootout", f"{domain}/{LABEL}"], capture_output=True)
    PLIST.unlink(missing_ok=True)
    print("登録を外しました")


def open_(path: Path):
    import urllib.parse
    if path is not None:
        path = path.expanduser().resolve()
        if not path.is_file() or path.suffix.lower() not in {".html", ".htm"}:
            sys.exit(f"スライドの HTML を指定してください: {path}")

    def up():  # 同じポートを別のものが使っていないかも確かめる
        import urllib.request
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/ping", timeout=2) as result:
                response = result.read()
            return response == b"storyboard" or json.loads(response).get("app") == "slide-craft"
        except (OSError, ValueError, AttributeError):
            return False
    if not up():
        subprocess.Popen(["npm", "start"], cwd=WS, start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            if up():
                break
            time.sleep(0.1)
        else:
            sys.exit(f"保存用サーバを起動できません（ポート {PORT} が使われている可能性）")
    url = f"http://127.0.0.1:{PORT}/" + ("?f=" + urllib.parse.quote(str(path.resolve())) if path else "")
    subprocess.run(["open", url])
    print(url)


def main():
    args = sys.argv[1:]
    if args == ["open"]:  # 引数なしは資料の一覧を開く
        return open_(None)
    if args in (["install"], ["uninstall"]):
        return install(remove=args == ["uninstall"])
    if args in (["serve"], ["serve", "-"]):
        return subprocess.run(["npm", "start"], cwd=WS, check=True)
    if len(args) < 2 or args[0] not in ("new", "dump", "set", "slides", "upgrade", "open", "link"):
        sys.exit(__doc__)
    mode, path = args.pop(0), None
    if mode == "new":
        meta = {"client": opt(args, "--client"), "title": opt(args, "--title"), "purpose": opt(args, "--purpose")}
        src = opt(args, "--json")
        path = Path(args[0])
        if path.exists():
            sys.exit(f"既にあります: {path}")
        path.parent.mkdir(parents=True, exist_ok=True)
        data = normalize(json.loads(Path(src).read_text(encoding="utf-8")) if src else {}, meta)
        write(path, data, KIT / "storyboard.html")
        print(path)
    elif mode == "dump":
        js = "--json" in args and not args.remove("--json")
        text = Path(args[0]).read_text(encoding="utf-8")
        if not is_board(text):  # スライド HTML
            print(dump_deck(text))
            return
        data = read(Path(args[0]))
        print(json.dumps(data, ensure_ascii=False, indent=1) if js else dump(data))
    elif mode == "set":
        path = Path(args[0])
        old = read(path)
        data = normalize(json.loads(Path(args[1]).read_text(encoding="utf-8")), None)
        if isinstance(json.loads(Path(args[1]).read_text(encoding="utf-8")), list):
            data["meta"] = old["meta"]
        data["meta"]["id"] = old["meta"]["id"]
        write(path, data)
        print(dump(data))
    elif mode == "link":  # 既存のスライド HTML に「ボードで開く」ボタンを足す
        p = Path(args[0])
        t = p.read_text(encoding="utf-8")
        if "board-link.js" in t:
            sys.exit("既に入っています")
        tag = f'<script src="{os.path.relpath(KIT / "board-link.js", p.parent.resolve())}" defer></script>\n</head>'
        p.write_text(t.replace("</head>", tag, 1), encoding="utf-8")
        print(p)
    elif mode == "open":
        open_(Path(args[0]))
    elif mode == "upgrade":
        data = read(Path(args[0]))
        data["meta"].pop("theme", None)
        write(Path(args[0]), data, KIT / "storyboard.html")
        print(args[0])
    else:
        slides(read(Path(args[0])), Path(args[1]))


if __name__ == "__main__":
    main()
