const metaName = 'slide-craft-common-parts';
const stylesheet = 'style[data-slide-craft-common-parts]';
const kinds = ['cover', 'section', 'body'];
const groups = ['number', 'logo', 'bar', 'footer'];
const positions = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
const defaults = {
  number: { enabled: false, start: 1, countCover: false, countSection: false },
  logo: { enabled: false, asset: '', position: 'top-right', width: 64 },
  bar: { kind: 'none', size: 4 },
  footer: { enabled: false, text: '' },
};

const chromeCss = `
:where(section.slide[data-slide-craft-common]){position:relative}
.sc-common-part{position:absolute;pointer-events:none;z-index:3;box-sizing:border-box}
.sc-common-logo{width:var(--sc-logo-width);height:calc(var(--sc-logo-width) * .55);background-size:contain;background-repeat:no-repeat}
.sc-common-logo[data-position="top-right"]{top:16px;right:24px;background-position:right top}
.sc-common-logo[data-position="top-left"]{top:16px;left:24px;background-position:left top}
.sc-common-logo[data-position="bottom-right"]{bottom:calc(var(--sc-common-bottom) + var(--sc-logo-clearance,0px));right:24px;background-position:right bottom}
.sc-common-logo[data-position="bottom-left"]{bottom:calc(var(--sc-common-bottom) + var(--sc-logo-clearance,0px));left:24px;background-position:left bottom}
.sc-common-bar{bottom:0;inset-inline:0}
.sc-common-number,.sc-common-footer{bottom:var(--sc-common-bottom);color:var(--sc-common-text,#211d33);line-height:1.2;font-weight:600}
.sc-common-number{right:24px;font-size:15px}
.sc-common-footer{left:24px;max-width:calc(100% - 145px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
section.slide[data-slide-craft-replace~="logo"]::before,
section.slide[data-slide-craft-replace~="number"]::after,
section.slide[data-slide-craft-replace~="footer"] > .foot::before,
section.slide[data-slide-craft-replace~="footer"] > .foot::after{content:none!important}
section.slide[data-slide-craft-replace~="number"] > .foot .pg{visibility:hidden!important}
section.slide[data-slide-craft-replace~="bar"] > .foot{background:none!important}
section.slide[data-slide-craft-replace~="bar"] > .foot:empty::before,
section.slide[data-slide-craft-replace~="bar"] > .foot:empty::after{color:var(--p,#5636ad)!important}
section.slide[data-slide-craft-replace~="footer"] > .foot > :not(.pg){visibility:hidden!important}
`;

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function parse(text) {
  try { return object(JSON.parse(text ?? 'null')); }
  catch { return {}; }
}

export function slideKind(slide) {
  if (slide.matches('.cover, .title-slide')) return 'cover';
  if (slide.matches('.section')) return 'section';
  return 'body';
}

function clean(group, value) {
  const source = object(value);
  const result = {};
  for (const [key, fallback] of Object.entries(defaults[group])) {
    const field = source[key];
    if (typeof field !== typeof fallback) continue;
    if (key === 'position' && !positions.includes(field)) continue;
    if (key === 'kind' && !['none', 'line', 'band'].includes(field)) continue;
    if (key === 'asset' && !/^[-\w]{0,60}$/.test(field)) continue;
    if (typeof field === 'number') {
      const [min, max] = { start: [0, 999], width: [24, 280], size: [1, 36] }[key];
      result[key] = Math.max(min, Math.min(max, Math.round(field)));
    } else {
      result[key] = key === 'text' ? field.slice(0, 160) : field;
    }
  }
  return result;
}

function settings(document) {
  const data = parse(document.head.querySelector('meta[name="' + metaName + '"]')?.content);
  return { all: object(data.all), types: object(data.types), assets: object(data.assets) };
}

const overrides = slide => parse(slide?.dataset.slideCraftOverrides);
const rootLayer = (data, scope, slide) => scope === 'all' ? data.all :
  scope === 'page' ? overrides(slide) : object(data.types[scope]);

export function commonPartValues(document, scope, slide) {
  const data = settings(document);
  const kind = scope === 'page' && slide ? slideKind(slide) : scope;
  const layers = [data.all, ...(kinds.includes(kind) ? [object(data.types[kind])] : []),
    ...(scope === 'page' ? [overrides(slide)] : [])];
  return Object.fromEntries(groups.map(group => [group, Object.assign({}, defaults[group],
    ...layers.map(layer => clean(group, layer[group])))]));
}

export function setCommonPart(document, scope, slide, group, change, asset) {
  if (!groups.includes(group) || (scope === 'page' && !slide)) return;
  const data = settings(document);
  const layer = rootLayer(data, scope, slide);
  if (change === null) delete layer[group];
  else layer[group] = { ...clean(group, layer[group]), ...clean(group, change) };
  if (asset) data.assets[change.asset] = asset;
  if (scope === 'page') {
    if (Object.keys(layer).length) slide.dataset.slideCraftOverrides = JSON.stringify(layer);
    else delete slide.dataset.slideCraftOverrides;
  } else if (scope !== 'all') {
    data.types[scope] = layer;
  }
  const meta = document.head.querySelector('meta[name="' + metaName + '"]') ?? document.createElement('meta');
  meta.name = metaName;
  meta.content = JSON.stringify(data);
  document.head.append(meta);
}

export function pruneCommonPartAssets(document) {
  const meta = document.head.querySelector('meta[name="' + metaName + '"]');
  if (!meta) return;
  const data = settings(document);
  const used = new Set([data.all, ...Object.values(data.types), ...[...document.querySelectorAll('section.slide')].map(overrides),
    ...[...document.head.querySelectorAll('template')].flatMap(template => [...template.content.querySelectorAll('section.slide')].map(overrides))]
    .map(item => object(item).logo?.asset).filter(Boolean));
  for (const id of Object.keys(data.assets)) if (!used.has(id)) delete data.assets[id];
  meta.content = JSON.stringify(data);
}

export function hasCommonOverride(document, scope, slide, group) {
  return Object.keys(clean(group, rootLayer(settings(document), scope, slide)[group])).length > 0;
}

const imageData = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml|avif);base64,[a-z\d+/=]+$/i;

export function syncSlideChrome(document, slides) {
  if (!document.head.querySelector('meta[name="' + metaName + '"]')) return;
  const data = settings(document);
  const legacy = document.head.querySelector('meta[name="storyboard-template"]')?.content === 'neoai';
  const style = document.head.querySelector(stylesheet) ?? document.createElement('style');
  style.setAttribute('data-slide-craft-common-parts', '');
  const logos = Object.entries(data.assets).filter(([id, asset]) => /^[-\w]{1,60}$/.test(id) && imageData.test(asset?.url ?? ''));
  const assets = new Map(logos);
  const css = chromeCss + logos.map(([id, asset]) =>
    '.sc-common-logo[data-asset="' + id + '"]{background-image:url("' + asset.url + '")}').join('\n');
  if (style.textContent !== css) style.textContent = css;
  if (!style.isConnected) document.head.append(style);
  const allNumber = { ...defaults.number, ...clean('number', data.all.number) };
  let ordinal = allNumber.start;
  for (const slide of slides) {
    const kind = slideKind(slide);
    const type = object(data.types[kind]);
    const page = overrides(slide);
    const inherit = group => [data.all, type, page].map(layer => clean(group, layer[group]));
    const count = !slide.matches('.memo-page') && (kind === 'body' ||
      (kind === 'cover' ? allNumber.countCover : allNumber.countSection) ||
      clean('number', type.number).enabled === true || clean('number', page.number).enabled === true);
    const number = count ? ordinal++ : null;
    const layers = Object.fromEntries(groups.map(group => [group, inherit(group)]));
    const explicit = groups.filter(group => layers[group].some(layer => Object.keys(layer).length));
    const part = {};
    for (const group of groups) part[group] = Object.assign({}, defaults[group], ...layers[group]);
    const accent = document.head.querySelector('style[data-slide-craft-theme]')?.dataset.text;
    if (/^#[0-9a-f]{6}$/i.test(accent ?? '')) slide.style.setProperty('--sc-common-text', accent);
    else slide.style.removeProperty('--sc-common-text');
    if (legacy && explicit.length) slide.dataset.slideCraftReplace = explicit.join(' ');
    else delete slide.dataset.slideCraftReplace;
    const nodes = [];
    function create(kind, tag = 'div') {
      const node = document.createElement(tag);
      node.className = 'sc-common-part sc-common-' + kind;
      node.setAttribute('data-slide-craft-generated', '');
      nodes.push(node);
      return node;
    }
    if (part.bar.kind !== 'none') {
      const bar = create('bar');
      bar.style.height = (part.bar.kind === 'line' ? Math.min(8, part.bar.size) : part.bar.size) + 'px';
      bar.style.backgroundColor = 'var(--sc-accent,var(--p,#5636ad))';
      bar.setAttribute('aria-hidden', 'true');
    }
    const bottom = 12 + (nodes[0] ? parseFloat(nodes[0].style.height) : 0);
    const showNumber = part.number.enabled && number !== null;
    const showFooter = part.footer.enabled && part.footer.text;
    let safeTop = 0;
    let safeBottom = nodes.length || showNumber || showFooter ? bottom + 24 : 0;
    const logo = assets.get(part.logo.asset);
    if (part.logo.enabled && logo) {
      const node = create('logo');
      node.dataset.asset = part.logo.asset;
      node.dataset.position = part.logo.position;
      node.style.setProperty('--sc-logo-width', part.logo.width + 'px');
      const height = Math.ceil(part.logo.width * .55);
      if (part.logo.position.startsWith('top')) safeTop = 16 + height + 8;
      else {
        const clear = (part.logo.position === 'bottom-right' ? showNumber : showFooter) ? 22 : 0;
        node.style.setProperty('--sc-logo-clearance', clear + 'px');
        safeBottom = Math.max(safeBottom, bottom + height + clear + 8);
      }
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', typeof logo.name === 'string' ? logo.name.slice(0, 100) : 'ロゴ');
    }
    if (showFooter) {
      const node = create('footer', 'span');
      node.setAttribute('data-slide-craft-chrome-text', '');
      node.textContent = part.footer.text;
    }
    if (showNumber) {
      const node = create('number', 'span');
      node.setAttribute('data-slide-craft-chrome-text', '');
      node.textContent = String(number);
    }
    const previous = [...slide.querySelectorAll(':scope > [data-slide-craft-generated]')];
    slide.toggleAttribute('data-slide-craft-common', nodes.length > 0);
    for (const [name, value] of [
      ['--sc-common-bottom', nodes.length ? bottom : 0], ['--sc-content-top', safeTop], ['--sc-content-bottom', safeBottom],
    ]) {
      if (value) slide.style.setProperty(name, value + 'px');
      else slide.style.removeProperty(name);
    }
    if (previous.length === nodes.length && previous.every((node, index) => node.isEqualNode(nodes[index]))) continue;
    previous.forEach(node => node.remove());
    slide.append(...nodes);
  }
}

export function refreshChromeFrame(source, slide, view) {
  if (!slide) return;
  const target = view.querySelector('section.slide');
  if (!target) return;
  const style = source.head.querySelector(stylesheet);
  const previous = view.head.querySelector(stylesheet);
  if (style && previous?.textContent !== style.textContent) {
    if (previous) previous.textContent = style.textContent;
    else view.head.append(style.cloneNode(true));
  }
  for (const name of ['data-slide-craft-common', 'data-slide-craft-replace']) {
    if (slide.hasAttribute(name)) target.setAttribute(name, slide.getAttribute(name));
    else target.removeAttribute(name);
  }
  for (const name of ['--sc-common-bottom', '--sc-common-text', '--sc-content-top', '--sc-content-bottom']) {
    const value = slide.style.getPropertyValue(name);
    if (value) target.style.setProperty(name, value);
    else target.style.removeProperty(name);
  }
  target.querySelectorAll(':scope > [data-slide-craft-generated]').forEach(node => node.remove());
  target.append(...[...slide.querySelectorAll(':scope > [data-slide-craft-generated]')].map(node => node.cloneNode(true)));
}
