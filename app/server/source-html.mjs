import { parse, serializeOuter } from 'parse5';
import { WorkspaceError } from './local-store.mjs';

const emptyMarker = '<!-- slide-craft:slides -->';
const children = node => node.childNodes ?? [];
const attr = (node, key) => node.attrs?.find(item => item.name === key)?.value;
const classed = (node, name) => attr(node, 'class')?.split(/\s+/).includes(name);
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
  return { document, sections };
}

export function inspectSource(html, { sameParent = false } = {}) {
  if (!/section\b/i.test(html) && !html.includes(emptyMarker)) return null;
  const { sections } = structure(html);
  if (!sections.length && !html.includes(emptyMarker)) return null;
  if (sameParent && !sections.every(section => section.parentNode === sections[0].parentNode)) return null;
  return { count: sections.length, html };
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
