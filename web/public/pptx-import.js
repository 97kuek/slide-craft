import { BASE_CSS, listSlides, PptxPackage, renderPresentation } from '@meshesha/pptxjs';

const mib = 1024 * 1024;
const limits = { maxEntries: 3000, maxUncompressedSize: 48 * mib };
const maxHtmlSize = 12 * mib;
const boardWidth = 1280;
const boardHeight = 720;
const pptxType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const presentationNs = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const drawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const relationNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const svgBlipNs = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main';
const mathNs = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const mathMlNs = 'http://www.w3.org/1998/Math/MathML';
const xml = input => new DOMParser().parseFromString(input, 'application/xml');
const imageData = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[a-z\d+/]+=*$/i;
const fragment = /^#[\w.:-]+$/;
const htmlTags = new Set('a b br col colgroup div em i img li ol p s span strong sub sup table tbody td th thead tr u ul'.split(' '));
const svgTags = new Set((
  'circle clippath defs desc ellipse feblend fecolormatrix fecomponenttransfer fecomposite fediffuselighting ' +
  'fedisplacementmap fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur ' +
  'feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting fespotlight fetile ' +
  'feturbulence filter g image line lineargradient marker mask path pattern polygon polyline radialgradient ' +
  'rect stop svg symbol text textpath title tspan use'
).split(' '));
const htmlAttributes = new Set((
  'alt aria-label class colspan data-shape-id dir height id role rowspan style title width _type'
).split(' '));
const svgAttributes = new Set((
  'alignment-baseline aria-label basefrequency class clip-path clip-rule color color-interpolation-filters ' +
  'cx cy d dx dy fill fill-opacity fill-rule filter filterunits flood-color flood-opacity font-family font-size ' +
  'font-style font-weight fx fy gradienttransform gradientunits height id in in2 lengthadjust marker-end ' +
  'marker-mid marker-start markerheight markerunits markerwidth mask maskcontentunits maskunits mode ' +
  'offset opacity operator orient overflow paint-order patterncontentunits patterntransform patternunits points ' +
  'preserveaspectratio primitiveunits r radius refx refy result role rx ry scale spreadmethod startoffset ' +
  'stddeviation stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin ' +
  'stroke-miterlimit stroke-opacity stroke-width style text-anchor textlength transform type values viewbox width ' +
  'x x1 x2 xchannelselector xml:space y y1 y2 ychannelselector'
).split(' '));

const boardCss = `
html,body{margin:0;background:#eee}
.deck>section.slide{position:relative;box-sizing:border-box;width:${boardWidth}px;height:${boardHeight}px;margin:0 auto 24px;overflow:hidden;background:white}
.pptx-import>.pptxjs{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(var(--pptx-fit))}
.pptx-import>.pptxjs>.slide{margin:0}
.pptx-equation{position:absolute;display:flex;align-items:center;white-space:nowrap;pointer-events:none;color:#242424}
.pptx-equation math{font-family:"Cambria Math","STIX Two Math",serif;font-size:inherit}
.deck>section.slide:not(.pptx-import){padding:60px;color:#1b1b1b;font:24px sans-serif}
.deck>section.slide:not(.pptx-import) .ttl{font-size:42px;font-weight:bold}
.deck>section.slide:not(.pptx-import) .lead{margin-top:20px}
.deck>section.slide:not(.pptx-import) .body{margin-top:32px}
@media print{html,body{background:white}.deck>section.slide{margin:0;break-after:page}}
`;

function safeCss(css) {
  return css.replace(/@import\b[^;]*;?/gi, '')
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_, double, single, unquoted) => {
      const value = (double ?? single ?? unquoted).trim();
      return fragment.test(value) || imageData.test(value) ? 'url("' + value + '")' : 'url("")';
    });
}

function cleanMarkup(template) {
  for (const node of template.content.querySelectorAll('*')) {
    const tag = node.localName.toLowerCase();
    const svg = node.namespaceURI === 'http://www.w3.org/2000/svg';
    if (!(svg ? svgTags : htmlTags).has(tag) ||
        (!svg && node.namespaceURI !== 'http://www.w3.org/1999/xhtml')) {
      node.remove();
      continue;
    }
    for (const { name, value } of [...node.attributes]) {
      const lower = name.toLowerCase();
      if (lower === 'src' && !svg && tag === 'img' && imageData.test(value)) continue;
      if (svg && (lower === 'href' || lower === 'xlink:href')) {
        if (imageData.test(value) && ['image', 'feimage'].includes(tag)) continue;
        if (fragment.test(value) && ['use', 'textpath', 'lineargradient', 'radialgradient', 'pattern'].includes(tag)) continue;
      }
      if (!(svg ? svgAttributes : htmlAttributes).has(lower)) node.removeAttribute(name);
      else if (lower === 'style' || (svg && /url\(/i.test(value))) node.setAttribute(name, safeCss(value));
    }
  }
}

const titleTypes = new Set(['title', 'ctrtitle']);
const messageTypes = new Set(['subtitle']);
const otherTypes = new Set(['dt', 'ftr', 'hdr', 'sldnum']);

function markFields(slide, height) {
  const fields = [...slide.querySelectorAll('.pptx-shape > .content')].flatMap((element, order) => {
    const runs = [...element.querySelectorAll('.text-block')].filter(run => run.textContent.trim());
    const type = element.getAttribute('_type')?.toLowerCase();
    if (!runs.length || otherTypes.has(type)) return [];
    const top = parseFloat(element.style.top);
    return [{ element: runs.length === 1 ? runs[0] : element, type, top: Number.isFinite(top) ? top : Infinity, order }];
  }).sort((a, b) => (a.top - b.top) || (a.order - b.order));
  const title = fields.find(field => titleTypes.has(field.type)) ??
    fields.find(field => !messageTypes.has(field.type) && field.top < height * .38);
  const message = fields.find(field => messageTypes.has(field.type)) ??
    fields.find(field => title && field !== title && !titleTypes.has(field.type) &&
      field.top > title.top && field.top < height * .5);
  title?.element.classList.add('ttl');
  message?.element.classList.add('lead');
}

// PowerPoint can store a picture's SVG link only in the DrawingML extension.
// The renderer expects an image relationship on the parent blip.
function prepareImages(pkg, slides) {
  for (const { file } of slides) {
    const source = pkg.text(file);
    if (!source?.includes('blip')) continue;
    const relations = xml(pkg.text(file.replace(/([^/]+)$/, '_rels/$1.rels')) || '');
    const images = new Set([...relations.getElementsByTagNameNS('*', 'Relationship')]
      .filter(relation => relation.getAttribute('Type')?.endsWith('/image') && relation.getAttribute('TargetMode') !== 'External')
      .map(relation => relation.getAttribute('Id')));
    const part = xml(source);
    let changed = false;
    for (const picture of part.getElementsByTagNameNS(presentationNs, 'pic')) {
      const blip = picture.getElementsByTagNameNS(drawingNs, 'blip')[0];
      if (!blip) continue;
      const vector = blip.getElementsByTagNameNS(svgBlipNs, 'svgBlip')[0]?.getAttributeNS(relationNs, 'embed');
      if (vector && images.has(vector) && vector !== blip.getAttributeNS(relationNs, 'embed')) {
        blip.setAttributeNS(relationNs, 'r:embed', vector);
        changed = true;
      }
    }
    if (changed) pkg.setText(file, new XMLSerializer().serializeToString(part));
  }
}

function mathExpression(element, owner) {
  const create = tag => owner.createElementNS(mathMlNs, tag);
  const pieces = { sSub: ['msub', 'e', 'sub'], sSup: ['msup', 'e', 'sup'], sSubSup: ['msubsup', 'e', 'sub', 'sup'], f: ['mfrac', 'num', 'den'] };
  const definition = pieces[element.localName];
  if (definition) {
    const [tag, ...parts] = definition;
    const expression = create(tag);
    for (const part of parts) {
      const child = [...element.children].find(item => item.namespaceURI === mathNs && item.localName === part);
      expression.append(child ? mathExpression(child, owner) : create('mrow'));
    }
    return expression;
  }
  if (element.localName === 'r') {
    const value = [...element.getElementsByTagNameNS(mathNs, 't')].map(text => text.textContent).join('');
    const token = create(/^\d+(\.\d+)?$/.test(value) ? 'mn' : /^\p{L}$/u.test(value) ? 'mi' : /^[+−=×÷<>∑]$/u.test(value) ? 'mo' : 'mtext');
    token.textContent = value;
    return token;
  }
  const row = create('mrow');
  for (const child of element.children) {
    if (child.namespaceURI === mathNs && !child.localName.endsWith('Pr')) row.append(mathExpression(child, owner));
  }
  return row;
}

function recoverEquations(slide, owner, source) {
  if (!source?.includes('oMath')) return;
  const part = xml(source);
  for (const formula of part.getElementsByTagNameNS(mathNs, 'oMath')) {
    let shape = formula.parentElement;
    while (shape && (shape.namespaceURI !== presentationNs || shape.localName !== 'sp')) shape = shape.parentElement;
    if (!shape) continue;
    const transform = shape.getElementsByTagNameNS(drawingNs, 'xfrm')[0];
    const loc = transform?.getElementsByTagNameNS(drawingNs, 'off')[0];
    const size = transform?.getElementsByTagNameNS(drawingNs, 'ext')[0];
    if (!loc || !size) continue;
    const bounds = [loc.getAttribute('x'), loc.getAttribute('y'), size.getAttribute('cx'), size.getAttribute('cy')].map(value => Number(value) / 9525);
    if (!bounds.every(Number.isFinite) || bounds[2] <= 0 || bounds[3] <= 0) continue;
    const identifier = shape.getElementsByTagNameNS(presentationNs, 'cNvPr')[0]?.getAttribute('id');
    const rendered = identifier && slide.querySelector('[data-shape-id="' + CSS.escape(identifier) + '"]');
    if (rendered?.textContent.trim()) continue;
    const formulaSize = [...formula.getElementsByTagNameNS(drawingNs, 'rPr')].map(node => Number(node.getAttribute('sz')) / 100).find(value => value > 0 && value <= 120);
    const holder = owner.createElement('span');
    holder.className = 'pptx-equation';
    const [left, top, width, height] = bounds;
    Object.assign(holder.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', fontSize: formulaSize ? formulaSize + 'pt' : Math.min(28, height * .7) + 'px' });
    const math = owner.createElementNS(mathMlNs, 'math');
    math.append(mathExpression(formula, owner));
    if (!math.textContent.trim()) continue;
    holder.append(math);
    slide.append(holder);
  }
}

function buildSlide(data, owner, width, height, pkg, index) {
  const template = owner.createElement('template');
  // Template contents are inert, including any URLs found in rendered markup.
  template.innerHTML = data.html;
  cleanMarkup(template);
  const slide = template.content.querySelector('div.slide');
  if (!slide) throw new Error('PowerPoint のスライドを変換できませんでした。');
  if (data.error) slide.querySelector('.slide-error').textContent = 'このスライドは変換できませんでした。';
  else {
    markFields(slide, height);
    recoverEquations(slide, owner, pkg.text(data.file));
  }
  const fitted = owner.createElement('div');
  fitted.className = 'pptxjs';
  fitted.style.setProperty('--pptx-fit', Math.min(boardWidth / width, boardHeight / height));
  fitted.append(slide);
  const section = owner.createElement('section');
  section.className = 'slide pptx-import';
  section.dataset.pptxPage = index;
  section.append(fitted);
  return section;
}

export async function importPowerPoint(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || !/\.pptx$/i.test(file.name)) {
    throw new Error('.pptx 形式の PowerPoint ファイルを選んでください。');
  }
  if (file.size > 20 * mib) throw new Error('読み込める PowerPoint は20 MBまでです。');
  let pkg;
  try {
    pkg = PptxPackage.fromBytes(await file.arrayBuffer(), limits);
  } catch (error) {
    if (error.code === 'LIMIT_EXCEEDED') throw new Error('PowerPoint の展開後の容量かファイル数が上限を超えています。');
    throw new Error('PowerPoint ファイルを読み込めませんでした。形式や破損の有無を確認してください。');
  }
  const slides = listSlides(pkg);
  if (!slides.length) throw new Error('スライドが入った PowerPoint を選んでください。');
  if (slides.length > 100) throw new Error('読み込める PowerPoint は100枚までです。');

  prepareImages(pkg, slides);
  const rendered = renderPresentation(pkg, { idPrefix: 'storyboard-pptx', mediaProcess: false, externalMedia: false });
  const { width, height } = rendered;
  if (![width, height].every(value => Number.isFinite(value) && value > 0 && value <= 10_000)) {
    throw new Error('PowerPoint のスライドサイズを読み込めませんでした。');
  }
  const failedSlides = rendered.slides.filter(slide => slide.error).length;
  if (failedSlides === slides.length) throw new Error('PowerPoint のスライドを変換できませんでした。');
  if (rendered.slides.reduce((length, slide) => length + slide.html.length, rendered.css.length) > maxHtmlSize) {
    throw new Error('変換後の HTML が12 MBを超えています。PowerPoint のページや画像を減らしてください。');
  }

  const name = file.name.slice(0, -5).slice(0, 235) + '.html';
  const output = document.implementation.createHTMLDocument(name);
  output.documentElement.lang = 'ja';
  const charset = output.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const policy = output.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  const stylesheet = output.createElement('style');
  stylesheet.textContent = (BASE_CSS + boardCss + safeCss(rendered.css)).replace(/<\/style/gi, '\\3c /style');
  output.head.prepend(charset, policy);
  output.head.append(stylesheet);
  const deck = output.createElement('main');
  deck.className = 'deck';
  output.body.append(deck);
  for (const [index, slide] of rendered.slides.entries()) deck.append(buildSlide(slide, output, width, height, pkg, index));
  const html = '<!doctype html>\n' + output.documentElement.outerHTML;
  if (html.length > maxHtmlSize) throw new Error('変換後の HTML が12 MBを超えています。PowerPoint のページや画像を減らしてください。');
  return { html, name, source: '/pptx-imported.html', failedSlides };
}

function textChanges(original, slide) {
  if (original === slide.outerHTML) return [];
  const baseline = new DOMParser().parseFromString(original, 'text/html').body.firstElementChild;
  const snapshot = slide.cloneNode(true);
  const nodes = element => {
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    return texts;
  };
  const before = nodes(baseline);
  const after = nodes(snapshot);
  if (before.length !== after.length) return null;
  const changes = [];
  for (const [index, node] of after.entries()) {
    const old = before[index].data;
    if (old === node.data) continue;
    if (!old.trim() || /[\r\n]/.test(node.data)) return null;
    changes.push({ old, value: node.data });
    node.data = old;
  }
  return snapshot.outerHTML === original ? changes : null;
}

export async function exportOriginalPowerPoint({ file, originals }, slides) {
  const indices = slides.map(slide => Number(slide.dataset.pptxPage));
  if (new Set(indices).size !== slides.length || !slides.every((slide, index) =>
    Number.isSafeInteger(indices[index]) && originals[indices[index]])) return null;
  const changes = slides.map((slide, index) => textChanges(originals[indices[index]], slide));
  if (changes.some(edits => edits === null)) return null;
  const inOriginalOrder = indices.length === originals.length && indices.every((index, position) => index === position);
  if (inOriginalOrder && !changes.some(edits => edits.length)) return file;
  const pkg = PptxPackage.fromBytes(await file.arrayBuffer(), limits);
  const slideParts = listSlides(pkg);
  if (slideParts.length !== originals.length) return null;
  for (const [position, edits] of changes.entries()) {
    if (!edits.length) continue;
    const slidePath = slideParts[indices[position]].file;
    const part = xml(pkg.text(slidePath) || '');
    const runs = [...part.getElementsByTagNameNS(drawingNs, 't')];
    const updates = new Map();
    for (const { old, value } of edits) {
      const matches = runs.filter(node => node.textContent === old);
      if (matches.length !== 1 || updates.has(matches[0])) return null;
      updates.set(matches[0], value);
    }
    for (const [node, value] of updates) node.textContent = value;
    pkg.setText(slidePath, new XMLSerializer().serializeToString(part));
  }
  if (inOriginalOrder) return new Blob([packageBytes(pkg)], { type: pptxType });
  const path = 'ppt/presentation.xml';
  const source = xml(pkg.text(path) || '');
  const list = source.getElementsByTagNameNS(presentationNs, 'sldIdLst')[0];
  const elements = list ? [...list.getElementsByTagNameNS(presentationNs, 'sldId')] : [];
  if (elements.length !== originals.length) return null;
  list.replaceChildren(...indices.map(index => elements[index]));
  pkg.setText(path, new XMLSerializer().serializeToString(source));
  return new Blob([packageBytes(pkg)], { type: pptxType });
}

export function repackGeneratedPowerPoint(data) {
  const pkg = PptxPackage.fromBytes(data);
  const markupNs = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  const chartNs = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  for (const path of pkg.list().filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))) {
    const source = pkg.text(path);
    if (!source.includes('Slide Craft chart preview')) continue;
    const part = xml(source);
    for (const chart of [...part.getElementsByTagNameNS(chartNs, 'chart')]) {
      const frame = chart.parentElement.parentElement.parentElement;
      const picture = frame.previousElementSibling;
      if (frame.localName !== 'graphicFrame' || picture?.localName !== 'pic' ||
          picture.getElementsByTagNameNS(presentationNs, 'cNvPr')[0]?.getAttribute('name') !== 'Slide Craft chart preview') continue;
      const alternate = part.createElementNS(markupNs, 'mc:AlternateContent');
      const choice = part.createElementNS(markupNs, 'mc:Choice');
      choice.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:c', chartNs);
      choice.setAttribute('Requires', 'c');
      const fallback = part.createElementNS(markupNs, 'mc:Fallback');
      frame.before(alternate);
      alternate.append(choice, fallback);
      choice.append(frame);
      fallback.append(picture);
    }
    pkg.setText(path, new XMLSerializer().serializeToString(part));
  }
  return packageBytes(pkg);
}

function packageBytes(pkg) {
  // ZIP folder entries are normalized by PptxPackage to empty, extensionless paths.
  for (const path of pkg.list()) {
    if (!path.split('/').at(-1).includes('.') && pkg.bytes(path)?.length === 0) pkg.delete(path);
  }
  return pkg.toZip();
}
