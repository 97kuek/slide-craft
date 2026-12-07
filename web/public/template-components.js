import { createPage, openDocument, serialize } from './document.js';

const pages = {
  cover: '<section class="slide cover"><div class="big">資料タイトル</div><div class="lead">サブタイトル</div></section>',
  chapter: '<section class="slide section"><div class="st">章タイトル</div></section>',
};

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

export function insertTemplatePart(html, index, kind, image) {
  const { document, slides } = openDocument(html);
  const active = slides[index] ?? slides[0];
  const addPage = Object.hasOwn(pages, kind) || kind === 'content';
  if (!addPage && !Object.hasOwn(objects, kind)) return null;
  if (addPage) {
    const slide = kind === 'content' ? createPage(document, null, { title: 'タイトル' }) :
      document.createRange().createContextualFragment(pages[kind]);
    active.after(slide);
    return { html: serialize(document), index: index + 1 };
  }
  if (!document.head.querySelector('style[data-slide-craft-components]')) {
    const style = document.createElement('style');
    style.setAttribute('data-slide-craft-components', '');
    style.textContent = componentCss.trim();
    document.head.append(style);
  }
  const body = active.querySelector('.body') ?? active;
  const fragment = document.createRange().createContextualFragment(objects[kind]);
  if (kind === 'image' && image) {
    const element = document.createElement('img');
    element.src = image.url;
    element.alt = image.name;
    element.className = 'sc-img';
    fragment.querySelector('.sc-image').replaceWith(element);
  }
  body.append(fragment);
  return { html: serialize(document), index };
}
