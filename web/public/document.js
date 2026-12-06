const maxHtmlSize = 12 * 1024 * 1024;

export function openDocument(html) {
  if (!html || html.length > maxHtmlSize) throw new Error('読み込めるHTMLは12 MBまでです。');
  const document = new DOMParser().parseFromString(html, 'text/html');
  const slides = [...document.querySelectorAll('section.slide')].filter(section => !section.parentElement.closest('section.slide'));
  if (!slides.length || !slides.every(section => section.parentElement === slides[0].parentElement)) {
    throw new Error('同じ親要素の中に section.slide が並んだHTMLを選んでください。');
  }
  return { document, slides };
}

function editableText(element, ignored) {
  const texts = [];
  const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    if (!walk.currentNode.parentElement.closest(ignored)) texts.push(walk.currentNode);
  }
  const first = texts.find(node => node.textContent.trim()) ?? texts[0];
  return {
    get value() {
      const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const current = [];
      while (walk.nextNode()) {
        if (!walk.currentNode.parentElement.closest(ignored)) current.push(walk.currentNode.textContent);
      }
      return current.join('').trim();
    },
    set(value) {
      for (const node of texts) node.textContent = '';
      if (first) first.textContent = value;
      else element.append(element.ownerDocument.createTextNode(value));
    },
  };
}

export function slideFields(slide) {
  const fields = [];
  const add = (element, id, label, ignored = 'script, style') => {
    if (!element) return;
    const field = editableText(element, ignored);
    fields.push({ id, label, element, read: () => field.value, write: field.set });
  };
  add(slide.querySelector('.ttl, .big, .tm, .st'), 'title', 'タイトル', '.sec, script, style');
  add(slide.querySelector('.lead'), 'message', 'メッセージ');
  add(slide.querySelector('.to'), 'recipient', '宛先');
  add(slide.querySelector('.dt, .td'), 'date', '日付');
  const body = slide.querySelector('.body');
  if (!body) return fields;
  const placeholder = body.querySelector('.sb-ph');
  if (placeholder) add(placeholder, 'placeholder', '中身の案');
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let number = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent.trim() || node.parentElement.closest('.sb-ph, script, style, template, title')) continue;
    number++;
    fields.push({
      id: 'text-' + number, label: '本文 ' + number, element: node.parentElement, node,
      read: () => node.textContent.trim(),
      write: value => { node.textContent = value; },
    });
  }
  return fields;
}

export function applyPageAction(deck, index, action, target) {
  const slide = deck.slides[index];
  if (action === 'add') {
    const blank = deck.document.createElement('section');
    blank.className = 'slide';
    blank.innerHTML = '<div class="ttl">新しいスライド</div><div class="lead"></div><div class="body"><div class="sb-ph"></div></div><div class="foot"></div>';
    slide.after(blank);
    deck.slides.splice(index + 1, 0, blank);
    return index + 1;
  }
  if (action === 'duplicate') {
    const copy = slide.cloneNode(true);
    slide.after(copy);
    deck.slides.splice(index + 1, 0, copy);
    return index + 1;
  }
  if (action === 'remove' && deck.slides.length > 1) {
    slide.remove();
    deck.slides.splice(index, 1);
    return Math.min(index, deck.slides.length - 1);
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

export function previewFrame(document, index) {
  const safe = document.cloneNode(true);
  const slides = [...safe.querySelectorAll('section.slide')].filter(section => !section.parentElement.closest('section.slide'));
  const activeSlide = slides[index];
  for (const node of safe.querySelectorAll('[data-storyboard-field], [contenteditable]')) {
    node.removeAttribute('data-storyboard-field');
    node.removeAttribute('contenteditable');
  }
  const areas = new Set();
  for (const field of slideFields(activeSlide)) {
    const element = field.element;
    if (areas.has(element) || (field.node && element.childNodes.length !== 1)) continue;
    areas.add(element);
    element.dataset.storyboardField = field.id;
  }
  safe.querySelectorAll('script, base, link, meta[http-equiv], iframe, object, embed, form, input, video, audio, [ping], animate, set').forEach(node => node.remove());
  safe.querySelectorAll('a, area').forEach(node => {
    node.removeAttribute('href');
    node.removeAttribute('xlink:href');
  });
  safe.querySelectorAll('*').forEach(node => {
    for (const { name } of [...node.attributes]) if (/^on/i.test(name)) node.removeAttribute(name);
  });
  // Keep the original layout wrappers, but never include other slides.
  slides.forEach((section, position) => { if (position !== index) section.remove(); });
  const policy = safe.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
  safe.head.prepend(policy);
  const layout = safe.createElement('style');
  layout.textContent = `html,body{margin:0!important;width:1280px;height:720px;overflow:hidden!important;background:white}
.deck{display:block!important;margin:0!important;padding:0!important}
section.slide{margin:0!important;box-shadow:none!important;zoom:1!important}
[contenteditable]{outline:0;cursor:text}
[contenteditable]:hover{box-shadow:0 0 0 2px rgba(174,163,225,.55)}
[contenteditable]:focus{box-shadow:0 0 0 3px #aea3e1}
[data-storyboard-field]:is(text,tspan){cursor:text}
svg.wire{pointer-events:none}
.ttl:empty::before{content:"タイトル";opacity:.35}
.lead:empty::before{content:"このページで伝えることを1文で";opacity:.35}
.sb-ph:empty::before{content:"中身のイメージ";opacity:.45}
.sb-svg-input{position:fixed;z-index:99;border:2px solid #7b4df0;border-radius:5px;background:white;color:#1a1a1a;padding:3px 7px;text-align:center}
.deck{counter-reset:pg ${slides.slice(0, index).filter(section => !section.classList.contains('memo-page')).length}!important}`;
  safe.head.append(layout);
  return serialize(safe);
}
