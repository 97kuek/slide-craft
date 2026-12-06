import { randomUUID } from 'node:crypto';
import { parse, serializeOuter } from 'parse5';
import { WorkspaceError } from './local-store.mjs';

const emptyMarker = '<!-- slide-craft:slides -->';
const children = node => node.childNodes ?? [];
const attr = (node, key) => node.attrs?.find(item => item.name === key)?.value;
const classed = (node, name) => attr(node, 'class')?.split(/\s+/).includes(name);
const text = node => !node ? '' : node.nodeName === '#text' ? node.value : children(node).map(text).join('');
const escaped = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const invalid = message => new WorkspaceError(400, message);

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
}

function structure(html) {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const sections = [];
  const collect = node => {
    if (node.tagName === 'section' && classed(node, 'slide') && node.sourceCodeLocation?.endTag) {
      sections.push(node);
    } else {
      children(node).forEach(collect);
    }
  };
  collect(document);
  const legacy = find(document, node => node.tagName === 'script' &&
    attr(node, 'id') === 'sb-data' && attr(node, 'type') === 'application/json' && node.sourceCodeLocation?.endTag);
  return { document, sections, legacy };
}

function legacyData(node) {
  try {
    const data = JSON.parse(text(node));
    if (data?.meta && Array.isArray(data.pages) && data.pages.every(page => page && typeof page === 'object')) return data;
  } catch {}
  throw invalid('ストーリーボードの骨子データを読み込めませんでした。');
}

function legacySlides(data) {
  const meta = data.meta;
  let chapter = 0;
  let chapterName = '';
  return data.pages.map(page => {
    const { layout, title, message, content, memo } = page;
    const metadata = ' data-legacy-id="' + escaped(page.id) + '" data-legacy-layout="' + escaped(layout) + '"';
    if (layout === 'cover') {
      return '<section class="slide cover"' + metadata + '><div class="ct"><div class="to">' + escaped(meta.client) +
        ' 御中</div><div class="big">' + escaped(meta.title) + '</div><div class="dt">' + escaped(meta.date) + '</div></div></section>';
    }
    if (layout === 'section') {
      chapterName = escaped(title);
      return '<section class="slide section"' + metadata + '><div class="no">' +
        String(++chapter).padStart(2, '0') + '</div><div class="st">' + chapterName + '</div></section>';
    }
    const chapterLabel = chapter ? '<span class="sec">' + String(chapter).padStart(2, '0') + ' | ' + chapterName + '</span>' : '';
    const lead = layout === 'plain' ? '' : '<div class="lead">' + escaped(message) + '</div>';
    const note = memo ? '<!-- メモ：' + String(memo).replaceAll('--', '—') + ' -->' : '';
    return '<section class="slide"' + metadata + '><div class="ttl">' + chapterLabel + escaped(title) + '</div>' + lead +
      '<div class="body"><div class="sb-ph">' + escaped(content) + '</div>' + note + '</div><div class="foot"></div></section>';
  }).join('\n');
}

export function inspectSource(html, { sameParent = false } = {}) {
  if (!/(?:section\b|sb-data)/i.test(html) && !html.includes(emptyMarker)) return null;
  const { sections, legacy } = structure(html);
  if (legacy) {
    const data = legacyData(legacy);
    return { count: data.pages.length, legacy: true, html: '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>' +
      escaped(data.meta.title) + '</title><link rel="stylesheet" href="/slide-kit/neoai/theme/neoai-slide-v2.css">' +
      '</head><body><div class="deck">' + legacySlides(data) + emptyMarker + '</div></body></html>' };
  }
  if (!sections.length && !html.includes(emptyMarker)) return null;
  if (sameParent && !sections.every(section => section.parentNode === sections[0].parentNode)) return null;
  return { count: sections.length, html };
}

function updateLegacy(html, node, sections) {
  const data = legacyData(node);
  const meta = data.meta;
  const entries = new Map(data.pages.map(page => [page.id, page]));
  const used = new Set();
  let hasCover = false;
  const original = JSON.stringify(data);
  data.pages = sections.map(section => {
    const id = attr(section, 'data-legacy-id');
    const previous = entries.get(id) ?? entries.get(attr(section, 'data-legacy-origin'));
    const layout = previous?.layout ?? 'body';
    const field = name => find(section, item => classed(item, name));
    const prior = previous?.id === id && !used.has(id)
      ? previous
      : { ...previous, id: /^[0-9a-f-]{36}$/.test(id ?? '') && !used.has(id) ? id : randomUUID() };
    used.add(id);
    if (layout === 'cover') {
      if (!hasCover) {
        meta.title = text(field('big'));
        meta.client = text(field('to')).replace(/\s*(?:御中|様)\s*$/, '');
        meta.date = text(field('dt'));
        hasCover = true;
      }
      return { ...prior, layout };
    }
    const heading = field(layout === 'section' ? 'st' : 'ttl');
    const title = children(heading ?? {}).filter(child => !classed(child, 'sec')).map(text).join('');
    if (layout === 'section') return { ...prior, layout, title };
    return { ...prior, layout, title, message: text(field('lead')), content: text(field('sb-ph')), memo: previous?.memo ?? '' };
  });
  if (JSON.stringify(data) === original) return html;
  data.rev = Math.max(Date.now(), Number(data.rev ?? 0) + 1);
  const { startTag, endTag } = node.sourceCodeLocation;
  return html.slice(0, startTag.endOffset) + JSON.stringify(data).replaceAll('<', '\\u003c') + html.slice(endTag.startOffset);
}

// Non-slide elements anchor the places where slides can move. Slide count
// changes must not shift the paths of nested wrappers or move other markup.
function slideSlots({ document, sections }) {
  const slides = new Set(sections);
  const slots = new Map();
  function visit(parent, path) {
    let index = 0;
    let group = [];
    for (const child of children(parent)) {
      if (slides.has(child)) {
        group.push(child);
      } else if (child.tagName) {
        slots.set(path + ':' + index, { group, offset: child.sourceCodeLocation?.startOffset });
        visit(child, path + '/' + index + ':' + child.tagName);
        group = [];
        index++;
      }
    }
    const location = parent.sourceCodeLocation;
    slots.set(path + ':' + index, { group, offset: location?.endTag?.startOffset ?? location?.endOffset });
  }
  const body = find(document, node => node.tagName === 'body');
  visit(body, 'body');
  return slots;
}

function replaceRanges(html, patches) {
  let offset = 0;
  const output = [];
  for (const { start, end, value } of patches.sort((a, b) => a.start - b.start)) {
    output.push(html.slice(offset, start), value);
    offset = end;
  }
  return output.join('') + html.slice(offset);
}

function sectionText(html, section) {
  const { startOffset, endOffset } = section.sourceCodeLocation;
  return html.slice(startOffset, endOffset);
}

function updateSlots(patches, group, updates, insertion) {
  for (const [i, section] of group.entries()) {
    const { startOffset: start, endOffset: end } = section.sourceCodeLocation;
    const extra = i === group.length - 1 ? updates.slice(group.length) : [];
    patches.push({ start, end, value: [updates[i] ?? '', ...extra].join('\n\n') });
  }
  if (!group.length && updates.length) {
    if (insertion == null) throw invalid('スライドの挿入位置を確認してください。');
    patches.push({ start: insertion, end: insertion, value: updates.join('\n\n') });
  }
}

export function mergeSource(html, changed) {
  if (typeof changed !== 'string') throw invalid('スライドのHTMLを指定してください。');
  const current = structure(html);
  const edited = structure(changed);
  if (!edited.sections.length && !changed.includes(emptyMarker)) {
    throw invalid('編集したスライドの構造を確認してください。');
  }
  if (current.legacy) return updateLegacy(html, current.legacy, edited.sections);
  const originals = new Map(current.sections.map(section => [serializeOuter(section), sectionText(html, section)]));
  const update = section => originals.get(serializeOuter(section)) ?? sectionText(changed, section);
  if (!current.sections.length) return html.replace(emptyMarker, () => edited.sections.map(update).join('\n\n') + emptyMarker);

  const patches = [];
  const fragment = !/<(?:html|body)(?:\s|>)/i.test(changed) && edited.sections.every(section => section.parentNode.tagName === 'body');
  if (fragment && current.sections.every(section => section.parentNode === current.sections[0].parentNode)) {
    // Older callers supply only the replacement slide sections.
    updateSlots(patches, current.sections, edited.sections.map(update));
  } else {
    const before = slideSlots(current);
    const after = slideSlots(edited);
    for (const [key, { group }] of after) {
      if (group.length && !before.has(key)) throw invalid('スライドの挿入位置を確認してください。');
    }
    for (const [key, { group, offset }] of before) {
      updateSlots(patches, group, (after.get(key)?.group ?? []).map(update), offset);
    }
  }
  if (!edited.sections.length && !html.includes(emptyMarker)) {
    patches.find(patch => patch.start === current.sections.at(-1).sourceCodeLocation.startOffset).value = emptyMarker;
  }
  return replaceRanges(html, patches);
}

const blankSlide = '<section class="slide"><div class="ttl"></div><div class="lead"></div>' +
  '<div class="body"><div class="sb-ph"></div></div><div class="foot"></div></section>';

export function applyLegacyAction(html, body, writeSlide) {
  const { sections, legacy } = structure(html);
  const { i, j, n, op } = body ?? {};
  if (legacy || n !== sections.length || !Number.isInteger(i) || i < 0 || i >= n) {
    throw new WorkspaceError(409, '資料のページ構成が変わりました。');
  }
  const source = sections[i].sourceCodeLocation;
  const patch = (start, end, value) => ({ start, end, value });
  const replace = value => patch(source.startOffset, source.endOffset, value);
  const insert = (offset, value) => patch(offset, offset, value);
  let current = i;
  let patches = [];
  if (writeSlide) {
    const value = body.html;
    if (typeof value !== 'string') throw invalid('スライドのHTMLを指定してください。');
    const location = structure(value).sections[0]?.sourceCodeLocation;
    if (!location || location.startOffset !== 0 || location.endOffset !== value.length) throw invalid('スライドのHTMLを指定してください。');
    patches = [replace(value)];
  } else if (op === 'add' || op === 'dup') {
    patches = [insert(source.endOffset, '\n' + (op === 'add' ? blankSlide : sectionText(html, sections[i])))];
    current++;
  } else if (op === 'del') {
    patches = [replace(n === 1 && !html.includes(emptyMarker) ? emptyMarker : '')];
    current = Math.min(i, n - 2);
  } else if (op === 'move' && Number.isInteger(j) && j >= 0 && j < n) {
    if (j !== i) {
      const destination = sections[j].sourceCodeLocation;
      patches = [replace(''), insert(j < i ? destination.startOffset : destination.endOffset, sectionText(html, sections[i]))];
    }
    current = j;
  } else {
    throw invalid('ページ操作を確認してください。');
  }
  return { html: replaceRanges(html, patches), current };
}

export function replaceLegacyData(html, body) {
  const { legacy } = structure(html);
  if (!legacy) throw invalid('ストーリーボードの骨子HTMLを指定してください。');
  const current = legacyData(legacy);
  if ((current.rev ?? 0) !== body?.base) throw new WorkspaceError(409, '骨子が別の場所で更新されました。');
  const { data } = body;
  const layouts = ['cover', 'section', 'body', 'plain'];
  if (!data?.meta || typeof data.meta.id !== 'string' || !Array.isArray(data.pages) ||
      !data.pages.every(page => layouts.includes(page?.layout))) throw invalid('骨子データを確認してください。');
  const rev = Math.max(Date.now(), Number(current.rev ?? 0) + 1);
  const { startTag, endTag } = legacy.sourceCodeLocation;
  return {
    html: html.slice(0, startTag.endOffset) + JSON.stringify({ ...data, rev }).replaceAll('<', '\\u003c') + html.slice(endTag.startOffset),
    rev,
  };
}
