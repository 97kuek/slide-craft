#!/usr/bin/env python3
"""スライド HTML の雛形作成・チェック・書き出し（neoAI と研究ゼミの両テーマ）。

  python3 scripts/build.py new    <slides.html> --theme neoai|lab-seminar [--title タイトル] [--client 会社名（neoAI。敬称は自動）] [--layout cover|title] [--lab 研究室名（研究ゼミ）]
  python3 scripts/build.py check  <slides.html> [--client]
  python3 scripts/build.py pdf    <slides.html> [out.pdf] [--keep] [--draft]
  python3 scripts/build.py png    <slides.html|.pdf> [ページ 例: 3,5-6 / all] [--r 60]
  python3 scripts/build.py img    <slides.html>
  python3 scripts/build.py bundle <slides.html> [out.html]
  python3 scripts/build.py merge  <out.pdf> <in1.pdf> <in2.pdf> ...

new    : アプリ（127.0.0.1:47615）の共通 CSS を指す雛形を作る
check  : はみ出し（フッター・右端・セル内）と表記（neoAI、中黒の列挙、先方版に社内用語）をテキストで報告する
         作り方のルールのうち機械で判定できるもの（メッセージ2行以内、本文16px以上、テーマの3色以外の色、文字サイズの種類、
         1ページに画像2枚以上、タイトルの句読点、資料の <style> による共通部品の上書き、仮の中身の残り）も見る
         指摘があれば終了コード 1（中黒の列挙と仮の中身は参考なので 0）
         パスに「提出用」を含むか --client のとき先方版として社内用語も見る。社内メモ（.memo、「社内メモ」の文言）は常に指摘する
         環境変数 SLIDE_CRAFT_CLIENT_NAMES に社名リスト（JSON）を指定すると、他のお客様の社名も指摘する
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
         仮の画像（data-ph）が残っていても止まる（--draft で通す）
png    : 見た目の確認用に指定ページだけ低解像度の PNG にする（一時フォルダに出力）。all で全ページ
img    : 画像を HTML に埋め込む（ボードは data: の画像しか出さないため）。HTML を書き換える
         <img src="ph:説明" width="800" height="450"> は、縦横比どおりに説明を書いた仮の画像にし、data-ph="説明" を残す
         相対パスの画像は HTML のフォルダ、スキルの themes、アプリのテーマの順に探して data: にする。見つからない画像は一覧で出す
bundle : 共通 CSS と画像を埋め込んだ単体 HTML を作る（メール・Slack で HTML を渡すとき用）。社内メモは pdf と同じく取り除く
         ph: は仮の画像にし、HTML のコメントは消す。見つからない画像は一覧で出す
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

SKILL = Path(__file__).resolve().parents[1]
APP = Path(os.environ.get("SLIDE_CRAFT_APP", Path.home() / ".local/share/slide-craft/runtime/dist"))  # アプリが配る CSS とフォント
SERVER = "http://127.0.0.1:47615"
THEMES = {"neoai": "neoai-slide-v2.css", "lab-seminar": "lab-seminar-v2.css"}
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

TEMPLATE = """<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="storyboard-template" content="{theme}">
<title>{title}</title>
<link rel="stylesheet" href="{css}">
{base}<style>
/* この資料だけの追加スタイル。クラスは deck- で始める */
</style>
</head>
<body>
<div class="deck"{deck_attr}>
{first}
<section class="slide"><div class="ttl">タイトル</div><div class="lead">このページで言いたいことを1文で</div><div class="body"><div class="sb-ph">何で裏付けるか（図表の形と軸）</div></div><div class="foot"></div></section>
</div>
</body>
</html>
"""
COVER = '<section class="slide cover"><div class="ct"><div class="to">{client} 御中</div><div class="big">{title}</div><div class="dt">{date}</div></div></section>'
TITLE = ('<section class="slide title-slide"><div class="tt"><div class="to">{client} 御中</div>'
         '<div class="tm">{title}</div><div class="td">{date}</div></div><div class="foot"></div></section>')
LAB_COVER = ('<section class="slide cover"><div class="ct"><div class="to">{lab}</div><div class="big">{title}</div>'
             '<div class="dt">【仮】発表日　発表者名</div></div><div class="foot"></div></section>')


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


def new(out: Path, client: str, title: str, layout: str, theme: str, lab: str):
    if theme not in THEMES:
        sys.exit(f"--theme は {' か '.join(THEMES)} を指定してください")
    client = re.sub(r"(様|御中)$", "", client)  # 敬称は雛形が付ける
    if out.exists():
        sys.exit(f"既にあります: {out}")
    out.parent.mkdir(parents=True, exist_ok=True)
    esc = htmllib.escape
    date = datetime.date.today().strftime("%Y/%m/%d")
    if theme == "lab-seminar":
        base, first = f'<style>:root{{--foot-text:"© {esc(lab)}"}}</style>\n', LAB_COVER.format(lab=esc(lab), title=esc(title))
    else:
        base, first = "", (TITLE if layout == "title" else COVER).format(client=esc(client), title=esc(title), date=date)
    out.write_text(TEMPLATE.format(theme=theme, title=esc(title), css=f"{SERVER}/slide-kit/{theme}/theme/{THEMES[theme]}", base=base,
                                   first=first, deck_attr=' data-color-ok=""' if theme == "lab-seminar" else ""), encoding="utf-8")
    print(out)


def theme_of(src: str) -> str:
    """meta の storyboard-template か、共通 CSS の名前からテーマを決める（どちらもなければ neoai）。"""
    return "lab-seminar" if re.search(r'content="lab-seminar"|lab-seminar(?:-v2)?\.css', src) else "neoai"


# ---------- check ----------

CHECK_JS = r"""<script>
window.addEventListener('load', async () => {
  await document.fonts.ready;
  const out = [], sizes = new Map();
  document.querySelectorAll('.slide:not(.memo-page)').forEach((s, i) => {  // メモページは PDF に出ないので対象外
    const sr = s.getBoundingClientRect(), issues = [];
    const ttl = s.querySelector('.ttl');
    const title = ((ttl && ttl.innerText) || s.innerText.trim().split('\n')[0] || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const foot = s.querySelector('.foot');
    const limit = foot ? foot.getBoundingClientRect().top : sr.bottom;
    const name = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    const lead = s.querySelector('.lead'), body = s.querySelector('.body');
    if (getComputedStyle(s).position !== 'relative' && getComputedStyle(s).position !== 'absolute') issues.push('THEME_MISSING');
    if (lead) {
      const ls = getComputedStyle(lead), lh = parseFloat(ls.lineHeight) || parseFloat(ls.fontSize) * 1.45;
      const lines = Math.round((lead.clientHeight - parseFloat(ls.paddingTop) - parseFloat(ls.paddingBottom)) / lh);
      if (lines > 2) issues.push(`メッセージが ${lines} 行（2行以内に絞るかページを分ける）`);
    }
    if (lead && body) {
      // 共通CSSは本文をメッセージの箱の下端から 18px 以上離す。style で top を指定してそれより詰まったら指摘する
      const d = lead.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
      if (d > 1) issues.push(`メッセージが本文に ${Math.round(d)}px 重なる（メッセージを短く）`);
      else if (d > -17) issues.push(`メッセージと本文の間が ${Math.round(-d)}px しかない（本文の style の top を外す）`);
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
    if (mb > 1) issues.push(`下に ${Math.round(mb)}px はみ出し（${name(wb)}「${(wb.innerText ?? wb.textContent).trim().slice(0, 20)}」）`);
    if (mr > 1) issues.push(`右に ${Math.round(mr)}px はみ出し（${name(wr)}）`);
    s.querySelectorAll('td,th,.node,.bar,.lab,.txt').forEach(el => {
      if (el.scrollWidth - el.clientWidth > 2) issues.push(`${name(el)} の中で文字があふれ「${(el.innerText ?? el.textContent).trim().slice(0, 20)}」`);
    });
    // 本文の文字の大きさ（図・ガント・ロゴ一覧などは対象外。行数の多い表 .t-sm とスケジュール表は 15px まで可）
    let small = null;
    s.querySelectorAll('*').forEach(el => {
      if (el.closest('svg, math, .gantt, .wg, .foot, .memo, .chip, .dg, .apps, .zl, .ph-img, .tag, .terms, .cite')) return;
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
      const fs = parseFloat(getComputedStyle(el).fontSize), min = el.closest('table.t-sm, .chv, .small-ok') ? 15 : 16;
      if (fs < min && (!small || fs < small.fs)) small = {fs, t: (el.innerText ?? el.textContent).trim().slice(0, 20)};
    });
    // 色はテーマの3色まで（黒・グレー・アクセント1色）。画像とロゴ、data-color-ok を付けた要素は対象外（.deck に付けたものは数えない）
    const rgb = c => {
      const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
      return !m || (m[4] !== undefined && +m[4] < 0.15) ? null : [+m[1], +m[2], +m[3]];
    };
    const LAB = document.documentElement.dataset.checkTheme === 'lab-seminar';
    const accent = rgb((() => { const p = document.createElement('i'); p.style.color = 'var(--ac)'; s.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })());
    const odd = c => {
      const v = rgb(c);
      if (!v) return false;
      const [r, g, b] = v.map(x => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
      if (LAB) return d > 0.03 && !(accent && v.every((x, k) => Math.abs(x - accent[k]) < 3));  // 薄い水色や青みの灰色も数える
      if (d < 0.08 || l > 0.96 || l < 0.06) return false;
      const h = ((mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360;
      return h < 225 || h > 295;
    };
    const odds = new Map();
    s.querySelectorAll('*').forEach(el => {
      if (el.closest('img, .foot, .logo, .logos, .apps, .code, .sb-ph, .slide [data-color-ok], defs')) return;
      const cs = getComputedStyle(el), props = [], svg = el instanceof SVGElement;
      if ([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !svg) props.push(cs.color);
      if (!svg) props.push(cs.backgroundColor);
      if (!svg) for (const e of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(cs[`border${e}Width`]) && cs[`border${e}Style`] !== 'none') props.push(cs[`border${e}Color`]);
      if (svg && !['svg', 'g'].includes(el.localName)) props.push(cs.fill, cs.stroke);
      for (const c of props) if (odd(c) && !odds.has(c)) odds.set(c, name(el));
    });
    // 斜めの矢印（矢印は水平か垂直に引く）
    const slant = [...s.querySelectorAll('line[marker-end], line[marker-start]')].filter(l => {
      const v = k => +l.getAttribute(k) || 0;
      return Math.abs(v('x1') - v('x2')) > 2 && Math.abs(v('y1') - v('y2')) > 2;
    }).length;
    if (slant) issues.push(`斜めの矢印が ${slant} 本（水平か垂直に引き、分岐は直角に折る）`);
    if (odds.size) issues.push(`3色以外の色：${[...odds].slice(0, 4).map(([c, e]) => `${c}（${e}）`).join('、')}`);
    // 文字サイズの種類（表紙、章扉、フッター、数式の中は数えない）
    if (!s.matches('.cover, .title-slide, .section')) s.querySelectorAll('*').forEach(el => {
      if (el.closest('.foot, math, .memo, .sb-ph, .small-ok') || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (!sizes.has(fs)) sizes.set(fs, `p${i + 1}「${el.textContent.trim().slice(0, 12)}」`);
    });
    // スクリーンショットは1ページ1枚（ロゴやアイコンと、data-shots-ok を付けた工程図の中の画像は数えない）
    const shots = [...s.querySelectorAll('.body img')].filter(im => !im.closest('[data-shots-ok]') && (im.hasAttribute('data-ph') || !/\/logos?\/|\.svg(\?|$)|^data:image\/svg/.test(im.getAttribute('src') || '')) && im.getBoundingClientRect().width > 160);
    if (shots.length > 1) issues.push(`画像が ${shots.length} 枚（スクリーンショットは1ページ1枚）`);
    if (small) issues.push(`本文の文字が小さい ${small.fs}px「${small.t}」（本文は16px以上、行数の多い表は15px以上）`);
    out.push({n: i + 1, title, issues});
  });
  const pre = document.createElement('pre');
  pre.id = '__slidecheck';
  pre.textContent = JSON.stringify({slides: out, sizes: [...sizes].sort((a, b) => b[0] - a[0])});
  document.body.appendChild(pre);
});
</script>"""

INTERNAL_WORDS = [r"エピック", r"\d*XL\b", r"社内", r"見解", r"工数", r"class=\"memo\"", r"TODO", r"要確認"]


MEMO_PAGE_RE = re.compile(r'<section\b[^>]*class="[^"]*\bmemo-page\b[^"]*"[^>]*>.*?</section>', re.S)
CLIENTS_JSON = os.environ.get("SLIDE_CRAFT_CLIENT_NAMES")  # {"clients":[{"name":…,"aliases":[…],"owners":[案件フォルダ]}]}
MEMO_RE = re.compile(r'<(div|p|span)\b[^>]*class="[^"]*\bmemo\b[^"]*"[^>]*>.*?</\1>', re.S)


LAYOUT_RE = re.compile(r"<template data-slide-craft-page-layout[^>]*>.*?</template>", re.S)  # アプリが置くページの型。中身ではない
NOTES_RE = re.compile(r'<template class="sb-notes">.*?</template>', re.S)


def is_internal(html: Path) -> bool:
    return "社内" in html.stem


def load_clients():
    if not CLIENTS_JSON:  # 指定がなければ検査しない
        return []
    try:
        return json.loads(Path(CLIENTS_JSON).expanduser().read_text(encoding="utf-8"))["clients"]
    except Exception:
        print(f"注意：社名リストを読めません（{CLIENTS_JSON}）")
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
        own = any(o in path for o in c.get("owners", [])) or any(w in stem for w in words)
        if own or any(w in allow for w in words):
            continue
        found = sorted({w for w in words if re.search(r"(?<![A-Za-z])" + re.escape(w) + r"(?![A-Za-z])", txt)})
        if found:
            hits.append(f"{c['name']}（{'、'.join(found)}）")
    return hits


def strip_memo(src: str, html: Path) -> str:
    """社内メモ（メモページと .memo）を取り除く。先方に出る PDF と単体 HTML には社内メモを一切載せない（必須）。
    他のお客様の社名が本文にあれば止める（社内版は警告だけ）。"""
    src, notes = NOTES_RE.subn("", LAYOUT_RE.sub("", src))
    src = re.sub(r'\sdata-sb-note="[^"]*"', "", src)
    if notes:
        print(f"ボードのコメントがある {notes} ページから、コメントを除いて出力します")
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
    """手元の保存用サーバ（127.0.0.1:47615）が配る /slide-kit や /fonts を、アプリのフォルダのファイルに読み替える。"""
    rel = path.split("?")[0].lstrip("/")
    if (APP / rel).is_file():
        return APP / rel
    sys.exit(f"共通 CSS を手元で見つけられません：{APP / rel}（Slide Craft アプリを入れるか、SLIDE_CRAFT_APP で場所を指定する）")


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
        # フォントは file:// だと Chrome が読み込まず、別の書体で測って印刷してしまうので、必ず埋め込む
        return f"url({data_uri(f) if embed or f.suffix == '.woff2' else f.as_uri()})"

    return re.sub(r"url\(([^)]+)\)", repl, css)


def localize(src: str, embed: bool = False) -> str:
    """ボード用のサーバを指す共通 CSS を、ヘッドレスの Chrome でも読めるよう手元のファイルから埋め込む。
    file:// のページからはサーバの CSS を読めない（同じ配信元に限っている）ため、check と pdf が素の見た目で測ってしまうのを防ぐ。
    ph: の仮の画像（build.py img をまだ実行していないもの）も、ここで仮の画像にする。"""
    src = placeholders(src)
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
    for block in re.findall(r"<style(?![^>]*data-slide-craft-base)[^>]*>(.*?)</style>", src, re.S):
        block = re.sub(r"/\*.*?\*/", "", block, flags=re.S)
        for sel in re.findall(r"([^{}@]+)\{[^{}]*\}", block):
            for one in sel.split(","):
                classes = re.findall(r"\.([A-Za-z][\w-]*)", one)
                if classes and not any(c.startswith(("deck-", "seg-")) for c in classes):
                    hits += [c for c in classes if c in common]
    return sorted(set(hits))


def text_of(src: str) -> str:
    src = re.sub(r"<(style|script|template)[^>]*>.*?</\1>", " ", src, flags=re.S)
    src = re.sub(r"<!--.*?-->", " ", src, flags=re.S)
    return htmllib.unescape(re.sub(r"<[^>]+>", " ", src))


def lint(src: str, client: bool, base: Path = None):
    src = LAYOUT_RE.sub("", src)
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
    if bad_titles and theme_of(src) == "neoai":
        warns.append(f"タイトルに句読点：{'／'.join(bad_titles[:3])}（タイトルは句読点を使わない）")
    over = deck_style_overrides(src, base)
    if over:
        warns.append(f"資料の <style> が共通の部品を上書き：.{'、.'.join(over[:6])}（資料用のクラスは deck- を付ける）")
    ph = len(re.findall(r'class="[^"]*\bsb-ph\b', body))
    if ph:
        warns.append(f"仮の中身（.sb-ph）が {ph} か所に残っている（骨子のうちは問題なし。PDF化では止まる）")
    phs = len(PH_IMG_RE.findall(body))
    if phs:
        raw = len(re.findall(r'<img\b[^>]*\ssrc="ph:', body))
        warns.append(f"仮の画像（data-ph）が {phs} 枚に残っている（骨子のうちは問題なし。PDF化では止まる）"
                     + (f"。うち {raw} 枚は未変換：build.py img を実行する（ボードでは ph: の画像が出ない）" if raw else ""))
    kari = TEMP_RE.findall(text_of(MEMO_RE.sub("", body)))
    if kari:
        warns.append(f"仮置きが {len(kari)} か所（参考）：{'、'.join(sorted(set(kari)))}（渡すときのメモに場所を並べる）")
    notes = len(re.findall(r'<p data-note="', src))
    if notes:
        warns.append(f"ボードのコメントが {notes} 件残っている（参考）：storyboard.py dump で読む")
    if base:
        lost = missing_images(src, base)
        if lost:
            warns.append(f"見つからない画像 {len(lost)} 件（参考）：{'、'.join(lost[:5])}")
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
    page = re.sub(r"<html\b", f'<html data-check-theme="{theme_of(src)}"', localize(src), count=1)
    tmp.write_text(page.replace("</body>", CHECK_JS + "\n</body>"), encoding="utf-8")
    try:
        dom = chrome("--dump-dom", tmp.resolve().as_uri(), capture=True)
    finally:
        tmp.unlink(missing_ok=True)
    m = re.search(r'<pre id="__slidecheck">(.*?)</pre>', dom, re.S)
    if not m:
        sys.exit("チェック結果を取得できませんでした")
    result = json.loads(htmllib.unescape(m.group(1)))
    slides, sizes = result["slides"], result["sizes"]
    if any("THEME_MISSING" in s["issues"] for s in slides):
        sys.exit("共通 CSS が読み込めていないため、レイアウトを測れません（<link> の href を確かめる）")
    bad = [s for s in slides if s["issues"]]
    print(f"{len(slides)} 枚{'（先方版として確認）' if client else ''}：レイアウト {'問題なし' if not bad else f'{len(bad)} 枚に指摘'}")
    for s in bad:
        for i in s["issues"]:
            print(f"  p{s['n']} {s['title']}：{i}")
    warns = lint(src, client, html.parent)
    if len(sizes) > 3:
        lab = theme_of(src) == "lab-seminar"
        warns.append(("" if lab else "参考：") + f"文字サイズが {len(sizes)} 種類（3種類までにそろえる）：" + "、".join(f"{v:g}px {w}" for v, w in sizes))
    for w in warns:
        print("  " + w)
    for o in other_clients(src, html):
        print(f"  他のお客様の社名：{o}" + ("（社内版）" if is_internal(html) else "（先方版では PDF 化で止まる。意図した事例なら allow-names）"))
    return bool(bad) or any(not w.startswith(("中黒の列挙", "仮の中身", "仮の画像", "仮置き", "見つからない画像", "ボードのコメント", "参考")) for w in warns)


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
    if not allow_ph and PH_IMG_RE.search(src):
        sys.exit("仮の画像（ph: / data-ph）が残っているため PDF にしません。骨子のまま出すときは --draft を付ける")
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
    if spec == "all":  # 全ページ（pdftoppm は最後のページを超えた指定を最後のページで止める）
        yield 1, 9999
        return
    for part in spec.split(","):
        a, _, b = part.partition("-")
        yield int(a), int(b or a)


def to_png(src: Path, pages: str, res: int):
    if not shutil.which("pdftoppm"):
        sys.exit("pdftoppm が見つかりません（brew install poppler）")
    d = Path(tempfile.mkdtemp(prefix="slidepng_"))
    pdf = src
    if src.suffix.lower() != ".pdf":
        pdf = d / "slides.pdf"
        # 仮の画像とサーバの共通 CSS を、PDF と同じように手元で読める形にしてから印刷する
        tmp = src.with_name(f".png-tmp-{os.getpid()}-{src.name}")
        try:
            tmp.write_text(localize(src.read_text(encoding="utf-8")), encoding="utf-8")
            chrome("--no-pdf-header-footer", f"--print-to-pdf={pdf}", tmp.resolve().as_uri())
        finally:
            tmp.unlink(missing_ok=True)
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
    src = re.sub(r"<!--(?!\s*\[)[\s\S]*?-->", "", src)  # 説明のコメント（部品の見本から写したものなど）は渡す HTML に入れない
    missing = set()
    src = inline_images(src, html.parent, missing)
    out.write_text(src, encoding="utf-8")
    print(out)
    report_missing(missing)


# ---------- img ----------

PH_IMG_RE = re.compile(r'<img\b[^>]*(?:\sdata-ph="|\ssrc="ph:)[^>]*>')
TEMP_RE = re.compile(r"【仮】|【要確認】|(?<![A-Za-z])(?:AA|BB|CC)(?![A-Za-z])")
IMG_ATTR_RE = re.compile(r'(<img\b[^>]*?\ssrc=|<image\b[^>]*?\shref=)"([^"]+)"')


def placeholder(label: str, width, height) -> str:
    """仮の画像（src="ph:説明"）。縦横比は img の width・height のまま、説明を真ん中に書いた SVG を作る"""
    w, h = int(width or 1200), int(height or 800)
    size = max(12, min(w, h) // 14)
    per_line = max(4, int(w * 0.85 // size))  # 全角の字数で折り返す
    lines = [label[i:i + per_line] for i in range(0, len(label), per_line)][:4] or [""]
    start = h / 2 - (len(lines) - 1) * size * 0.65
    text = "".join('<tspan x="50%%" y="%.1f">%s</tspan>' % (start + i * size * 1.3, htmllib.escape(line))
                   for i, line in enumerate(lines))
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d">'
        '<defs><pattern id="s" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
        '<rect width="12" height="24" fill="#f3f3f3"/><rect x="12" width="12" height="24" fill="#e9e9e9"/></pattern></defs>'
        '<rect width="100%%" height="100%%" fill="url(#s)"/>'
        '<rect x="1" y="1" width="%d" height="%d" fill="none" stroke="#b4b4b4" stroke-dasharray="8 6" stroke-width="2"/>'
        '<text text-anchor="middle" dominant-baseline="middle" font-family="Noto Sans JP, sans-serif" '
        'font-size="%d" fill="#5d5d5d">%s</text></svg>'
    ) % (w, h, w, h, w - 2, h - 2, size, text)
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode()


def placeholders(src: str) -> str:
    """src="ph:説明" の img と、data-ph="説明" の付いた img を、説明を書いた仮の画像にする。
    説明は data-ph に残す（何の画像を入れるかが後から分かり、check と pdf が数えられるように）。"""
    def one(m):
        tag = m.group(0)
        raw = re.search(r'\ssrc="ph:([^"]*)"', tag)
        label = htmllib.unescape(raw.group(1) if raw else re.search(r'\sdata-ph="([^"]*)"', tag).group(1))
        width = (re.search(r'\swidth="(\d+)"', tag) or [None, None])[1]
        height = (re.search(r'\sheight="(\d+)"', tag) or [None, None])[1]
        tag = re.sub(r'\ssrc="[^"]*"', f' src="{placeholder(label, width, height)}"', tag, count=1)
        if " data-ph=" not in tag:
            tag = tag.replace("<img", f'<img data-ph="{htmllib.escape(label)}"', 1)
        return tag if " alt=" in tag else tag.replace("<img", f'<img alt="{htmllib.escape(label)}"', 1)

    return PH_IMG_RE.sub(one, src)


def find_image(ref: str, base: Path):
    """相対パスの画像を、HTML のフォルダ、スキルの themes、アプリのテーマの順に探す。"""
    rel = htmllib.unescape(ref.split("?")[0].split("#")[0])
    for root in (base, *(SKILL / "themes" / t for t in THEMES), *(APP / "slide-kit" / t / "theme" for t in THEMES)):
        f = (root / rel).resolve()
        if f.is_file():
            return f
    return None


def local_ref(ref: str) -> bool:
    return not re.match(r"^(https?:|data:|#|/|mailto:|ph:|file:)", ref) and not SERVER_RE.match(ref)


def missing_images(src: str, base: Path):
    return sorted({m.group(2) for m in IMG_ATTR_RE.finditer(src) if local_ref(m.group(2)) and not find_image(m.group(2), base)})


def inline_images(src: str, base: Path, missing: set) -> str:
    """ph: を仮の画像にし、相対パスの画像を data: にする。見つからない画像は missing に入れてそのまま残す。"""
    src = placeholders(src)

    def one(m):
        ref = m.group(2)
        if not local_ref(ref):
            return m.group(0)
        f = find_image(ref, base)
        if f is None:
            missing.add(ref)
            return m.group(0)
        return f'{m.group(1)}"{data_uri(f)}"'

    return IMG_ATTR_RE.sub(one, src)


def report_missing(missing: set):
    if missing:
        print("見つからない画像（src を「ph:説明」にして仮の画像にするか、画像を HTML と同じフォルダに置く）：")
        for m in sorted(missing):
            print("  - " + m)


def embed_images(html: Path):
    """画像を HTML に埋め込む（HTML を書き換える）。ボードは data: の画像しか出さないため。"""
    src = html.read_text(encoding="utf-8")
    missing = set()
    out = inline_images(src, html.parent, missing)
    ph = len(PH_IMG_RE.findall(out))
    if out != src:
        html.write_text(out, encoding="utf-8")
        print(f"画像を埋め込みました：{html}（仮の画像 {ph} 枚）。ボードを開いているときは再読み込みする")
    else:
        print(f"変更なし：{html}（仮の画像 {ph} 枚）")
    report_missing(missing)


def main():
    args = sys.argv[1:]
    if len(args) < 2 or args[0] not in ("new", "check", "pdf", "png", "img", "bundle", "merge"):
        sys.exit(__doc__)
    mode = args.pop(0)
    if mode == "new":
        client = opt(args, "--client", "〇〇")
        title = opt(args, "--title", "タイトル")
        layout = opt(args, "--layout", "cover")
        theme = opt(args, "--theme", "")
        lab = opt(args, "--lab", "〇〇研究室")
        new(Path(args[0]), client, title, layout, theme, lab)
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
    elif mode == "img":
        embed_images(Path(args[0]))
    elif mode == "bundle":
        html = Path(args[0])
        bundle(html, Path(args[1]) if len(args) > 1 else html.with_name(html.stem + "_単体.html"))
    else:
        merge(Path(args[0]), [Path(a) for a in args[1:]])


if __name__ == "__main__":
    main()
