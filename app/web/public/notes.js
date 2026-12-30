// Comments for yourself and for Claude Code / Codex, kept inside the slide HTML so they move with their page.
//
//   <section class="slide">
//     <div class="lead" data-sb-note="n1a2b">…</div>
//     <template class="sb-notes"><p data-note="n1a2b">ここをもっと短く</p></template>
//   </section>
//
// The comment text lives in a <template> (never rendered). The commented element carries data-sb-note with the
// comment ids. A comment whose id is on no element is a comment on the whole page. Exports remove both.

const holderSelector = ':scope > template.sb-notes';

function holder(slide, create = false) {
  let node = slide.querySelector(holderSelector);
  if (!node && create) {
    node = slide.ownerDocument.createElement('template');
    node.className = 'sb-notes';
    slide.append(node);
  }
  return node;
}

function ids(element) {
  return (element.getAttribute('data-sb-note') ?? '').split(/\s+/).filter(Boolean);
}

function setIds(element, list) {
  if (list.length) element.setAttribute('data-sb-note', list.join(' '));
  else element.removeAttribute('data-sb-note');
}

function newId(document) {
  for (;;) {
    const id = 'n' + crypto.randomUUID().slice(0, 6);
    if (!document.querySelector('[data-sb-note~="' + id + '"]')) return id;
  }
}

export function listNotes(slide) {
  const node = holder(slide);
  if (!node) return [];
  const targets = new Map();
  for (const element of slide.querySelectorAll('[data-sb-note]')) {
    if (element.closest('section.slide') !== slide) continue;
    for (const id of ids(element)) if (!targets.has(id)) targets.set(id, element);
  }
  return [...node.content.querySelectorAll('[data-note]')].map(entry => ({
    id: entry.dataset.note, text: entry.textContent, target: targets.get(entry.dataset.note) ?? null,
  }));
}

export function addNote(slide, target, text) {
  const document = slide.ownerDocument;
  const id = newId(document);
  const entry = document.createElement('p');
  entry.dataset.note = id;
  entry.textContent = text;
  holder(slide, true).content.append(entry);
  if (target && target !== slide) setIds(target, [...ids(target), id]);
  return id;
}

export function updateNote(slide, id, text) {
  const entry = holder(slide)?.content.querySelector('[data-note="' + id + '"]');
  if (entry) entry.textContent = text;
}

export function removeNote(slide, id) {
  const node = holder(slide);
  node?.content.querySelector('[data-note="' + id + '"]')?.remove();
  for (const element of slide.querySelectorAll('[data-sb-note~="' + id + '"]')) setIds(element, ids(element).filter(item => item !== id));
  if (node && !node.content.querySelector('[data-note]')) node.remove();
}

// Remove every comment from a copy of the document before it leaves the board (HTML, PDF, PowerPoint, slide view).
export function stripNotes(document) {
  document.querySelectorAll('template.sb-notes').forEach(node => node.remove());
  document.querySelectorAll('[data-sb-note]').forEach(node => node.removeAttribute('data-sb-note'));
  return document;
}

// Element paths let a click in a preview frame find the same element in the board's document.
export function pathOf(slide, element) {
  const steps = [];
  for (let node = element; node && node !== slide; node = node.parentElement) {
    if (!node.parentElement) return null;
    steps.unshift([...node.parentElement.children].indexOf(node));
  }
  return steps.join('.');
}

export function resolvePath(slide, path) {
  if (path === '') return slide;
  let node = slide;
  for (const step of String(path ?? '').split('.')) {
    node = node?.children[Number(step)];
    if (!node) return null;
  }
  return node;
}

export function markPaths(slide) {
  for (const element of slide.querySelectorAll('*')) {
    if (element.closest('svg') && element.tagName.toLowerCase() !== 'svg') continue;
    element.dataset.sbPath = pathOf(slide, element);
  }
  slide.dataset.sbPath = '';
}

const names = [
  ['.ttl, .big, .tm, .st', 'タイトル'], ['.lead', 'メッセージ'], ['.sb-ph', '中身の案'], ['.to', '宛先'], ['.dt, .td', '日付'],
  ['th', '表の見出し'], ['td', '表のセル'], ['tr', '表の行'], ['table', '表'], ['svg', '図'], ['img', '画像'],
  ['li', '箇条書きの項目'], ['ul, ol', '箇条書き'], ['.foot', 'フッター'],
];

export function describeTarget(slide, target) {
  if (!target || target === slide) return { label: 'ページ全体', text: '' };
  const match = names.find(([selector]) => target.matches(selector));
  const text = (target.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { label: match?.[1] ?? '要素', text: text.length > 60 ? text.slice(0, 60) + '…' : text };
}

function pageTitle(slide) {
  const node = slide.querySelector('.ttl, .big, .tm, .st');
  if (!node) return '';
  const copy = node.cloneNode(true);
  copy.querySelectorAll('.sec').forEach(label => label.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

// Plain text for any CLI agent: where each comment points and what it says.
export function notesPrompt(slides, path) {
  const lines = [];
  let number = 0;
  slides.forEach((slide, index) => {
    for (const note of listNotes(slide)) {
      const { label, text } = describeTarget(slide, note.target);
      const title = pageTitle(slide);
      const place = (index + 1) + 'ページ目' + (title ? '「' + title + '」' : '') + 'の' + label + (text ? '（今の文字：「' + text + '」）' : '');
      lines.push(++number + '. ' + place, '   ' + note.text.replace(/\n/g, '\n   '));
    }
  });
  if (!number) return '';
  return [
    '次のスライドHTMLに付けたコメントに対応してください。',
    'ファイル：' + (path ?? '（保存前のため、パスはまだありません）'),
    '場所は、ページ番号と要素の種類、今の文字で示しています。送ったコメントはボードが資料から消しています。',
    '',
    ...lines,
  ].join('\n');
}
