#!/usr/bin/env python3
"""neoAI スライド HTML の雛形作成・チェック・書き出し。

  python3 00_system/slide-kit/build.py new    <slides.html> [--client 会社名（敬称は自動）] [--title タイトル] [--layout cover|title] [--theme v2]
  python3 00_system/slide-kit/build.py check  <slides.html> [--client]
  python3 00_system/slide-kit/build.py pdf    <slides.html> [out.pdf] [--keep] [--draft]
  python3 00_system/slide-kit/build.py png    <slides.html|.pdf> [ページ 例: 3,5-6] [--r 60]
  python3 00_system/slide-kit/build.py bundle <slides.html> [out.html]
  python3 00_system/slide-kit/build.py merge  <out.pdf> <in1.pdf> <in2.pdf> ...

new    : 共通 CSS への相対パスを入れた雛形を作る
check  : はみ出し（フッター・右端・セル内）と表記（neoAI、中黒の列挙、先方版に社内用語）をテキストで報告する
         作り方のルールのうち機械で判定できるもの（リード2行以内、本文16px以上、紫とグレー以外の色、
         1ページに画像2枚以上、タイトルの句読点、資料の <style> による共通部品の上書き、仮の中身の残り）も見る
         指摘があれば終了コード 1（中黒の列挙と仮の中身は参考なので 0）
         パスに「提出用」を含むか --client のとき先方版として社内用語も見る。社内メモ（.memo、「社内メモ」の文言）は常に指摘する
         他のお客様の社名（00_system/client-names/client_names.json、毎日更新）も常に指摘する
社内メモ: 書くときは表紙より前に <section class="slide memo-page"> を1枚置き、そこにまとめる（画面だけに出る）
         スライドの本文や .memo には書かない
他社名  : HTML の置き場所（案件フォルダ）とファイル名の宛先から自社の案件を判定し、それ以外のお客様の社名を探す
         事例などで意図して載せるときは <head> に <meta name="allow-names" content="社名,社名"> を書く
pdf    : Chrome ヘッドレスで 1280x720 / 1枚1ページの PDF を作る。既定の名前は <名前>_YYYYMMDD_HHMM.pdf で、
         同じ名前の古い PDF は消す（--keep で残す）。out.pdf を指定するときも、日付を除いた名前は HTML と同じにする
         （違えば止まる。名前を変えたいときは HTML の名前を変える）。PDF のタイトル（ビューアに出る名前）は
         HTML のファイル名（YYMMDD_顧客様_資料名、書き出し日時なし）にする
         社内メモ（メモページと .memo）は必ず取り除いてから書き出す。取り除いた後も本文に「社内メモ」が残るときは書き出さずに止まる
         他のお客様の社名が本文にあるときも止まる（ファイル名に「社内」を含む社内版は警告だけ）
png    : 見た目の確認用に指定ページだけ低解像度の PNG にする（一時フォルダに出力）
bundle : 共通 CSS と画像を埋め込んだ単体 HTML を作る（メール・Slack で HTML を渡すとき用）。社内メモは pdf と同じく取り除く
merge  : 複数の PDF を1つにする（既存 pptx の PDF と HTML の PDF をまとめるときなど）
"""
import base64
import datetime
import html as htmllib
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

KIT = Path(__file__).resolve().parent
CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        if Path(c).exists():
            return c
    sys.exit("Chrome / Edge が見つかりません")


def chrome(*args, capture=False):
    r = subprocess.run(
        [find_chrome(), "--headless=new", "--disable-gpu", "--allow-file-access-from-files",
         "--virtual-time-budget=15000", "--window-size=1400,900", *args],
        check=True, stdout=subprocess.PIPE if capture else subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return r.stdout.decode("utf-8", "replace") if capture else None


# ---------- new ----------

TEMPLATE = """<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="stylesheet" href="{css}">
<style>
/* この資料だけの追加スタイル（共通 CSS で足りるときは書かない） */
</style>
</head>
<body>
<div class="deck">

{first}

<!-- 2 -->
<section class="slide">
  <div class="ttl">タイトル</div>
  <div class="lead">このスライドで言いたいことを1文で</div>
  <div class="body">
  </div>
  <div class="foot"></div>
</section>

</div>
</body>
</html>
"""
COVER = '<!-- 1 表紙 -->\n<section class="slide cover"><div class="ct"><div class="to">{client} 御中</div><div class="big">{title}</div><div class="dt">{date}</div></div></section>'
TITLE = ('<!-- 1 表紙 -->\n<section class="slide title-slide"><div class="tt"><div class="to">{client} 御中</div>'
         '<div class="tm">{title}</div><div class="td">{date}</div></div><div class="foot"></div></section>')


def opt(args, name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1] if i + 1 < len(args) else default
        del args[i:i + 2]
        return v
    return default


def flag(args, name):
    if name in args:
        args.remove(name)
        return True
    return False


def new(out: Path, client: str, title: str, layout: str, theme: str = ""):
    # 敬称は雛形が付けるので、--client には会社名だけ渡す（「様」「御中」が付いていても外す）
    client = re.sub(r"(様|御中)$", "", client)
    if out.exists():
        sys.exit(f"既にあります: {out}")
    out.parent.mkdir(parents=True, exist_ok=True)
    css_name = "neoai-slide-v2.css" if theme == "v2" else "neoai-slide.css"
    css = os.path.relpath(KIT / css_name, out.parent.resolve())
    date = datetime.date.today().strftime("%Y/%m/%d")
    first = (TITLE if layout == "title" else COVER).format(client=client, title=title, date=date)
    # 画面右上の「ボードで開く」（ストーリーボード。画面だけに出て、PDF と単体 HTML には入らない）
    link = f'<script src="{os.path.dirname(css)}/board-link.js" defer></script>\n</head>'
    out.write_text(TEMPLATE.format(title=title, css=css, first=first).replace("</head>", link, 1), encoding="utf-8")
    print(out)


# ---------- check ----------

CHECK_JS = r"""<script>
window.addEventListener('load', async () => {
  await document.fonts.ready;
  const out = [];
  document.querySelectorAll('.slide:not(.memo-page)').forEach((s, i) => {  // メモページは PDF に出ないので対象外
    const sr = s.getBoundingClientRect(), issues = [];
    const ttl = s.querySelector('.ttl');
    const title = ((ttl && ttl.innerText) || s.innerText.split('\n')[0] || '').trim().slice(0, 40);
    const foot = s.querySelector('.foot');
    const limit = foot ? foot.getBoundingClientRect().top : sr.bottom;
    const name = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    const lead = s.querySelector('.lead'), body = s.querySelector('.body');
    if (getComputedStyle(s).position !== 'relative' && getComputedStyle(s).position !== 'absolute') issues.push('THEME_MISSING');
    if (lead) {
      const ls = getComputedStyle(lead), lh = parseFloat(ls.lineHeight) || parseFloat(ls.fontSize) * 1.45;
      const lines = Math.round((lead.clientHeight - parseFloat(ls.paddingTop) - parseFloat(ls.paddingBottom)) / lh);
      if (lines > 2) issues.push(`リードが ${lines} 行（2行以内に絞るかページを分ける）`);
    }
    if (lead && body) {
      // 共通CSSは本文をリードの箱の下端から 18px 以上離す。style で top を指定してそれより詰まったら指摘する
      const d = lead.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
      if (d > 1) issues.push(`リードが本文に ${Math.round(d)}px 重なる（リードを短く）`);
      else if (d > -17) issues.push(`リードと本文の間が ${Math.round(-d)}px しかない（本文の style の top を外す）`);
    }
    if (ttl && ttl.scrollWidth > ttl.clientWidth + 2) issues.push('タイトルが1行に収まらない');
    let mb = 0, wb = null, mr = 0, wr = null;
    s.querySelectorAll('*').forEach(el => {
      if (foot && (el === foot || foot.contains(el))) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const inBody = body && body.contains(el);
      const b = r.bottom - (inBody ? limit : sr.bottom);
      if (b > mb) { mb = b; wb = el; }
      if (r.right - sr.right > mr) { mr = r.right - sr.right; wr = el; }
    });
    if (mb > 1) issues.push(`下に ${Math.round(mb)}px はみ出し（${name(wb)}「${wb.innerText.trim().slice(0, 20)}」）`);
    if (mr > 1) issues.push(`右に ${Math.round(mr)}px はみ出し（${name(wr)}）`);
    s.querySelectorAll('td,th,.node,.bar,.lab,.txt').forEach(el => {
      if (el.scrollWidth - el.clientWidth > 2) issues.push(`${name(el)} の中で文字があふれ「${el.innerText.trim().slice(0, 20)}」`);
    });
    // 本文の文字の大きさ（図・ガント・ロゴ一覧などは対象外。行数の多い表 .t-sm とスケジュール表は 15px まで可）
    let small = null;
    s.querySelectorAll('*').forEach(el => {
      if (el.closest('svg, .gantt, .wg, .foot, .memo, .chip, .dg, .apps, .zl, .ph-img, .tag, .terms, .cite')) return;
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
      const fs = parseFloat(getComputedStyle(el).fontSize), min = el.closest('table.t-sm, .chv, .small-ok') ? 15 : 16;
      if (fs < min && (!small || fs < small.fs)) small = {fs, t: el.innerText.trim().slice(0, 20)};
    });
    // 色は紫とグレーだけ（白黒・灰色と紫の系統以外の色を探す。画像とロゴは対象外）
    const hue = c => {
      const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
      if (!m || (m[4] !== undefined && +m[4] < 0.15)) return null;
      const [r, g, b] = [m[1], m[2], m[3]].map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
      if (mx - mn < 0.08 || l > 0.96 || l < 0.06) return null;
      const d = mx - mn, h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    let odd = null;
    s.querySelectorAll('*').forEach(el => {
      if (odd || el.closest('img, .foot, .logo, .logos, .apps, [data-color-ok]') || el.tagName === 'IMG') return;
      const cs = getComputedStyle(el), props = [cs.color, cs.backgroundColor];
      if (parseFloat(cs.borderTopWidth) || parseFloat(cs.borderLeftWidth)) props.push(cs.borderTopColor, cs.borderLeftColor);
      if (el instanceof SVGElement) props.push(cs.fill, cs.stroke);
      for (const c of props) { const h = hue(c); if (h !== null && (h < 225 || h > 295)) { odd = {c, el}; break; } }
    });
    if (odd) issues.push(`紫とグレー以外の色 ${odd.c}（${name(odd.el)}）`);
    // スクリーンショットは1ページ1枚（ロゴやアイコンは数えない）
    const shots = [...s.querySelectorAll('.body img')].filter(im => !/\/logos?\/|\.svg(\?|$)|^data:image\/svg/.test(im.getAttribute('src') || '') && im.getBoundingClientRect().width > 160);
    if (shots.length > 1) issues.push(`画像が ${shots.length} 枚（スクリーンショットは1ページ1枚）`);
    if (small) issues.push(`本文の文字が小さい ${small.fs}px「${small.t}」（本文は16px以上、行数の多い表は15px以上）`);
    out.push({n: i + 1, title, issues});
  });
  const pre = document.createElement('pre');
  pre.id = '__slidecheck';
  pre.textContent = JSON.stringify(out);
  document.body.appendChild(pre);
});
</script>"""

INTERNAL_WORDS = [r"エピック", r"\d*XL\b", r"社内", r"見解", r"工数", r"class=\"memo\"", r"TODO", r"要確認"]


MEMO_PAGE_RE = re.compile(r'<section\b[^>]*class="[^"]*\bmemo-page\b[^"]*"[^>]*>.*?</section>', re.S)
WS = KIT.parents[1]
CLIENTS_JSON = WS / "00_system/client-names/client_names.json"
MEMO_RE = re.compile(r'<(div|p|span)\b[^>]*class="[^"]*\bmemo\b[^"]*"[^>]*>.*?</\1>', re.S)


def is_internal(html: Path) -> bool:
    return "社内" in html.stem


def load_clients():
    if not CLIENTS_JSON.parent.exists():  # 社名リストの仕組みを置いていない環境では検査しない
        return []
    try:
        return json.loads(CLIENTS_JSON.read_text(encoding="utf-8"))["clients"]
    except Exception:
        print(f"注意：社名リストを読めません（{CLIENTS_JSON}）。python3 00_system/client-names/update.py を実行してください")
        return []


def other_clients(src: str, html: Path):
    """自社の案件以外のお客様の社名で、本文（メモページと .memo を除く）に出てくるもの。"""
    import unicodedata
    path = unicodedata.normalize("NFC", str(html.resolve()))
    stem = unicodedata.normalize("NFC", html.stem)
    allow = set()
    for m in re.finditer(r'<meta\s+name="allow-names"\s+content="([^"]*)"', src):
        allow |= {a.strip() for a in re.split(r"[,、，]", m.group(1)) if a.strip()}
    txt = unicodedata.normalize("NFC", text_of(MEMO_RE.sub("", MEMO_PAGE_RE.sub("", src))))
    hits = []
    for c in load_clients():
        words = [c["name"]] + c.get("aliases", [])
        own = any(str(WS / o) in path for o in c.get("owners", [])) or any(w in stem for w in words)
        if own or any(w in allow for w in words):
            continue
        found = sorted({w for w in words if re.search(r"(?<![A-Za-z])" + re.escape(w) + r"(?![A-Za-z])", txt)})
        if found:
            hits.append(f"{c['name']}（{'、'.join(found)}）")
    return hits


def strip_memo(src: str, html: Path) -> str:
    """社内メモ（メモページと .memo）を取り除く。先方に出る PDF と単体 HTML には社内メモを一切載せない（必須）。
    他のお客様の社名が本文にあれば止める（社内版は警告だけ）。"""
    src, pages = MEMO_PAGE_RE.subn("", src)
    if pages:
        print(f"メモページ {pages} 枚を除いて出力します")
    src, n = MEMO_RE.subn("", src)
    if n:
        print(f"社内メモ（.memo）を {n} か所取り除いて出力します。HTML からも消してください: {html.name}")
    left = re.findall(r"[^\s]{0,10}社内メモ[^\s]{0,20}", text_of(src))
    if left:
        sys.exit(f"本文に「社内メモ」が残っているため出力を止めました（{'／'.join(left[:3])}）\n"
                 "社内向けの記載は表紙より前のメモページ（section.slide.memo-page）か、CONTEXT.md や論点メモに置いてください")
    others = other_clients(src, html)
    if others:
        msg = f"他のお客様の社名が本文にあります：{'／'.join(others)}"
        if is_internal(html):
            print("注意（社内版のため出力は続けます）：" + msg)
        else:
            sys.exit(msg + "\n意図して載せる場合は <head> に <meta name=\"allow-names\" content=\"社名\"> を書いてください")
    return src


SERVER_RE = re.compile(r'https?://(?:127\.0\.0\.1|localhost):47615(/[^"\'\s)]*)')


def served_file(path: str) -> Path:
    """手元の保存用サーバ（127.0.0.1:47615）が配る /slide-kit や /fonts を、このリポジトリのファイルに読み替える。"""
    rel = path.split("?")[0].lstrip("/")
    for root in (WS, WS / "dist"):
        if (root / rel).is_file():
            return root / rel
    sys.exit(f"共通 CSS を手元で見つけられません：{path}（npm run build を実行してください）")


def expand_css(css_path: Path, embed: bool) -> str:
    """@import を展開し、url() を file:// か data: に直す。サーバの絶対パス（/fonts/…）も手元のファイルに読み替える。"""
    css = css_path.read_text(encoding="utf-8")

    def target(ref: str) -> Path:
        return served_file(ref) if ref.startswith("/") else (css_path.parent / ref.split("?")[0]).resolve()

    def imp(m):
        ref = m.group(1)
        return m.group(0) if ref.startswith(("http:", "https:")) else expand_css(target(ref), embed)

    css = re.sub(r'@import\s+url\(\s*["\']?([^"\')]+)["\']?\s*\)\s*;', imp, css)

    def repl(m):
        ref = m.group(1).strip("'\" ")
        if ref.startswith(("http:", "https:", "data:", "#")):
            return m.group(0)
        f = target(ref)
        return f"url({data_uri(f) if embed else f.as_uri()})"

    return re.sub(r"url\(([^)]+)\)", repl, css)


def localize(src: str, embed: bool = False) -> str:
    """ボード用のサーバを指す共通 CSS を、ヘッドレスの Chrome でも読めるよう手元のファイルから埋め込む。
    file:// のページからはサーバの CSS を読めない（同じ配信元に限っている）ため、check と pdf が素の見た目で測ってしまうのを防ぐ。"""
    def link(m):
        u = SERVER_RE.search(m.group(1))
        return "<style>\n" + expand_css(served_file(u.group(1)), embed) + "\n</style>" if u else m.group(0)

    src = re.sub(r'<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>', link, src)
    return SERVER_RE.sub(lambda m: (data_uri(served_file(m.group(1))) if embed else served_file(m.group(1)).as_uri())
                         if Path(m.group(1)).suffix.lower() in (".png", ".jpg", ".jpeg", ".svg", ".gif", ".webp") else m.group(0), src)


def page_titles(src: str):
    for m in re.finditer(r'<div class="ttl">(.*?)</div>', src, re.S):
        yield text_of(re.sub(r'<span class="sec">.*?</span>', "", m.group(1))).strip()


def deck_style_overrides(src: str, base: Path = None):
    """資料の <style> が、接頭辞（deck- / seg-）のないセレクタで共通の部品の見た目を変えている箇所。"""
    common = set()
    for href in re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"', src):
        u = SERVER_RE.search(href)
        f = served_file(u.group(1)) if u else (base / href).resolve() if base and not href.startswith(("http:", "https:")) else None
        if f and f.is_file():
            css = re.sub(r"url\([^)]*\)", "", expand_css(f, False))
            common |= set(re.findall(r"\.([A-Za-z][\w-]*)", css))
    hits = []
    for block in re.findall(r"<style[^>]*>(.*?)</style>", src, re.S):
        block = re.sub(r"/\*.*?\*/", "", block, flags=re.S)
        for sel in re.findall(r"([^{}@]+)\{[^{}]*\}", block):
            for one in sel.split(","):
                classes = re.findall(r"\.([A-Za-z][\w-]*)", one)
                if classes and not any(c.startswith(("deck-", "seg-")) for c in classes):
                    hits += [c for c in classes if c in common]
    return sorted(set(hits))


def text_of(src: str) -> str:
    src = re.sub(r"<(style|script)[^>]*>.*?</\1>", " ", src, flags=re.S)
    src = re.sub(r"<!--.*?-->", " ", src, flags=re.S)
    return htmllib.unescape(re.sub(r"<[^>]+>", " ", src))


def lint(src: str, client: bool, base: Path = None):
    txt = text_of(src)
    warns = []
    for pat, msg in [
        (r"NeoAI|Neoai|NEOAI|neoai(?!\.)", "社名は「neoAI」"),
        (r"neoAI\s?chat|neoAIChat|neoAI チャット", "システム名は「neoAI Chat」"),
        (r"MCPツール|ツール定義", "LLM の tool は英字「tool」（画面のツールと区別）"),
    ]:
        hits = sorted(set(re.findall(pat, txt)))
        if hits:
            warns.append(f"表記：{msg}（{'、'.join(hits[:5])}）")
    naka = re.findall(r"[^\s・、。「」（）()]{1,14}・[^\s・、。「」（）()]{1,14}・[^\s・、。「」（）()]{1,14}", txt)
    if naka:
        warns.append(f"中黒の列挙 {len(naka)} か所（参考）：本当に並列か見直す（例：{'／'.join(naka[:3])}）")
    body = MEMO_PAGE_RE.sub("", src)
    memo = len(MEMO_RE.findall(body)) + len(re.findall(r"社内メモ", text_of(MEMO_RE.sub("", body))))
    if memo:
        warns.append(f"社内メモが本文に {memo} か所：表紙より前のメモページ（section.slide.memo-page）にまとめる")
    bad_titles = [t for t in page_titles(src) if re.search(r"[、。]", t)]
    if bad_titles:
        warns.append(f"タイトルに句読点：{'／'.join(bad_titles[:3])}（タイトルは句読点を使わない）")
    over = deck_style_overrides(src, base)
    if over:
        warns.append(f"資料の <style> が共通の部品を上書き：.{'、.'.join(over[:6])}（資料用のクラスは deck- か seg- を付ける）")
    ph = len(re.findall(r'class="[^"]*\bsb-ph\b', body))
    if ph:
        warns.append(f"仮の中身（.sb-ph）が {ph} か所に残っている（骨子のうちは問題なし。PDF化では止まる）")
    first = re.search(r'<section\b[^>]*class="([^"]*)"', src)
    if MEMO_PAGE_RE.search(src) and first and "memo-page" not in first.group(1):
        warns.append("メモページが先頭にない：表紙より前に置く")
    if client:
        for pat in INTERNAL_WORDS:
            hits = re.findall(pat, src if pat.startswith("class") else txt)
            if hits:
                warns.append(f"先方版に社内向けの記載：{pat}（{len(hits)} か所）")
    return warns


def check(html: Path, client: bool):
    src = html.read_text(encoding="utf-8")
    client = client or "提出用" in str(html.resolve())
    tmp = html.with_name(f".~check_{html.name}")
    tmp.write_text(localize(src).replace("</body>", CHECK_JS + "\n</body>"), encoding="utf-8")
    try:
        dom = chrome("--dump-dom", tmp.resolve().as_uri(), capture=True)
    finally:
        tmp.unlink(missing_ok=True)
    m = re.search(r'<pre id="__slidecheck">(.*?)</pre>', dom, re.S)
    if not m:
        sys.exit("チェック結果を取得できませんでした")
    slides = json.loads(htmllib.unescape(m.group(1)))
    if any("THEME_MISSING" in s["issues"] for s in slides):
        sys.exit("共通 CSS が読み込めていないため、レイアウトを測れません（<link> の href と npm run build を確かめる）")
    bad = [s for s in slides if s["issues"]]
    print(f"{len(slides)} 枚{'（先方版として確認）' if client else ''}：レイアウト {'問題なし' if not bad else f'{len(bad)} 枚に指摘'}")
    for s in bad:
        for i in s["issues"]:
            print(f"  p{s['n']} {s['title']}：{i}")
    warns = lint(src, client, html.parent)
    for w in warns:
        print("  " + w)
    for o in other_clients(src, html):
        print(f"  他のお客様の社名：{o}" + ("（社内版）" if is_internal(html) else "（先方版では PDF 化で止まる。意図した事例なら allow-names）"))
    return bool(bad) or any(not w.startswith(("中黒の列挙", "仮の中身")) for w in warns)


# ---------- pdf / png / merge ----------

def base_name(stem: str) -> str:
    """先頭の作成日（YYMMDD_）と末尾の書き出し日時（_YYYYMMDD_HHMM）を除いた名前。PDF と HTML の照合用。"""
    stem = re.sub(r"_\d{8}_\d{4}$", "", stem)
    return re.sub(r"^\d{6}_?", "", stem)


def to_pdf(html: Path, out: Path, keep: bool, allow_ph: bool = False):
    # PDF ビューアに出るタイトルは <title> から付くので、書き出すときだけ HTML のファイル名（日時なし）に差し替える。
    # 相対パス（CSS・画像）が切れないよう、同じフォルダに一時ファイルを置いて印刷し、終わったら消す。
    src = strip_memo(html.read_text(encoding="utf-8"), html)
    if not allow_ph and re.search(r'class="[^"]*\bsb-ph\b', src):
        sys.exit("仮の中身（.sb-ph）が残っているため PDF にしません。骨子のまま出すときは --draft を付ける")
    src = localize(src)
    title = f"<title>{htmllib.escape(html.stem)}</title>"
    src = re.sub(r"<title>.*?</title>", title, src, count=1, flags=re.S) if re.search(r"<title>", src) \
        else src.replace("</head>", title + "</head>", 1)
    tmp = html.with_name(f".pdf-tmp-{os.getpid()}-{html.name}")
    try:
        tmp.write_text(src, encoding="utf-8")
        chrome("--no-pdf-header-footer", f"--print-to-pdf={out}", tmp.resolve().as_uri())
    finally:
        tmp.unlink(missing_ok=True)
    if not keep:
        pat = re.compile(re.escape(html.stem) + r"(_\d{8}_\d{4})?\.pdf")
        for old in out.parent.glob("*.pdf"):
            if old != out and pat.fullmatch(old.name):
                old.unlink()
                print(f"古い PDF を削除: {old.name}")
    print(out)


def page_ranges(spec: str):
    for part in spec.split(","):
        a, _, b = part.partition("-")
        yield int(a), int(b or a)


def to_png(src: Path, pages: str, res: int):
    d = Path(tempfile.mkdtemp(prefix="slidepng_"))
    pdf = src
    if src.suffix.lower() != ".pdf":
        pdf = d / "slides.pdf"
        chrome("--no-pdf-header-footer", f"--print-to-pdf={pdf}", src.resolve().as_uri())
    for a, b in page_ranges(pages):
        subprocess.run(["pdftoppm", "-png", "-r", str(res), "-f", str(a), "-l", str(b), str(pdf), str(d / "p")], check=True)
    for p in sorted(d.glob("p-*.png")):
        print(p)


def merge(out: Path, inputs):
    if not shutil.which("qpdf"):
        sys.exit("qpdf が見つかりません（brew install qpdf）")
    subprocess.run(["qpdf", "--empty", "--pages", *map(str, inputs), "--", str(out)], check=True)
    print(out)


# ---------- bundle ----------

def data_uri(path: Path) -> str:
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def inline_css(css_path: Path) -> str:
    css = css_path.read_text(encoding="utf-8")

    # v2 テーマのように同じフォルダの CSS を @import している場合は、その中身を先に展開する
    def imp(m):
        ref = m.group(1)
        if ref.startswith(("http:", "https:")):
            return m.group(0)
        return inline_css((css_path.parent / ref).resolve())

    css = re.sub(r'@import url\("([^"]+)"\);', imp, css)
    # 展開した CSS の中の Google Fonts の @import は、先頭に置かないと無視されるので先頭へ寄せる
    fonts = re.findall(r'@import url\("https:[^"]+"\);', css)
    if fonts:
        css = "\n".join(dict.fromkeys(fonts)) + "\n" + re.sub(r'@import url\("https:[^"]+"\);', "", css)

    def repl(m):
        ref = m.group(1).strip("'\"")
        if ref.startswith(("http:", "https:", "data:")):
            return m.group(0)
        return f"url({data_uri((css_path.parent / ref).resolve())})"

    return re.sub(r"url\(([^)]+)\)", repl, css)


def bundle(html: Path, out: Path):
    src = strip_memo(html.read_text(encoding="utf-8"), html)
    src = re.sub(r'<script[^>]*board-link\.js[^>]*></script>\n?', "", src)  # 「ボードで開く」は人に渡す HTML に入れない
    src = localize(src, embed=True)

    def link_repl(m):
        href = m.group(1)
        if href.startswith(("http:", "https:")):
            return m.group(0)
        return "<style>\n" + inline_css((html.parent / href).resolve()) + "\n</style>"

    src = re.sub(r'<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>', link_repl, src)

    def img_repl(m):
        ref = m.group(2)
        if ref.startswith(("http:", "https:", "data:")):
            return m.group(0)
        return f'{m.group(1)}"{data_uri((html.parent / ref).resolve())}"'

    src = re.sub(r'(<img[^>]*\ssrc=)"([^"]+)"', img_repl, src)
    src = re.sub(r'(<image[^>]*\shref=)"([^"]+)"', img_repl, src)  # SVG 内のロゴ画像
    out.write_text(src, encoding="utf-8")
    print(out)


def main():
    args = sys.argv[1:]
    if len(args) < 2 or args[0] not in ("new", "check", "pdf", "png", "bundle", "merge"):
        sys.exit(__doc__)
    mode = args.pop(0)
    if mode == "new":
        client = opt(args, "--client", "〇〇")
        title = opt(args, "--title", "タイトル")
        layout = opt(args, "--layout", "cover")
        theme = opt(args, "--theme", "")
        new(Path(args[0]), client, title, layout, theme)
    elif mode == "check":
        client = flag(args, "--client")
        sys.exit(1 if check(Path(args[0]), client) else 0)
    elif mode == "pdf":
        keep = flag(args, "--keep")
        draft = flag(args, "--draft")
        html = Path(args[0])
        stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M")
        out = Path(args[1]) if len(args) > 1 else html.with_name(f"{html.stem}_{stamp}.pdf")
        if base_name(out.stem) != base_name(html.stem):
            sys.exit(f"PDF の名前が HTML と一致しません（日付を除いて比較）\n  HTML: {html.name}\n  PDF : {out.name}\n"
                     "名前を変えたいときは HTML のファイル名を変えてから PDF 化してください")
        to_pdf(html, out, keep, draft)
    elif mode == "png":
        res = int(opt(args, "--r", "60"))
        to_png(Path(args[0]), args[1] if len(args) > 1 else "1", res)
    elif mode == "bundle":
        html = Path(args[0])
        bundle(html, Path(args[1]) if len(args) > 1 else html.with_name(html.stem + "_単体.html"))
    else:
        merge(Path(args[0]), [Path(a) for a in args[1:]])


if __name__ == "__main__":
    main()
