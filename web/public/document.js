import { syncChart } from './chart-values.js';
import { syncSlideChrome } from './slide-chrome.js';
import { markPaths } from './notes.js';

const maxHtmlSize = 12 * 1024 * 1024;
export const outlineTitleClasses = ['ttl', 'big', 'tm', 'st'];
const trackedText = new WeakSet();
const outlineTitleSelector = outlineTitleClasses.map(name => '.' + name).join(', ');

export function openDocument(html, { direct = false } = {}) {
  if (!html || (!direct && html.length > maxHtmlSize)) throw new Error('読み込めるHTMLは12 MBまでです。');
  const document = new DOMParser().parseFromString(html, 'text/html');
  const slides = [...document.querySelectorAll('section.slide')].filter(section => !section.parentElement.closest('section.slide'));
  const comments = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  let anchor = null;
  while (comments.nextNode()) {
    if (comments.currentNode.nodeValue.trim() === 'slide-craft:slides') {
      anchor = comments.currentNode;
      break;
    }
  }
  if (!slides.length && !anchor) throw new Error('編集できるスライドが見つかりません。');
  if (!direct && !slides.every(section => section.parentElement === slides[0].parentElement)) {
    throw new Error('同じ親要素の中に section.slide が並んだHTMLを選んでください。');
  }
  document.querySelectorAll('[data-sc-chart]').forEach(syncChart);
  syncSlideChrome(document, slides);
  return { document, slides, anchor };
}

const isBreak = node => node?.nodeType === 1 && node.localName === 'br';
const isLinePart = node => node?.nodeType === 3 || isBreak(node);

// A <br> is a line break inside one field: it reads as \n and \n writes back as <br>.
function readLines(nodes) {
  const lines = [''];
  for (const node of nodes) {
    if (isBreak(node)) lines.push('');
    else lines[lines.length - 1] += node.textContent;
  }
  if (lines.length === 1) return lines[0].trim();
  return lines.map(line => line.replace(/\s+/g, ' ').trim()).join('\n').trim();
}

export function lineNodes(document, value) {
  const nodes = [];
  String(value).split('\n').forEach((line, index) => {
    if (index) nodes.push(document.createElement('br'));
    nodes.push(document.createTextNode(line));
  });
  return nodes;
}

// Replaces nodes (siblings in order) with the lines of value, reusing the first text node.
function writeLines(nodes, value) {
  const first = nodes.find(node => node.nodeType === 3);
  const lines = lineNodes(first?.ownerDocument ?? nodes[0].ownerDocument, value);
  if (first) {
    first.textContent = lines[0].textContent;
    lines[0] = first;
  }
  const mark = nodes[0].ownerDocument.createComment('');
  nodes[0].before(mark);
  for (const node of nodes) node.remove();
  mark.replaceWith(...lines);
  return lines;
}

export function editableText(element, ignored) {
  const parts = () => {
    const found = [];
    const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if (!isLinePart(node)) continue;
      if (!(node.nodeType === 3 ? node.parentElement : node).closest(ignored)) found.push(node);
    }
    return found;
  };
  return {
    get value() {
      return readLines(parts());
    },
    set(value) {
      const current = parts();
      const texts = current.filter(node => node.nodeType === 3);
      const flat = current.every(node => node.parentNode === element);
      if (current.length && flat) {
        const start = texts.find(node => node.textContent.trim()) ?? current[0];
        writeLines(current.slice(current.indexOf(start)), value);
        for (const node of current.slice(0, current.indexOf(start))) node.remove();
        return;
      }
      if (!current.length) {
        element.append(...lineNodes(element.ownerDocument, value));
        return;
      }
      const first = texts.find(node => node.textContent.trim()) ?? texts[0];
      for (const node of texts) node.textContent = '';
      if (first) writeLines([first], value);
      else element.append(...lineNodes(element.ownerDocument, value));
    },
  };
}

// Text nodes joined by <br> siblings, such as a<br>b, form one field.
function lineRun(node) {
  let start = node;
  while (isLinePart(start.previousSibling)) start = start.previousSibling;
  const run = [];
  for (let item = start; isLinePart(item); item = item.nextSibling) run.push(item);
  return run.some(isBreak) ? run : null;
}

export function slideFields(slide) {
  const fields = [];
  const add = (element, id, label, ignored = 'script, style') => {
    if (!element) return;
    const field = editableText(element, ignored);
    fields.push({ id, label, element, read: () => field.value, write: field.set });
  };
  add(slide.querySelector(outlineTitleSelector), 'title', 'タイトル', '.sec, script, style');
  add(slide.querySelector('.lead'), 'message', 'メッセージ');
  add(slide.querySelector('.to'), 'recipient', '宛先');
  add(slide.querySelector('.dt, .td'), 'date', '日付');
  add(slide.querySelector('.sb-ph'), 'placeholder', '中身の案');
  const allocated = fields.map(field => field.element);
  const walker = slide.ownerDocument.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  const done = new Set();
  let number = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (done.has(node)) continue;
    if (node.parentElement.closest('[data-slide-craft-generated], .pptx-equation, script, base, style, link, template, title, iframe, object, embed, form, input, video, audio, [ping], animate, set')) continue;
    if (node.parentElement.closest('[data-sc-unit], .sc-pending, [data-sc-chart] meter')) continue;
    if (allocated.some(element => element.contains(node))) continue;
    number++;
    const run = node.parentElement.closest('svg') ? null : lineRun(node);
    if (run) {
      run.forEach(item => done.add(item));
      if (!readLines(run) && !run.some(item => trackedText.has(item))) continue;
      run.forEach(item => { if (item.nodeType === 3) trackedText.add(item); });
      let nodes = run;
      fields.push({
        id: 'text-' + number, label: '本文 ' + number, element: node.parentElement, node,
        get nodes() { return nodes; },
        read: () => readLines(nodes),
        write: value => { nodes = writeLines(nodes, value); nodes.forEach(item => { if (item.nodeType === 3) trackedText.add(item); }); },
      });
      continue;
    }
    if (!node.textContent.trim() && !trackedText.has(node)) continue;
    trackedText.add(node);
    let nodes = [node];
    fields.push({
      id: 'text-' + number, label: '本文 ' + number, element: node.parentElement, node,
      get nodes() { return nodes; },
      read: () => readLines(nodes),
      write: value => {
        if (nodes.length === 1 && !String(value).includes('\n')) { node.textContent = value; return; }
        nodes = writeLines(nodes, value);
        nodes.forEach(item => { if (item.nodeType === 3) trackedText.add(item); });
      },
    });
  }
  return fields;
}

export function repeatableSlide(slides) {
  const content = slides.filter(slide => !slide.matches('.cover, .title-slide, .section, .memo-page'));
  return content.find(slide => slide.hasAttribute('data-storyboard-repeat')) ??
    content.find(slide => slide.querySelector('.ttl') && slide.querySelector('.lead')) ??
    content[0];
}

export function createPage(document, layout, { title = '', message = '', evidence = '' } = {}) {
  const page = layout?.cloneNode(true) ?? document.createElement('section');
  delete page.dataset.slideCraftOverrides;
  if (!layout) {
    page.className = 'slide';
    page.innerHTML = '<div class="ttl"></div><div class="lead"></div><div class="body"><div class="sb-ph"></div></div><div class="foot"></div>';
  }
  let heading = page.querySelector('.ttl');
  if (!heading) {
    heading = page.querySelector('h1, h2, h3');
    if (!heading) {
      heading = document.createElement('div');
      page.prepend(heading);
    }
    heading.classList.add('ttl');
  }
  if (!page.querySelector('.lead')) {
    const lead = document.createElement('div');
    lead.className = 'lead';
    heading.after(lead);
  }
  if (!page.querySelector('.sb-ph')) {
    const placeholder = document.createElement('div');
    placeholder.className = 'sb-ph';
    (page.querySelector('.body') ?? page).append(placeholder);
  }
  const fields = new Map(slideFields(page).map(field => [field.id, field]));
  editableText(heading, '.sec, script, style').set(title);
  fields.get('message').write(message);
  fields.get('placeholder').write(evidence);
  return page;
}

const pageLayout = 'template[data-slide-craft-page-layout]';

export function rememberPageLayout(document, layout) {
  if (!layout || document.head.querySelector(pageLayout)) return;
  const template = document.createElement('template');
  template.setAttribute('data-slide-craft-page-layout', '');
  const page = createPage(document, layout);
  resetExample(page);
  template.content.append(page);
  document.head.append(template);
}

export function namedPageLayouts(document) {
  return [...document.head.querySelectorAll('template[data-slide-craft-layout]')]
    .map(template => ({ label: template.dataset.slideCraftLayout, slide: template.content.querySelector('section.slide') }))
    .filter(({ label, slide }) => label && slide);
}

function resetExample(slide) {
  slide.querySelectorAll('[data-storyboard-example]').forEach(node => node.remove());
  for (const field of slide.querySelectorAll('[data-storyboard-example-text]')) {
    field.textContent = field.dataset.storyboardExampleText;
    delete field.dataset.storyboardExampleText;
  }
  slide.querySelectorAll('[data-sc-chart]').forEach(syncChart);
}

export function prepareTemplateSlides(document, slides) {
  const named = slides.filter(slide => slide.dataset.storyboardLayout?.trim());
  const sample = repeatableSlide(slides);
  if (!named.length) {
    rememberPageLayout(document, sample);
    return slides;
  }

  const cover = named.find(slide => slide.matches('.cover, .title-slide'));
  const defaultPage = sample ?? cover ?? named[0];
  const existing = new Set(namedPageLayouts(document).map(({ label }) => label));
  for (const slide of named) {
    const label = slide.dataset.storyboardLayout.trim();
    if (!existing.has(label)) {
      const template = document.createElement('template');
      template.dataset.slideCraftLayout = label;
      const layout = slide === sample ? createPage(document, slide, { title: '新しいスライド' }) : slide.cloneNode(true);
      delete layout.dataset.storyboardLayout;
      delete layout.dataset.slideCraftOverrides;
      layout.dataset.storyboardPageName = label;
      resetExample(layout);
      template.content.append(layout);
      document.head.append(template);
      existing.add(label);
    }
    delete slide.dataset.storyboardLayout;
    if (slide !== defaultPage && slide !== cover) slide.remove();
  }
  if (sample && named.includes(sample)) {
    resetExample(sample);
    for (const field of slideFields(sample)) {
      if (['title', 'message', 'placeholder'].includes(field.id)) field.write('');
    }
  }
  if (cover) {
    resetExample(cover);
    for (const field of slideFields(cover)) {
      if (field.id === 'title') field.write('新しい資料');
      else if (field.id === 'message') field.write('');
    }
  }
  rememberPageLayout(document, sample);
  const remaining = slides.filter(slide => slide.isConnected);
  for (const slide of remaining) {
    if (slide !== cover && slide !== sample) resetExample(slide);
  }
  syncSlideChrome(document, remaining);
  return remaining;
}

export function applyPageAction(deck, index, action, target) {
  const slide = deck.slides[index];
  if (action === 'add') {
    const layout = deck.document.head.querySelector(pageLayout)?.content.querySelector('section.slide');
    const blank = target?.cloneNode(true) ?? createPage(deck.document, layout, { title: '新しいスライド' });
    if (deck.author && blank.dataset.storyboardLayout) {
      blank.dataset.storyboardPageName = blank.dataset.storyboardLayout;
      delete blank.dataset.storyboardLayout;
    }
    if (slide) slide.after(blank);
    else deck.anchor.before(blank);
    const position = slide ? index + 1 : 0;
    deck.slides.splice(position, 0, blank);
    return position;
  }
  if (action === 'duplicate') {
    const copy = slide.cloneNode(true);
    slide.after(copy);
    deck.slides.splice(index + 1, 0, copy);
    return index + 1;
  }
  if (action === 'remove') {
    if (deck.slides.length === 1 && !deck.anchor) {
      deck.anchor = deck.document.createComment(' slide-craft:slides ');
      slide.after(deck.anchor);
    }
    slide.remove();
    deck.slides.splice(index, 1);
    return Math.max(0, Math.min(index, deck.slides.length - 1));
  }
  const next = action === 'move' ? target : index + (action === 'up' ? -1 : action === 'down' ? 1 : 0);
  if (next !== index && deck.slides[next]) {
    if (next < index) deck.slides[next].before(slide);
    else deck.slides[next].after(slide);
    deck.slides.splice(index, 1);
    deck.slides.splice(next, 0, slide);
    return next;
  }
  return index;
}

export function serialize(document) {
  const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : '<!doctype html>';
  return doctype + '\n' + document.documentElement.outerHTML;
}

const unsafeNodes = 'script, base, link, meta[http-equiv], iframe, object, embed, form, input, video, audio, [ping], animate, set';

// Strips anything that could run code, load from elsewhere or stay editable, inside root (an element or a document).
function sanitize(root) {
  const all = root.nodeType === Node.ELEMENT_NODE ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
  for (const node of all) {
    if (node !== root && !root.contains(node)) continue; // inside a node removed above
    if (node.matches(unsafeNodes)) {
      node.remove();
      continue;
    }
    node.removeAttribute('data-storyboard-field');
    node.removeAttribute('contenteditable');
    if (node.matches('a, area')) {
      node.removeAttribute('href');
      node.removeAttribute('xlink:href');
    }
    for (const { name } of [...node.attributes]) if (/^on/i.test(name)) node.removeAttribute(name);
  }
  return root;
}

function addPolicy(document) {
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data: " +
    new URL('/fonts/noto-sans-jp/files/', location.origin).href + "; base-uri 'none'; form-action 'none'";
  document.head.prepend(policy);
}

function safePreviewDocument(document) {
  const safe = sanitize(document.cloneNode(true));
  addPolicy(safe);
  return safe;
}

const topSlides = document => [...document.querySelectorAll('section.slide')].filter(section => !section.parentElement.closest('section.slide'));

export function presentationFrame(document) {
  const safe = safePreviewDocument(document);
  for (const slide of safe.querySelectorAll('section.slide')) {
    if (!slide.parentElement.closest('section.slide')) slide.setAttribute('data-slide-view-page', '');
  }
  const layout = safe.createElement('style');
  layout.textContent = `html,body{margin:0!important;background:#e9e6ee!important}
body{padding:16px}
.deck{padding:0!important;gap:0!important}
section[data-slide-view-page]{margin:0 auto 16px!important;zoom:min(1,calc((100vw - 32px) / 1280px))!important}`;
  safe.head.append(layout);
  return serialize(safe);
}

// Builds one-slide preview documents. The deck is copied and cleaned once; each preview then adds only its own
// slide, so building every page costs about as much as copying the deck once (it used to copy it per page).
// Board previews leave out the page counter (the board sets it on the loaded frame), so a page's preview stays the
// same when pages before it move and its frame does not have to reload.
export function createPreviewBuilder(document, { editing = true, counter = !editing } = {}) {
  const shell = document.cloneNode(false);
  shell.append(...[...document.childNodes].map(node => node.cloneNode(true)));
  const originals = topSlides(document);
  const slots = topSlides(shell).map(slide => {
    const slot = shell.createComment('slide');
    slide.replaceWith(slot);
    return slot;
  });
  sanitize(shell);
  addPolicy(shell);
  const layout = shell.createElement('style');
  const base = `html,body{margin:0!important;width:1280px;height:720px;overflow:hidden!important;background:white}
.deck{display:block!important;margin:0!important;padding:0!important}
section.slide{margin:0!important;box-shadow:none!important;zoom:1!important}
[contenteditable]{outline:0;cursor:text}
[contenteditable]:hover{box-shadow:0 0 0 2px rgba(174,163,225,.55)}
[contenteditable]:focus{outline:1px solid #aea3e1;outline-offset:2px}
html[data-pointer] [contenteditable]:focus{outline:none;box-shadow:none}
[data-storyboard-field]:is(text,tspan){cursor:text}
svg.wire{pointer-events:none}
${editing ? `
.ttl:empty::before{content:"タイトル";opacity:.35}
.lead:empty::before{content:"このページで伝えることを1文で";opacity:.35}
.sb-ph:empty::before{content:"中身のイメージ";opacity:.45}
.sb-svg-input{position:fixed;z-index:99;border:2px solid #7b4df0;border-radius:5px;background:white;color:#1a1a1a;padding:3px 7px;text-align:center}` : ''}`;
  shell.head.append(layout);
  const before = [];
  originals.reduce((count, slide, index) => { before[index] = count; return count + (slide.classList.contains('memo-page') ? 0 : 1); }, 0);
  return index => {
    const original = originals[index];
    if (!original) return '';
    const slide = shell.importNode(original, true);
    if (editing) markPaths(slide);
    sanitize(slide);
    const areas = new Set();
    for (const field of slideFields(slide)) {
      const element = field.element;
      const nodes = field.nodes ?? (field.node ? [field.node] : null);
      // An editable field keeps its spaces and newlines, so lines split by <br> drop the source indentation.
      if (nodes?.some(isBreak)) {
        nodes.forEach((node, index) => {
          if (node.nodeType !== 3) return;
          let text = node.textContent.replace(/\s+/g, ' ');
          if (!index || isBreak(nodes[index - 1])) text = text.trimStart();
          if (index === nodes.length - 1 || isBreak(nodes[index + 1])) text = text.trimEnd();
          node.textContent = text;
        });
      }
      if (nodes && element.childNodes.length !== nodes.length) {
        if (element.closest('svg') && !element.closest('foreignObject')) continue;
        const part = shell.createElement('span');
        nodes[0].replaceWith(part);
        part.append(...nodes);
        part.dataset.storyboardField = field.id;
        continue;
      }
      if (areas.has(element)) continue;
      areas.add(element);
      element.dataset.storyboardField = field.id;
    }
    layout.textContent = base + (counter ? '\n.deck{counter-reset:pg ' + before[index] + '!important}' : '');
    slots[index].before(slide);
    const html = serialize(shell);
    slide.remove();
    return html;
  };
}
