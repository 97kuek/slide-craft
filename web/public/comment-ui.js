import { api } from './api.js';
import { addNote, describeTarget, listNotes, notesPrompt, pathOf, removeNote, resolvePath, updateNote } from './notes.js';

const $ = id => document.getElementById(id);

const frameStyle = `
html[data-sb-commenting],html[data-sb-commenting] *{cursor:crosshair!important}
html[data-sb-commenting] [contenteditable]:hover{box-shadow:none!important}
.sb-hover{outline:2px solid rgba(73,48,188,.45)!important;outline-offset:3px}
.sb-picked{outline:2px solid #4930BC!important;outline-offset:3px}
section.slide.sb-hover,section.slide.sb-picked{outline-offset:-4px}
.sb-pins{position:fixed;inset:0;pointer-events:none;z-index:2147483000}
.sb-pin{position:absolute;pointer-events:auto;min-width:36px;height:36px;padding:0 7px;margin:-24px 0 0 -24px;box-sizing:border-box;
  border-radius:18px 18px 18px 4px;background:#4930BC;color:#fff;font:700 19px/36px "Noto Sans JP","Hiragino Sans",sans-serif;text-align:center;
  box-shadow:0 0 0 2px #fff,0 2px 6px rgba(36,32,54,.3);cursor:pointer!important;user-select:none}
.sb-pin:hover{background:#3c228e}
.sb-pin[aria-current=true]{box-shadow:0 0 0 2px #fff,0 0 0 5px rgba(73,48,188,.35)}`;

// The comment layer of the board: comment mode in the preview frames, numbered pins, the editor and the list.
export function createCommentLayer({ getDeck, findCard, choose, beforeChange, onChange, inform, saveNow }) {
  const toggle = $('comment-mode');
  const list = $('note-list');
  const editor = $('note-editor');
  const field = $('note-text');
  const label = $('note-target');
  const remove = $('note-delete');
  let commenting = false;
  let open = null; // { index, path, id }

  const enabled = () => Boolean(getDeck() && !getDeck().author);
  const frameOf = index => findCard(index)?.querySelector('iframe');

  function numbering() {
    const order = new Map();
    let number = 0;
    getDeck()?.slides.forEach(slide => listNotes(slide).forEach(note => order.set(note.id, ++number)));
    return order;
  }

  function setMode(next) {
    commenting = next && enabled();
    toggle.setAttribute('aria-pressed', String(commenting));
    toggle.classList.toggle('on', commenting);
    $('stage').classList.toggle('commenting', commenting);
    for (const frame of document.querySelectorAll('#slides iframe')) {
      const root = frame.contentDocument?.documentElement;
      if (!root) continue;
      if (commenting) root.dataset.sbCommenting = '';
      else delete root.dataset.sbCommenting;
      root.querySelectorAll('.sb-hover').forEach(node => node.classList.remove('sb-hover'));
    }
    if (!commenting && !open?.id) close();
  }

  function pickTarget(node) {
    const element = node?.closest?.('[data-sb-path]');
    return element && !element.closest('.sb-pins') ? element : null;
  }

  function attach(frame, card) {
    const doc = frame.contentDocument;
    if (!doc?.querySelector('section.slide') || doc.querySelector('style[data-sb-notes]')) return;
    const style = doc.createElement('style');
    style.dataset.sbNotes = '';
    style.textContent = frameStyle;
    doc.head.append(style);
    if (commenting) doc.documentElement.dataset.sbCommenting = '';
    const index = () => Number(card.dataset.index);
    let hovered = null;
    const view = doc.defaultView;
    view.addEventListener('pointermove', event => {
      if (!commenting) return;
      const target = pickTarget(event.target);
      if (target === hovered) return;
      hovered?.classList.remove('sb-hover');
      hovered = target;
      hovered?.classList.add('sb-hover');
    }, true);
    doc.addEventListener('pointerleave', () => { hovered?.classList.remove('sb-hover'); hovered = null; });
    for (const type of ['pointerdown', 'mousedown']) {
      view.addEventListener(type, event => {
        if (!commenting || event.target.closest?.('.sb-pin')) return;
        event.preventDefault();
        event.stopPropagation();
      }, true);
    }
    view.addEventListener('click', event => {
      const pin = event.target.closest?.('.sb-pin');
      if (pin) {
        event.preventDefault();
        event.stopPropagation();
        edit(index(), pin.dataset.note);
        return;
      }
      if (!commenting) return;
      event.preventDefault();
      event.stopPropagation();
      const target = pickTarget(event.target);
      if (!target) return;
      choose(index());
      start(index(), target.dataset.sbPath);
    }, true);
    renderPins(card);
  }

  function renderPins(card, order = numbering()) {
    const doc = card?.querySelector('iframe')?.contentDocument;
    const slide = getDeck()?.slides[Number(card?.dataset.index)];
    const root = doc?.querySelector('section.slide');
    // The preview may still be loading (about:blank); pins are drawn again once it has loaded.
    if (!doc?.body || !slide || !root) return;
    doc.querySelector('.sb-pins')?.remove();
    doc.querySelectorAll('.sb-picked').forEach(node => node.classList.remove('sb-picked'));
    const notes = listNotes(slide);
    const layer = doc.createElement('div');
    layer.className = 'sb-pins';
    const used = new Map();
    for (const note of notes) {
      const path = note.target ? pathOf(slide, note.target) : '';
      const element = (path !== null && doc.querySelector('[data-sb-path="' + path + '"]')) || root;
      const box = element.getBoundingClientRect();
      const key = Math.round(box.left) + ':' + Math.round(box.top);
      const stack = used.get(key) ?? 0;
      used.set(key, stack + 1);
      const pin = doc.createElement('span');
      pin.className = 'sb-pin';
      pin.dataset.note = note.id;
      pin.textContent = order.get(note.id);
      pin.title = note.text;
      pin.setAttribute('role', 'button');
      pin.setAttribute('aria-label', 'コメント ' + order.get(note.id) + '：' + note.text);
      const inset = element === root ? 30 : 0;
      pin.style.left = Math.min(1256, Math.max(24, box.left + inset + stack * 40)) + 'px';
      pin.style.top = Math.min(696, Math.max(24, box.top + inset)) + 'px';
      if (open?.id === note.id) pin.setAttribute('aria-current', 'true');
      layer.append(pin);
    }
    if (open && !open.id && open.index === Number(card.dataset.index)) {
      doc.querySelector('[data-sb-path="' + open.path + '"]')?.classList.add('sb-picked');
    }
    doc.body.append(layer);
  }

  function renderAllPins() {
    const order = numbering();
    for (const card of document.querySelectorAll('#slides .slide-card')) renderPins(card, order);
  }

  function renderList() {
    const active = getDeck();
    if (!active || active.author) {
      list.hidden = true;
      return;
    }
    list.hidden = false;
    const order = numbering();
    const items = [];
    active.slides.forEach((slide, index) => {
      for (const note of listNotes(slide)) {
        const { label: where } = describeTarget(slide, note.target);
        const item = document.createElement('li');
        item.className = 'note-item' + (open?.id === note.id ? ' cur' : '');
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'note-go';
        go.setAttribute('aria-label', 'コメント ' + order.get(note.id) + ' を開く');
        const badge = document.createElement('b');
        badge.textContent = order.get(note.id);
        const place = document.createElement('span');
        place.className = 'note-place';
        place.textContent = (index + 1) + 'ページ・' + where;
        const text = document.createElement('span');
        text.className = 'note-body';
        text.textContent = note.text;
        go.append(badge, place, text);
        go.addEventListener('click', () => edit(index, note.id));
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'ib note-remove';
        drop.setAttribute('aria-label', 'コメント ' + order.get(note.id) + ' を消す');
        drop.title = 'コメントを消す';
        drop.innerHTML = '<span class="icon icon-x" aria-hidden="true"></span>';
        drop.addEventListener('click', () => discard(index, note.id));
        item.append(go, drop);
        items.push(item);
      }
    });
    $('note-count').textContent = items.length ? items.length + '件' : '';
    $('copy-notes').disabled = !items.length;
    $('note-items').replaceChildren(...items);
    $('note-empty').hidden = Boolean(items.length);
  }

  function place(index, path) {
    const frame = frameOf(index);
    const slide = getDeck().slides[index];
    const element = frame?.contentDocument?.querySelector('[data-sb-path="' + path + '"]');
    const frameBox = frame?.getBoundingClientRect();
    const scale = frameBox ? frameBox.width / 1280 : 1;
    const box = element?.getBoundingClientRect();
    let left = 24;
    let top = 80;
    if (frameBox && box) {
      left = frameBox.left + box.left * scale;
      top = frameBox.top + box.bottom * scale + 8;
    }
    const width = Math.min(360, innerWidth - 24);
    editor.style.left = Math.max(12, Math.min(left, innerWidth - width - 12)) + 'px';
    editor.style.top = Math.max(12, Math.min(top, innerHeight - 90)) + 'px';
    const target = resolvePath(slide, path);
    const { label: name, text } = describeTarget(slide, target);
    label.textContent = name + (text ? '「' + text + '」' : '');
  }

  function show(state) {
    open = state;
    remove.hidden = !state.id;
    place(state.index, state.path);
    editor.hidden = false;
    renderAllPins();
    renderList();
    field.focus();
  }

  function start(index, path) {
    field.value = '';
    show({ index, path });
  }

  function edit(index, id) {
    const slide = getDeck()?.slides[index];
    const note = slide && listNotes(slide).find(item => item.id === id);
    if (!note) return;
    choose(index, true);
    field.value = note.text;
    const path = note.target ? pathOf(slide, note.target) : '';
    show({ index, path: path ?? '', id });
  }

  function close() {
    if (!open) return;
    open = null;
    editor.hidden = true;
    renderAllPins();
    renderList();
  }

  function widen(direction) {
    if (!open || open.id) return;
    const slide = getDeck().slides[open.index];
    const target = resolvePath(slide, open.path);
    if (direction === 'up') {
      if (!target || target === slide) return;
      open.history = [...(open.history ?? []), open.path];
      open.path = pathOf(slide, target.parentElement) ?? '';
    } else {
      if (!open.history?.length) return;
      open.path = open.history.pop();
    }
    place(open.index, open.path);
    renderAllPins();
  }

  function commit() {
    const text = field.value.trim();
    const state = open;
    if (!state) return;
    const slide = getDeck()?.slides[state.index];
    if (!slide) return close();
    if (!text) {
      if (state.id) discard(state.index, state.id);
      else close();
      return;
    }
    beforeChange();
    if (state.id) updateNote(slide, state.id, text);
    else addNote(slide, resolvePath(slide, state.path) ?? slide, text);
    onChange();
    close();
  }

  function discard(index, id) {
    const slide = getDeck()?.slides[index];
    if (!slide) return;
    beforeChange();
    removeNote(slide, id);
    onChange();
    if (open?.id === id) close();
    else { renderAllPins(); renderList(); }
  }

  const sendButton = $('copy-notes');
  let agents = [];

  function showListeners() {
    const who = agents.join('、');
    sendButton.classList.toggle('listening', Boolean(agents.length));
    sendButton.title = agents.length ? who + 'に送る' : 'AIに送る（受け取り待ちのAIはまだいません）';
    sendButton.setAttribute('aria-label', 'コメントをAIに送る');
  }

  async function checkListeners() {
    const path = getDeck()?.path;
    if (!path || document.hidden) return;
    try {
      agents = (await api('/api/notes/listeners?path=' + encodeURIComponent(path))).agents ?? [];
    } catch {
      agents = [];
    }
    showListeners();
  }
  setInterval(checkListeners, 8000);
  document.addEventListener('visibilitychange', checkListeners);

  async function sendPrompt() {
    const active = getDeck();
    if (!active) return;
    try {
      await saveNow();
      if (!active.path) {
        inform('資料を保存してから送ってください。');
        return;
      }
      const text = notesPrompt(active.slides, active.path);
      if (!text) return;
      // Sent comments leave the deck. Save that first, so the AI's edits to the file never meet a pending board save.
      const sent = active.slides.map(slide => listNotes(slide));
      beforeChange();
      active.slides.forEach((slide, index) => sent[index].forEach(note => removeNote(slide, note.id)));
      onChange();
      close();
      renderAllPins();
      renderList();
      await saveNow();
      let result;
      try {
        result = await api('/api/notes/send', 'POST', { path: active.path, prompt: text });
      } catch (error) {
        beforeChange();
        active.slides.forEach((slide, index) => sent[index].forEach(note => addNote(slide, note.target ?? slide, note.text)));
        onChange();
        renderAllPins();
        renderList();
        throw error;
      }
      inform(result.delivered
        ? result.agent + 'に送りました。'
        : '送信を預かりました。AIが受け取り待ちを始めると届きます。');
      checkListeners();
    } catch (error) {
      inform(error.message || '送れませんでした。');
    }
  }

  toggle.addEventListener('click', () => setMode(!commenting));
  sendButton.addEventListener('click', sendPrompt);
  $('note-save').addEventListener('click', commit);
  remove.addEventListener('click', () => open?.id && discard(open.index, open.id));
  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commit(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (!field.value && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      widen(event.key === 'ArrowUp' ? 'up' : 'down');
    }
  });
  document.addEventListener('pointerdown', event => {
    if (open && !editor.contains(event.target) && !event.target.closest?.('#note-list')) close();
  });

  return {
    attach,
    renderPins,
    renderAllPins,
    renderList,
    refresh() { renderAllPins(); renderList(); checkListeners(); },
    isCommenting: () => commenting,
    setMode,
    reset() { open = null; editor.hidden = true; setMode(false); agents = []; showListeners(); setTimeout(checkListeners, 300); },
  };
}
