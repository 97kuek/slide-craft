import { syncChart } from './chart-values.js';
import { openDocument, serialize } from './document.js';

// Mark only example copy for replacement when creating a real deck.
const example = (text, placeholder) => `<span data-storyboard-example-text="${placeholder}">${text}</span>`;
const number = value => `<strong><span data-sc-number data-storyboard-example-text="—">${value}</span><small aria-hidden="true" data-sc-unit>%</small></strong>`;
function barRow(label, value, placeholder) {
  return `<div class="sc-bar-row" data-sc-chart><span data-sc-label>${example(label, placeholder)}</span>
    <span class="sc-track"><meter min="0" max="100" value="0"></meter><span class="sc-pending">未集計</span></span>
    ${number(value)}</div>`;
}

const objects = {
  text: '<div class="sc-block"><h3>見出し</h3><p>ここに本文を入れます。</p></div>',
  list: '<ul class="sc-block"><li>項目1</li><li>項目2</li><li>項目3</li></ul>',
  columns: '<div class="sc-columns"><div class="sc-box"><h3>項目A</h3><p>説明</p></div><div class="sc-box"><h3>項目B</h3><p>説明</p></div></div>',
  metric: '<div class="sc-box"><p>指標名</p><strong class="sc-metric">—</strong><p>単位と集計期間</p></div>',
  flow: '<ol class="sc-flow"><li class="sc-box">手順1</li><li class="sc-box">手順2</li><li class="sc-box">手順3</li></ol>',
  table: '<table class="sc-table"><caption>比較項目</caption><thead><tr><th scope="col">項目</th><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><th scope="row">条件</th><td>—</td><td>—</td></tr></tbody></table>',
  chart: `<figure class="sc-chart"><figcaption>指標名（%）</figcaption>${barRow('A', '60', '項目A')}${barRow('B', '35', '項目B')}</figure>`,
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
.sc-bar-row{display:grid;grid-template-columns:minmax(3.6em,auto) minmax(0,1fr) 3.5em;gap:.6em;align-items:center;min-height:2.8em}
.sc-bar-row .sc-track{position:relative;display:grid;align-items:center}
.sc-bar-row meter{width:100%;height:1.35em;appearance:none}
.sc-bar-row meter::-webkit-meter-bar{background:color-mix(in srgb,currentColor 10%,transparent);border:0;border-radius:0}
.sc-bar-row meter::-webkit-meter-optimum-value{background:var(--sc-accent,#5636ad);border-radius:0}
.sc-bar-row meter::-moz-meter-bar{background:var(--sc-accent,#5636ad)}
.sc-pending{display:none}.sc-bar-row[data-sc-missing] meter{visibility:hidden}
.sc-bar-row[data-sc-missing] .sc-pending{display:grid;place-items:center;position:absolute;inset:0;border:1px dashed currentColor;font-size:.7em}
[data-sc-number]{font-variant-numeric:tabular-nums}[data-sc-missing] [data-sc-unit]{display:none}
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
<meta name="slide-craft-layout" content="variables-v1">
<!-- Slide Craft: UIで設定する値は --sc-slide-padding、--sc-space、--sc-heading-size、
     --sc-message-size、--sc-body-size、--sc-font、--sc-background、--sc-text-color、
     --sc-accent、--sc-radius から参照する。既存の設定用メタデータは保持する。
     UIで移動する部品は data-slide-craft-part="名前"、移動先は data-slide-craft-slot="名前" で指定する。 -->
<title>スライドテンプレート</title>
<style>
body{margin:0}
.slide{box-sizing:border-box;width:1280px;height:720px;padding:var(--sc-slide-padding,64px);padding-top:max(var(--sc-slide-padding,64px),var(--sc-content-top,0px));padding-bottom:max(var(--sc-slide-padding,64px),var(--sc-content-bottom,0px));background:var(--sc-background,#fff);color:var(--sc-text-color,#211d33);font:var(--sc-body-size,20px)/1.45 var(--sc-font,system-ui,sans-serif)}
.ttl,.big,.st{font-weight:750;line-height:1.2;font-size:var(--sc-heading-size,42px)}
.lead{margin-top:var(--sc-space,18px);font-size:var(--sc-message-size,26px)}
.body{margin-top:var(--sc-space,26px)}
.mock-page{
  --review-accent:var(--sc-accent,#5636ad);
  --review-muted:color-mix(in srgb,currentColor 68%,transparent);
  --review-rule:color-mix(in srgb,currentColor 19%,transparent);
  --mock-type:clamp(22px,calc(var(--sc-body-size,20px) * 1.36),32px);
  display:flex;flex-direction:column;gap:var(--sc-space,18px)
}
.mock-page .ttl,.mock-kicker{
  font-size:clamp(19px,calc(var(--sc-heading-size,42px) * .5),25px);
  font-weight:750;color:var(--review-accent)
}
.mock-page:not(.cover,.section) .lead{
  margin:7px 0 0;font-size:clamp(34px,calc(var(--sc-message-size,26px) * 1.52),47px);
  line-height:1.28;font-weight:750;letter-spacing:-.018em;text-wrap:balance
}
.mock-page .body{
  display:grid;align-content:center;flex:1 1 auto;gap:var(--sc-space,18px);
  margin:0;width:100%;min-height:0;font-size:var(--mock-type)
}
.mock-page .mock-note{margin:0;font-size:clamp(15px,calc(var(--mock-type) * .59),18px);color:var(--review-muted)}
.mock-page .sb-ph:empty{display:none}
.mock-page .sb-ph:not(:empty){font-size:.82em;color:var(--review-muted)}
.mock-title,.mock-chapter{justify-content:center;gap:calc(var(--sc-space,18px) * 1.25)}
.mock-title .big{
  max-width:18em;font-size:clamp(54px,calc(var(--sc-heading-size,42px) * 1.65),76px);
  letter-spacing:-.035em;line-height:1.15;text-wrap:balance
}
.mock-title .lead,.mock-chapter .lead{margin:0;color:var(--review-muted);font-size:var(--mock-type)}
.mock-title .mock-kicker{display:grid;gap:9px;justify-items:start}
.mock-title .mock-kicker::after{content:"";display:block;width:60px;height:3px;background:var(--review-accent)}
.mock-title-flow{
  display:grid;grid-template-columns:auto 2em auto 2em auto;align-items:center;justify-content:start;
  gap:.55em;margin-top:var(--sc-space,18px);padding-block-start:.6em;border-top:1px solid var(--review-rule);
  color:var(--review-accent);font-size:var(--mock-type);font-weight:750
}
.mock-title-flow span:nth-child(even){text-align:center;color:var(--review-muted)}
.mock-chapter .st{
  font-size:clamp(40px,calc(var(--sc-heading-size,42px) * 1.2),56px);
  letter-spacing:-.025em;text-wrap:balance
}
.mock-facts{
  display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  gap:calc(var(--sc-space,18px) * 2);margin:var(--sc-space,18px) 0 0
}
.mock-facts div{border-top:1px solid var(--review-rule);padding-block-start:.55em;font-size:var(--mock-type)}
.mock-facts dt{font-weight:650}
.mock-facts dd{
  margin:5px 0 0;font-size:calc(var(--mock-type) * 2.25);line-height:1.1;
  font-weight:750;font-variant-numeric:tabular-nums
}
.mock-facts div:first-child dd{color:var(--review-accent)}
.mock-fact-unit{font-size:.48em;margin-inline-start:.15em}
.mock-table{width:100%;table-layout:fixed;border-collapse:collapse;text-align:left;line-height:1.32;overflow-wrap:anywhere}
.mock-table caption{text-align:start;font-weight:750;margin-bottom:.55em}
.mock-table col:first-child{width:23%}
.mock-table col:nth-child(2){width:39%}
.mock-table :is(th,td){padding:.73em .62em;text-align:start;border-bottom:1px solid var(--review-rule)}
.mock-table th[scope=col]{border-top:1px solid currentColor;font-size:.81em;font-weight:650;color:var(--review-muted)}
.mock-table th[scope=row]{font-size:.95em;font-weight:750}
.mock-table td{font-size:.93em;vertical-align:top}
.mock-table .mock-preferred{color:var(--review-accent);font-weight:750}
.mock-time{display:grid;gap:.55em;margin:0}
.mock-time figcaption{font-weight:750}
.mock-time-bar{position:relative;min-height:clamp(106px,calc(var(--mock-type) * 5.15),165px);background:color-mix(in srgb,currentColor 9%,transparent)}
.mock-time-fill{display:block;width:var(--sc-fill);height:100%;position:absolute;background:var(--review-accent)}
.mock-time-legend{display:flex;align-items:baseline;justify-content:space-between}
.mock-time-legend strong{font-size:2.35em;color:var(--review-accent);line-height:1}
.mock-time-key{margin:0;font-size:.84em;color:var(--review-muted)}
.mock-page:has(.mock-table,.mock-chart,.mock-steps) .body{align-content:start;margin-top:clamp(16px,3vh,36px)}
.mock-table td:last-child{font-size:1.18em;font-weight:750}
.mock-page .mock-chart{grid-template-columns:minmax(0,.62fr) minmax(0,1.75fr);align-items:start;column-gap:1.4em}
.mock-chart :is(figure,p){margin:0}
.mock-chart figure{display:grid;gap:.55em;min-height:218px}
.mock-chart figcaption{font-weight:750}
.mock-stat{border-top:1px solid var(--review-rule);padding-top:.65em}
.mock-stat .sc-metric{display:block;font-size:1.15em;margin-block:.25em;line-height:1.25}
.mock-stat p{font-size:.86em}
.mock-bars{display:grid;gap:.4em}
.mock-bars .sc-bar-row{grid-template-columns:3.5em minmax(0,1fr) 4em;font-weight:700}
.mock-bars .sc-bar-row strong{font-size:1.35em;color:var(--review-accent)}
.mock-scale{display:flex;justify-content:space-between;color:var(--review-muted);font-size:.73em}
.mock-axis{display:grid;grid-template-columns:3.5em minmax(0,1fr) 4em;gap:.6em}
.mock-axis .mock-scale{grid-column:2}
.mock-steps{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2.35em;
  padding:0;margin:0;list-style:none;counter-reset:mock-step
}
.mock-steps li{position:relative;min-width:0;border-block-start:1px solid var(--review-rule);padding-top:.62em;counter-increment:mock-step}
.mock-steps li::before{
  content:counter(mock-step);display:block;margin-block-end:.24em;color:var(--review-accent);
  font-size:1.8em;line-height:1;font-weight:750
}
.mock-steps li + li::after{content:"→";position:absolute;right:calc(100% + .55em);top:1em;color:var(--review-muted)}
.mock-steps strong{display:block;font-size:1.38em;line-height:1.25}
.mock-steps p{margin:.4em 0 0;font-size:.85em;color:var(--review-muted)}
</style>
</head>
<body><main class="deck">
<section class="slide cover mock-page mock-title" data-storyboard-layout="表紙">
  <div class="mock-kicker" data-storyboard-example-text="資料の用途">問い合わせ対応の改善案</div>
  <div class="big">定型質問への回答を自動化し、1か月試す</div>
  <div class="lead">定型回答に使う時間の割合を下げられるか確かめる。</div>
  <div class="mock-title-flow">
    <span data-storyboard-example-text="対象">定型に限定</span><span aria-hidden="true">→</span><span data-storyboard-example-text="取り組み">1か月試行</span><span aria-hidden="true">→</span><span data-storyboard-example-text="評価">前後を比較</span>
  </div>
</section>
<section class="slide section mock-page mock-chapter" data-storyboard-layout="数値比較">
  <div class="mock-kicker" data-storyboard-example-text="比較テーマ">問い合わせ対応の現状</div>
  <div class="st">問い合わせは1年で1.5倍、担当者は3名のまま</div>
  <div class="lead">今の体制で対応を続けるために、どの作業を減らせるか。</div>
  <dl class="mock-facts">
    <div><dt data-storyboard-example-text="指標A">問い合わせ件数（1年）</dt><dd><strong class="mock-fact-number" data-storyboard-example-text="—">1.5</strong><span class="mock-fact-unit" data-storyboard-example-text="単位">倍</span></dd></div>
    <div><dt data-storyboard-example-text="指標B">担当者</dt><dd><strong class="mock-fact-number" data-storyboard-example-text="—">3</strong><span class="mock-fact-unit" data-storyboard-example-text="単位">名のまま</span></dd></div>
  </dl>
</section>
<section class="slide review mock-page" data-storyboard-layout="割合" data-storyboard-repeat>
  <header>
    <div class="ttl">定型質問への回答にかかる時間</div>
    <div class="lead">担当者の時間の6割が、定型質問への回答に使われている</div>
  </header>
  <div class="body">
    <div data-slide-craft-slot="根拠">
      <figure class="mock-time" data-slide-craft-part="時間配分" data-sc-chart>
        <figcaption data-storyboard-example-text="根拠の見出し">担当者の時間配分</figcaption>
        <div class="mock-time-legend"><span data-sc-label>${example('定型質問への回答','項目名')}</span>${number('60')}</div>
        <div class="mock-time-bar" data-sc-band role="meter" aria-valuemin="0" aria-valuemax="100"><span class="mock-time-fill"></span></div>
      </figure>
    </div>
    <div data-slide-craft-slot="補足">
      <p class="mock-time-key" data-slide-craft-part="集計範囲" data-storyboard-example-text="単位や集計範囲の補足">担当者の時間全体を100%とする。</p>
    </div>
    <div class="sb-ph"></div>
  </div>
  <p class="mock-note" data-storyboard-example-text="出典・注記">出典　scientific-slidesの説明例。</p>
</section>
<section class="slide mock-page" data-storyboard-layout="比較表">
  <header>
    <div class="ttl">試行の対象範囲</div>
    <div class="lead">定型質問はAIが答え、個別の判断は担当者が担う</div>
  </header>
  <div class="body" data-slide-craft-slot="本文">
    <table class="mock-table" data-slide-craft-part="表">
      <caption data-storyboard-example-text="比較のテーマ">質問の種類と回答担当</caption>
      <colgroup><col><col><col></colgroup>
      <thead><tr><th scope="col" data-storyboard-example-text="項目">質問の種類</th><th scope="col" data-storyboard-example-text="条件">判断の基準</th><th scope="col" data-storyboard-example-text="対応">試行中の回答担当</th></tr></thead>
      <tbody>
        <tr><th scope="row" data-storyboard-example-text="項目A">定型質問</th><td data-storyboard-example-text="条件A">決まった手順で答えられる</td><td class="mock-preferred" data-storyboard-example-text="対応A">AIが回答</td></tr>
        <tr><th scope="row" data-storyboard-example-text="項目B">個別の質問</th><td data-storyboard-example-text="条件B">状況の確認や判断が必要</td><td data-storyboard-example-text="対応B">担当者が回答する</td></tr>
      </tbody>
    </table>
  </div>
</section>
<section class="slide mock-page" data-storyboard-layout="前後比較">
  <header>
    <div class="ttl">試行前後の比較</div>
    <div class="lead">1か月後に再測定し、定型回答の時間が減ったか確かめる</div>
  </header>
  <div class="body mock-chart">
    <div data-slide-craft-slot="左">
      <div class="mock-stat" data-slide-craft-part="指標">
        <p>比較する指標</p>
        <strong class="sc-metric" data-storyboard-example-text="指標名">定型回答の時間</strong>
        <p data-storyboard-example-text="指標の定義">÷ 担当者の時間全体</p>
      </div>
    </div>
    <div data-slide-craft-slot="右">
      <figure data-slide-craft-part="棒グラフ">
        <figcaption data-storyboard-example-text="比較する割合（%）">定型回答の時間の割合（%）</figcaption>
        <div class="mock-bars">
          ${barRow('試行前', '60', '比較前')}${barRow('試行後', '—', '比較後')}
        </div>
        <div class="mock-axis"><div class="mock-scale"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div></div>
      </figure>
    </div>
  </div>
  <p class="mock-note" data-storyboard-example-text="出典・注記">出典　試行前の割合はscientific-slidesの説明例。</p>
</section>
<section class="slide mock-page" data-storyboard-layout="手順">
  <header>
    <div class="ttl">試行後の判断</div>
    <div class="lead">1か月試し、結果を見て継続するか決める</div>
  </header>
  <div class="body" data-slide-craft-slot="手順">
    <ol class="mock-steps" data-slide-craft-part="手順">
      <li><strong data-storyboard-example-text="手順1">記録する</strong><p data-storyboard-example-text="作業の説明">定型回答に使う時間と、担当者の時間全体を記録する。</p></li>
      <li><strong data-storyboard-example-text="手順2">試す</strong><p data-storyboard-example-text="作業の説明">AIで定型質問に回答し、同じ項目を記録する。</p></li>
      <li><strong data-storyboard-example-text="手順3">継続を判断する</strong><p data-storyboard-example-text="判断の基準">定型回答に使う時間の割合を比べ、継続を判断する。</p></li>
    </ol>
  </div>
</section>
</main></body>
</html>`;
  const { document } = openDocument(html);
  for (const slide of document.querySelectorAll('section.slide')) {
    slide.querySelector('.ttl,.big,.st').dataset.storyboardExampleText = 'タイトル';
    slide.querySelector('.lead').dataset.storyboardExampleText = 'このページの主張';
  }
  addComponentStyles(document);
  return serialize(document);
}

export function insertTemplatePart(document, slide, kind, image) {
  if (!Object.hasOwn(objects, kind) && kind !== 'icon') return;
  addComponentStyles(document);
  const body = slide.querySelector('[data-slide-craft-slot], .body') ?? slide;
  const fragment = document.createRange().createContextualFragment(kind === 'icon' ? '<div class="sc-block"></div>' : objects[kind]);
  const element = fragment.firstElementChild;
  element.dataset.slideCraftPart = {
    text: 'テキスト', list: '箇条書き', columns: '2カラム', metric: '指標', flow: '手順', table: '表',
    chart: '棒グラフ', image: '画像', icon: 'アイコン', quote: '引用', note: '注記・出典',
  }[kind];
  if (kind === 'icon' && image) {
    const icon = document.createElement('img');
    icon.src = image.url;
    icon.alt = image.name;
    icon.width = 40;
    icon.height = 40;
    element.append(icon);
  }
  if (kind === 'image' && image) {
    const element = document.createElement('img');
    element.src = image.url;
    element.alt = image.name;
    element.className = 'sc-img';
    fragment.querySelector('.sc-image').replaceWith(element);
  }
  element.querySelectorAll('[data-sc-chart]').forEach(syncChart);
  body.append(fragment);
}
