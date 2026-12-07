import { openDocument, serialize } from './document.js';

const objects = {
  text: '<div class="sc-block"><h3>見出し</h3><p>ここに本文を入れます。</p></div>',
  list: '<ul class="sc-block"><li>項目1</li><li>項目2</li><li>項目3</li></ul>',
  columns: '<div class="sc-columns"><div class="sc-box"><h3>項目A</h3><p>説明</p></div><div class="sc-box"><h3>項目B</h3><p>説明</p></div></div>',
  metric: '<div class="sc-box"><p>指標名</p><strong class="sc-metric">—</strong><p>単位と集計期間</p></div>',
  flow: '<ol class="sc-flow"><li class="sc-box">手順1</li><li class="sc-box">手順2</li><li class="sc-box">手順3</li></ol>',
  table: '<table class="sc-table"><caption>比較項目</caption><thead><tr><th scope="col">項目</th><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><th scope="row">条件</th><td>—</td><td>—</td></tr></tbody></table>',
  chart: '<figure class="sc-chart"><figcaption>指標名（単位）</figcaption><label>A <meter min="0" max="100" value="60">60</meter> 60</label><label>B <meter min="0" max="100" value="35">35</meter> 35</label></figure>',
  image: '<figure class="sc-block"><div class="sc-image">画像の配置</div><figcaption>画像の説明・出典</figcaption></figure>',
  quote: '<blockquote class="sc-quote"><p>引用文</p><cite>出典</cite></blockquote>',
  note: '<p class="sc-note">注記・出典</p>',
};

const componentCss = `
.sc-block,.sc-box,.sc-columns,.sc-flow,.sc-table,.sc-chart,.sc-quote,.sc-note{margin-block:0 var(--sc-space,18px)}
.sc-columns,.sc-flow{display:grid;gap:var(--sc-space,18px);grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}
.sc-box,.sc-image{padding:var(--sc-space,18px);border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:var(--sc-radius,8px)}
.sc-box h3,.sc-box p,.sc-block h3,.sc-block p{margin-block:0 .4em}
.sc-metric{font-size:2.6em;color:var(--sc-accent,#5636ad)}
.sc-flow{list-style-position:inside;padding:0}
.sc-table{width:100%;border-collapse:collapse;text-align:left}
.sc-table caption,.sc-chart figcaption{font-weight:650;text-align:left}
.sc-table :is(th,td){border-bottom:1px solid color-mix(in srgb,currentColor 20%,transparent);padding:.45em}
.sc-chart label{display:grid;grid-template-columns:3em minmax(0,1fr) 4em;gap:.75em;align-items:center}
.sc-chart meter{width:100%;height:1em;accent-color:var(--sc-accent,#5636ad)}
.sc-chart meter::-webkit-meter-optimum-value{background:var(--sc-accent,#5636ad)}
.sc-img{display:block;max-width:100%;max-height:440px;object-fit:contain}
.sc-image{display:grid;place-items:center;aspect-ratio:16/9}
.sc-quote{border-inline-start:.18em solid var(--sc-accent,#5636ad);padding-inline-start:1em}
.sc-note,.sc-block figcaption,.sc-quote cite{font-size:.75em}
`;

function addComponentStyles(document) {
  if (document.head.querySelector('style[data-slide-craft-components]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-slide-craft-components', '');
  style.textContent = componentCss.trim();
  document.head.append(style);
}

export function starterTemplate() {
  const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>スライドテンプレート</title>
<style>
body{margin:0}
.slide{box-sizing:border-box;width:1280px;height:720px;padding:64px;background:#fff;color:#211d33;font:20px/1.45 system-ui,sans-serif}
.ttl,.big,.st{font-weight:750;line-height:1.2;font-size:42px}
.lead{margin-top:var(--sc-space,18px);font-size:26px}
.body{margin-top:var(--sc-space,26px)}
.slide.cover,.slide.section{display:flex;flex-direction:column;justify-content:center}
.slide.cover .big,.slide.section .st{font-size:calc(var(--sc-heading-size,42px) * 1.65)}
.slide.cover::before,.slide.section::before{content:"";display:block;width:80px;height:6px;margin-bottom:26px;background:var(--sc-accent,#5636ad)}
.sample-split{display:grid;grid-template-columns:1fr 1fr;gap:var(--sc-space,26px);align-items:start}
.sample-image{min-height:180px;max-height:278px;aspect-ratio:auto;background:color-mix(in srgb,var(--sc-accent,#5636ad) 8%,transparent);color:var(--sc-accent,#5636ad)}
.sample-image svg{width:42%;height:auto;max-height:180px}
</style>
</head>
<body><main class="deck">
<section class="slide cover" data-storyboard-layout="表紙">
  <div class="big">調査結果の共有</div>
  <div class="lead">2026年度の振り返りと次の方針</div>
</section>
<section class="slide section" data-storyboard-layout="章扉">
  <div class="st">調査から見えたこと</div>
  <div class="lead">結果と次のアクション</div>
</section>
<section class="slide" data-storyboard-layout="本文" data-storyboard-repeat>
  <div class="ttl">概要を1ページで伝える</div>
  <div class="lead">主張を先に置き、背景と根拠を短く添える。</div>
  <div class="body">
    <div data-storyboard-example>
      <div class="sc-block"><h3>取り組みの背景</h3><p>利用状況を調べ、優先して見直す項目を整理した。</p></div>
      <ul class="sc-block"><li>対象となる利用場面を確認する</li><li>結果をもとに次の検証条件を決める</li></ul>
      <blockquote class="sc-quote"><p>「探すまでの手順を減らしたい」</p><cite>インタビューの記載例</cite></blockquote>
    </div>
    <div class="sb-ph"></div>
  </div>
</section>
<section class="slide" data-storyboard-layout="比較表">
  <div class="ttl">候補を同じ観点で比べる</div>
  <div class="lead">準備のしやすさと確認できる範囲で比較する。</div>
  <div class="body">
    <div class="sc-columns">
      <div class="sc-box"><h3>案A</h3><p>短い期間で試す</p></div>
      <div class="sc-box"><h3>案B</h3><p>対象を広げて調べる</p></div>
    </div>
    <table class="sc-table"><caption>候補案の比較</caption>
      <thead><tr><th scope="col">観点</th><th scope="col">案A</th><th scope="col">案B</th></tr></thead>
      <tbody><tr><th scope="row">対象</th><td>1チーム</td><td>3チーム</td></tr>
      <tr><th scope="row">検証期間</th><td>2週間</td><td>1か月</td></tr></tbody>
    </table>
    <p class="sc-note">注記　数値はレイアウトを示すための例</p>
  </div>
</section>
<section class="slide" data-storyboard-layout="指標・グラフ">
  <div class="ttl">変化を数値で示す</div>
  <div class="lead">同じ単位と集計条件で比較する。</div>
  <div class="body sample-split">
    <div class="sc-box"><p>直近の回答率</p><strong class="sc-metric">72%</strong><p>対象100件のうち72件</p></div>
    <figure class="sc-chart"><figcaption>期間ごとの回答率（%）</figcaption>
      <label>4月 <meter min="0" max="100" value="48">48</meter> 48</label>
      <label>5月 <meter min="0" max="100" value="60">60</meter> 60</label>
      <label>6月 <meter min="0" max="100" value="72">72</meter> 72</label>
      <p class="sc-note">出典　見本データ</p>
    </figure>
  </div>
</section>
<section class="slide" data-storyboard-layout="手順・画像">
  <div class="ttl">進め方を図と手順で示す</div>
  <div class="lead">準備から結果の共有まで、順番が分かるようにする。</div>
  <div class="body">
    <ol class="sc-flow"><li class="sc-box">対象を決める</li><li class="sc-box">結果を記録する</li><li class="sc-box">知見を共有する</li></ol>
    <figure class="sc-block">
      <div class="sc-image sample-image">
        <svg viewBox="0 0 350 120" role="img" aria-label="3工程を結ぶ模式図" xmlns="http://www.w3.org/2000/svg">
          <path d="M100 60h45m60 0h45" fill="none" stroke="currentColor" stroke-width="4"/>
          <rect x="36" y="30" width="64" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="4"/>
          <rect x="144" y="30" width="64" height="60" rx="8" fill="currentColor"/>
          <rect x="252" y="30" width="64" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="4"/>
        </svg>
      </div>
      <figcaption>図1　工程を示すイラストの例</figcaption>
    </figure>
  </div>
</section>
</main></body>
</html>`;
  const { document } = openDocument(html);
  addComponentStyles(document);
  return serialize(document);
}

export function insertTemplatePart(document, slide, kind, image) {
  if (!Object.hasOwn(objects, kind)) return;
  addComponentStyles(document);
  const body = slide.querySelector('.body') ?? slide;
  const fragment = document.createRange().createContextualFragment(objects[kind]);
  if (kind === 'image' && image) {
    const element = document.createElement('img');
    element.src = image.url;
    element.alt = image.name;
    element.className = 'sc-img';
    fragment.querySelector('.sc-image').replaceWith(element);
  }
  body.append(fragment);
}
