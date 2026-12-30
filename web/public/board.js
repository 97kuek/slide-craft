import { percentage, syncChart } from './chart-values.js';
import { applyPageAction, createPreviewBuilder, editableText, lineNodes, namedPageLayouts, slideFields } from './document.js';
import { createCommentLayer } from './comment-ui.js';
import { syncSlideChrome } from './slide-chrome.js';

const $ = id => document.getElementById(id);
const memo = slide => slide.classList.contains('memo-page');
const cover = slide => slide.matches('.cover,.title-slide');
const section = slide => slide.classList.contains('section');

export function icon(name) {
  const span = document.createElement('span');
  span.className = 'icon icon-' + name;
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function control(name, label, action, css = 'ib') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = css;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.addEventListener('click', action);
  return button;
}

function preferences() {
  const defaults = { mode: 'grid', columns: 2, panel: !matchMedia('(max-width: 640px)').matches };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('storyboard-view') || '{}') };
  } catch {
    return defaults;
  }
}

export function createBoard({ getDeck, beforeChange, onChange, replaySaved, inform, saveShortcut, onSelection, onPreview, saveNow = () => Promise.resolve() }) {
  const ui = preferences();
  const cards = $('slides');
  const stage = $('stage');
  const messages = $('messages');
  const cardBySlide = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0;
  let version = 0;
  let zoomed = null;
  let backdrop;
  let placeholder;
  let dragging = null;
  let dropTarget = null;
  const history = [];
  const future = [];
  const undoPage = $('undo-page-action');
  const redoPage = $('redo-page-action');
  let lastText;
  let layoutPicker;

  function syncUndo() {
    const active = getDeck();
    undoPage.disabled = !active || active.blocked || active.undoing || (active.id ? !active.canUndo && !active.dirty : !history.length);
    redoPage.disabled = !active || active.blocked || active.undoing || (active.id ? !active.canRedo || active.dirty || Boolean(active.saving) : !future.length);
  }

  function remember(entry) {
    future.length = 0;
    history.push(entry);
    if (history.length > 50) history.shift();
  }

  function clearHistory() {
    history.length = 0;
    future.length = 0;
    lastText = null;
    syncUndo();
  }
  const measure = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      target.style.setProperty('--s', (contentRect.width / 1280).toString());
    }
  });

  function savePreferences() {
    try { localStorage.setItem('storyboard-view', JSON.stringify(ui)); } catch {}
  }

  function titleOf(slide) {
    const fields = slideFields(slide);
    return fields.find(field => field.id === 'title')?.read() || '';
  }

  function cardLabel(card, slide, index) {
    const title = titleOf(slide);
    const layout = slide.dataset.storyboardLayout || slide.dataset.storyboardPageName;
    const selector = card.querySelector('.selector');
    selector.setAttribute('aria-label', (index + 1) + 'ページ目' + (title ? ' ' + title : ''));
    selector.querySelector('.selector-title').textContent = ' ' + (layout || (memo(slide) ? '社内メモ' : cover(slide) ? '表紙' : section(slide) ? '章扉' : '本文'));
  }

  function closeLayoutPicker() {
    if (!layoutPicker) return;
    layoutPicker.anchor.setAttribute('aria-expanded', 'false');
    layoutPicker.options.remove();
    layoutPicker = null;
  }

  function pageLayouts(active) {
    const saved = namedPageLayouts(active.document);
    if (!active.author) return saved;
    const seen = new Set();
    const layouts = active.slides.flatMap(slide => {
      const label = slide.dataset.storyboardLayout?.trim();
      if (!label || seen.has(label)) return [];
      seen.add(label);
      return [{ slide, label }];
    });
    return layouts.length ? [{ slide: null, label: '空白ページ' }, ...layouts] : saved;
  }

  function addPage(index, anchor) {
    const entries = pageLayouts(getDeck());
    if (!entries.length) {
      pageAction(index, 'add');
      return;
    }
    const wasOpen = layoutPicker?.anchor === anchor;
    closeLayoutPicker();
    if (wasOpen) return;
    const options = document.createElement('div');
    options.className = 'page-layout-options';
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', '追加するスライドの型');
    for (const { slide, label } of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => {
        pageAction(index, 'add', slide);
        findCard(current)?.querySelector('.selector').focus();
      });
      options.append(button);
    }
    anchor.setAttribute('aria-expanded', 'true');
    anchor.after(options);
    layoutPicker = { anchor, options };
    options.firstElementChild.focus();
  }

  function createCard(slide, index) {
    const card = document.createElement('article');
    card.className = 'cd slide-card';
    card.dataset.index = index;
    const position = () => Number(card.dataset.index);
    const bar = document.createElement('header');
    const handle = control('grip-vertical', 'ページを並べ替え（上下キーでも移動）', () => {}, 'hd');
    handle.draggable = true;
    handle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      pageAction(position(), event.key === 'ArrowUp' ? 'up' : 'down');
      findCard(current)?.querySelector('.hd').focus();
    });
    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'selector';
    const number = document.createElement('b');
    number.className = 'no';
    number.textContent = index + 1;
    const label = document.createElement('span');
    label.className = 'selector-title kd';
    select.append(number, label);
    select.addEventListener('click', () => choose(position()));
    const spacer = document.createElement('span');
    spacer.className = 'x';
    const zoom = control('maximize-2', 'スライドを拡大', () => toggleZoom(position()));
    zoom.classList.add('zoom-control');
    zoom.append(icon('minimize-2'));
    const duplicate = control('copy', 'ページを複製', () => pageAction(position(), 'duplicate'));
    const remove = control('trash-2', 'ページを削除', () => pageAction(position(), 'remove'), 'ib remove-slide');
    bar.append(handle, select, spacer, zoom, duplicate, remove);

    const viewport = document.createElement('div');
    viewport.className = 'fr';
    const frame = document.createElement('iframe');
    frame.title = (index + 1) + 'ページ目のプレビュー';
    // The parent edits the preview DOM. Uploaded script execution stays disabled.
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.referrerPolicy = 'no-referrer';
    frame.loading = getDeck().author ? 'eager' : 'lazy';
    frame.addEventListener('load', () => setupFrame(frame, card));
    viewport.append(frame);
    viewport.addEventListener('click', () => choose(position()));
    const add = control('plus', 'この後ろにページを追加', () => addPage(position(), add), 'ins');
    if (pageLayouts(getDeck()).length) add.setAttribute('aria-expanded', 'false');
    card.append(bar, viewport, add);
    cardLabel(card, slide, index);
    measure.observe(viewport);
    return card;
  }

  function messageCell(field, index) {
    const cell = document.createElement('div');
    cell.className = 'e' + (field.id === 'title' ? ' pt' : '');
    cell.dataset.field = field.id;
    cell.dataset.ph = field.label;
    cell.setAttribute('role', 'textbox');
    cell.setAttribute('aria-label', field.label);
    cell.contentEditable = 'plaintext-only';
    cell.spellcheck = false;
    cell.textContent = field.read();
    cell.addEventListener('focus', () => choose(index));
    cell.addEventListener('input', () => updateField(index, field.id, cell.innerText, cell));
    cell.addEventListener('keydown', event => {
      if (event.key === 'Escape') cell.blur();
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      const all = [...messages.querySelectorAll('.e')];
      const next = all[all.indexOf(cell) + 1];
      if (next) next.focus();
      else cell.blur();
    });
    return cell;
  }

  function renderMessages() {
    if (getDeck().author) {
      messages.replaceChildren();
      return;
    }
    const rows = getDeck().slides.flatMap((slide, index) => {
      if (cover(slide) || memo(slide)) return [];
      if (section(slide)) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'ps';
        row.dataset.messageFor = index;
        row.textContent = [slide.querySelector('.no')?.textContent.trim(), titleOf(slide)].filter(Boolean).join('　');
        row.addEventListener('click', () => choose(index, true));
        return [row];
      }
      const row = document.createElement('div');
      row.className = 'pm';
      row.dataset.messageFor = index;
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'n';
      go.textContent = index + 1;
      go.setAttribute('aria-label', (index + 1) + 'ページ目へ移動');
      go.addEventListener('click', () => choose(index, true));
      const cells = document.createElement('div');
      cells.className = 'pb';
      for (const field of slideFields(slide).filter(field => field.id === 'title' || field.id === 'message')) {
        cells.append(messageCell(field, index));
      }
      row.append(go, cells);
      return [row];
    });
    messages.replaceChildren(...rows);
  }

  function findCard(index) {
    return cards.querySelector('.slide-card[data-index="' + index + '"]');
  }

  function frameField(frame, id) {
    return frame?.contentDocument?.querySelector('[data-storyboard-field="' + id + '"]');
  }

  function setFrameField(element, id, value) {
    if (!element) return;
    if (element.closest('.pptx-import')) {
      editableText(element, 'script, style').set(value);
      return;
    }
    if (id === 'title' && element.querySelector('.sec')) {
      const sectionLabel = element.querySelector('.sec');
      element.replaceChildren(sectionLabel, ...lineNodes(element.ownerDocument, value));
    } else {
      element.replaceChildren(...lineNodes(element.ownerDocument, value));
    }
  }

  function readFrameField(element, id) {
    if (id === 'title' && element.querySelector('.sec')) {
      const copy = element.cloneNode(true);
      copy.querySelectorAll('.sec').forEach(section => section.remove());
      return copy.textContent;
    }
    return element.innerText ?? element.textContent;
  }

  function updateField(index, id, value, source) {
    const active = getDeck();
    const slide = active?.slides[index];
    if (!slide || active.blocked) return;
    const field = slideFields(slide).find(item => item.id === id);
    if (!field || active.undoing) return;
    const chart = field.element.closest('[data-sc-chart]');
    if (field.element.matches('[data-sc-number]')) {
      const result = percentage(value);
      if (result === undefined) return;
      value = result === null ? '—' : String(result);
    }
    if (field.read() === value.trim()) return;
    const time = performance.now();
    if (lastText?.slide !== slide || time - lastText.time > 600) {
      if (active.id && lastText?.slide !== slide) beforeChange();
      if (!active.id) remember({ type: 'text', slide, copy: slide.cloneNode(true), selected: index });
    }
    lastText = { slide, time };
    field.write(value);
    const card = findCard(index);
    if (card) cardLabel(card, slide, index);
    const row = messages.querySelector('[data-message-for="' + index + '"]');
    const cell = row?.querySelector('[data-field="' + id + '"]');
    if (cell && cell !== source) cell.textContent = value;
    if (row && section(slide) && (id === 'title' || field.element.matches('.no'))) {
      row.textContent = [slide.querySelector('.no')?.textContent.trim(), titleOf(slide)].filter(Boolean).join('　');
    }
    const frame = card?.querySelector('iframe');
    if (frame) frame.editedInPlace = true;
    const visible = frameField(frame, id);
    if (visible && visible !== source) setFrameField(visible, id, value);
    if (chart) {
      syncChart(chart);
      const previewChart = visible?.closest('[data-sc-chart]');
      if (previewChart) syncChart(previewChart);
    }
    onChange();
  }

  function updateFrameNumber(card) {
    const view = card.querySelector('iframe')?.contentDocument;
    view?.querySelector('.deck')?.style.setProperty('counter-reset', 'pg ' + card.dataset.pageOffset, 'important');
    const target = view?.querySelector('.sc-common-number');
    if (!target) return;
    const slide = getDeck().slides[Number(card.dataset.index)];
    const number = slide?.querySelector(':scope > .sc-common-number');
    if (number && target.textContent !== number.textContent) target.textContent = number.textContent;
  }

  function setupFrame(frame, card) {
    const doc = frame.contentDocument;
    if (!doc?.querySelector('section.slide')) return;
    const position = () => Number(card.dataset.index);
    updateFrameNumber(card);
    doc.addEventListener('pointerdown', () => {
      doc.documentElement.dataset.pointer = '';
      choose(position());
    });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Tab') delete doc.documentElement.dataset.pointer;
    }, true);
    doc.addEventListener('focusin', () => choose(position()));
    const activeSlide = getDeck()?.slides[position()];
    const live = new Map(activeSlide ? slideFields(activeSlide).map(field => [field.id, field]) : []);
    for (const field of doc.querySelectorAll('[data-storyboard-field]')) {
      const id = field.dataset.storyboardField;
      const value = live.get(id)?.read();
      if (value !== undefined && readFrameField(field, id).trim() !== value) setFrameField(field, id, value);
      if (field.matches('svg text,svg tspan')) {
        field.addEventListener('click', () => editSvg(field, position, id));
        continue;
      }
      field.contentEditable = 'plaintext-only';
      field.spellcheck = false;
      if (field.matches('[data-sc-number]')) {
        field.setAttribute('role', 'textbox');
        field.setAttribute('aria-label', '割合（0〜100%）');
        field.title = '割合を編集（0〜100%）';
        let originalValue;
        // Read from the current slide: a frame can outlive a reload of the deck (see reload below).
        const current = () => slideFields(getDeck().slides[position()]).find(item => item.id === id)?.read();
        field.addEventListener('focus', () => { originalValue = current(); });
        field.addEventListener('blur', () => {
          if (percentage(field.textContent) === undefined) {
            updateField(position(), id, originalValue || '—', field);
            inform('割合は0〜100の数値で入力してください。');
          }
          field.textContent = current() || '—';
          syncChart(field.closest('[data-sc-chart]'));
        });
        field.addEventListener('keydown', event => {
          if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); field.blur(); }
        });
      }
      field.querySelectorAll('.sec').forEach(label => { label.contentEditable = 'false'; });
      field.addEventListener('input', () => updateField(position(), id, readFrameField(field, id), field));
      field.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') field.blur();
        if (event.key !== 'Enter' || event.shiftKey || !['title', 'message'].includes(id)) return;
        event.preventDefault();
        const next = frameField(frame, id === 'title' ? 'message' : 'placeholder');
        if (next) next.focus();
        else field.blur();
      });
    }
    doc.addEventListener('keydown', keyNavigation);
    comments.attach(frame, card);
    if (getDeck()?.author && onPreview) {
      onPreview(position());
      doc.fonts.ready.then(() => { if (frame.contentDocument === doc) onPreview(position()); });
    }
  }

  function editSvg(field, position, id) {
    const doc = field.ownerDocument;
    if (doc.querySelector('.sb-svg-input')) return;
    const box = field.getBoundingClientRect();
    const input = doc.createElement('input');
    input.className = 'sb-svg-input';
    input.value = field.textContent;
    input.style.left = Math.max(4, box.left + (box.width - 160) / 2) + 'px';
    input.style.top = Math.max(4, box.top - 5) + 'px';
    input.style.width = Math.max(160, box.width) + 'px';
    let finished = false;
    const close = commit => {
      if (finished) return;
      finished = true;
      if (commit) updateField(position(), id, input.value, input);
      input.remove();
    };
    input.addEventListener('blur', () => close(true));
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(event.key === 'Enter');
      }
    });
    doc.body.append(input);
    input.focus();
    input.select();
  }

  // reuse: keep a frame whose page is unchanged and was not edited in place, so page actions reload only the pages
  // they touch. Callers outside the board (theme or asset changes) rebuild every frame.
  async function refreshPreviews(onlyNew = false, { reuse = false } = {}) {
    const active = getDeck();
    const selector = onlyNew ? '.slide-card iframe:not([srcdoc])' : '.slide-card iframe';
    if (!active || !cards.querySelector(selector)) return;
    const request = ++version;
    const change = active.change;
    try {
      const prepared = await active.resources.bundle(active.document, active.source, { temporary: true, preview: true });
      if (active !== getDeck() || request !== version) return;
      if (change !== active.change) return refreshPreviews(onlyNew, { reuse });
      const build = createPreviewBuilder(prepared);
      for (const frame of cards.querySelectorAll(selector)) {
        const html = build(Number(frame.closest('.slide-card').dataset.index));
        if (reuse && !frame.editedInPlace && frame.getAttribute('srcdoc') === html) continue;
        frame.editedInPlace = false;
        frame.srcdoc = html;
      }
    } catch {
      if (active === getDeck() && request === version) inform('一部の素材をプレビューできませんでした。');
    }
  }

  function render({ motion = false, onlyNew = false } = {}) {
    unzoom();
    const slides = getDeck().slides;
    const animate = motion && !reducedMotion.matches;
    const before = new Map();
    if (animate) {
      for (const card of cardBySlide.values()) {
        if (!card.hidden) before.set(card, card.getBoundingClientRect());
        card.getAnimations().forEach(animation => animation.cancel());
      }
    }
    const remaining = new Set(slides);
    for (const [slide, card] of cardBySlide) {
      if (remaining.has(slide)) continue;
      cardBySlide.delete(slide);
      measure.unobserve(card.querySelector('.fr'));
      const position = before.get(card);
      if (!position?.width) { card.remove(); continue; }
      card.classList.replace('slide-card', 'leaving-slide');
      card.inert = true;
      Object.assign(card.style, { left: position.left + 'px', top: position.top + 'px', width: position.width + 'px' });
      const exit = card.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], { duration: 150, fill: 'both' });
      exit.finished.then(() => card.remove(), () => card.remove());
    }
    let offset = 0;
    let anchor = cards.querySelector('.slide-card');
    for (const [index, slide] of slides.entries()) {
      let card = cardBySlide.get(slide);
      if (!card) {
        card = createCard(slide, index);
        cardBySlide.set(slide, card);
      }
      if (card !== anchor) {
        if (cards.moveBefore && card.isConnected) cards.moveBefore(card, anchor);
        else cards.insertBefore(card, anchor);
      } else {
        anchor = card.nextElementSibling;
        while (anchor?.classList.contains('leaving-slide')) anchor = anchor.nextElementSibling;
      }
      card.dataset.index = index;
      card.dataset.pageOffset = offset;
      if (!memo(slide)) offset++;
      card.querySelector('.no').textContent = index + 1;
      card.querySelector('iframe').title = (index + 1) + 'ページ目のプレビュー';
      cardLabel(card, slide, index);
      updateFrameNumber(card);
    }
    $('add-first-page').hidden = Boolean(slides.length);
    renderMessages();
    comments.renderAllPins();
    comments.renderList();
    renderMode();
    if (animate) {
      for (const card of cardBySlide.values()) {
        if (card.hidden || !before.has(card)) continue;
        const from = before.get(card);
        const to = card.getBoundingClientRect();
        const x = from.left - to.left;
        const y = from.top - to.top;
        if (x || y) card.animate([{ transform: 'translate(' + x + 'px, ' + y + 'px)' }, { transform: 'none' }], {
          duration: 220, easing: 'cubic-bezier(.22,1,.36,1)',
        });
      }
    }
    refreshPreviews(onlyNew, { reuse: true });
  }

  function renderMode() {
    const single = ui.mode === 'one';
    cards.classList.toggle('one', single);
    cards.classList.toggle('grid', !single);
    cards.style.setProperty('--cols', ui.columns);
    $('view-grid').classList.toggle('on', !single);
    $('view-grid').setAttribute('aria-pressed', String(!single));
    $('view-one').classList.toggle('on', single);
    $('view-one').setAttribute('aria-pressed', String(single));
    $('grow').disabled = single || ui.columns <= 1;
    $('shrink').disabled = single || ui.columns >= 5;
    $('page-navigation').hidden = !single;
    $('message-panel').hidden = !ui.panel;
    syncPanelButton();
    markCurrent();
  }

  // One toggle in the top bar, so the open and close control stays in the same place.
  function syncPanelButton() {
    const button = $('open-panel');
    const label = ui.panel ? button.dataset.closeLabel : button.dataset.openLabel;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.setAttribute('aria-expanded', String(ui.panel));
    button.querySelector('.icon').className = 'icon ' + (ui.panel ? 'icon-panel-right-close' : 'icon-panel-right-open');
  }

  function markCurrent() {
    const length = getDeck().slides.length;
    for (const card of cards.children) {
      if (!card.classList.contains('slide-card')) continue;
      const active = Number(card.dataset.index) === current;
      card.hidden = ui.mode === 'one' && !active;
      card.classList.toggle('cur', active);
      card.querySelector('.selector').setAttribute('aria-pressed', String(active));
    }
    for (const row of messages.children) row.classList.toggle('cur', Number(row.dataset.messageFor) === current);
    $('previous').disabled = current === 0;
    $('next').disabled = current >= length - 1;
    $('page-number').textContent = (current + 1) + ' / ' + length;
    onSelection?.();
  }

  function choose(index, scroll = false) {
    if (!getDeck()?.slides[index]) return;
    current = index;
    markCurrent();
    if (scroll) findCard(index)?.scrollIntoView({ block: 'nearest' });
  }

  function unzoom() {
    if (zoomed == null) return;
    const card = findCard(zoomed);
    if (card) {
      card.classList.remove('zoom');
      const button = card.querySelector('.zoom-control');
      button.title = 'スライドを拡大';
      button.setAttribute('aria-label', button.title);
    }
    backdrop?.remove();
    placeholder?.remove();
    zoomed = null;
  }

  function toggleZoom(index) {
    const closing = zoomed === index;
    unzoom();
    if (closing) return;
    const card = findCard(index);
    if (!card) return;
    choose(index);
    placeholder = document.createElement('div');
    placeholder.className = 'zph';
    placeholder.style.height = card.offsetHeight + 'px';
    card.before(placeholder);
    backdrop = document.createElement('button');
    backdrop.type = 'button';
    backdrop.className = 'bk';
    backdrop.tabIndex = -1;
    backdrop.setAttribute('aria-label', '拡大表示を閉じる');
    backdrop.addEventListener('click', unzoom);
    $('editor').append(backdrop);
    card.classList.add('zoom');
    const control = card.querySelector('.zoom-control');
    control.title = '拡大表示を閉じる';
    control.setAttribute('aria-label', control.title);
    zoomed = index;
    control.focus();
  }

  function pageAction(index, action, target) {
    const active = getDeck();
    if (!active || active.blocked || active.undoing) return;
    const before = active.slides[index];
    if (!before && (active.slides.length || action !== 'add')) return;
    const nextIndex = action === 'move' ? target : index + (action === 'up' ? -1 : 1);
    if (['move', 'up', 'down'].includes(action) && (!active.slides[nextIndex] || index === nextIndex)) return;
    const entry = before ? pagePosition(active, before) : { selected: current };
    closeLayoutPicker();
    beforeChange();
    lastText = null;
    unzoom();
    current = applyPageAction(active, index, action, target);
    if (!active.id) {
      const inserted = action === 'add' || action === 'duplicate';
      remember(inserted ? { slide: active.slides[current], selected: entry.selected } : entry);
    }
    syncSlideChrome(active.document, active.slides);
    const revision = active.change + 1;
    onChange({ immediate: true });
    render({ motion: true, onlyNew: true });
    if (action === 'remove') {
      inform((index + 1) + 'ページ目を削除しました。', '元に戻す', () => {
        if (getDeck() === active && active.change === revision) replayPageAction('undo');
      });
    }
  }

  function pagePosition(active, slide) {
    return { slide, index: active.slides.indexOf(slide), parent: slide.parentNode, next: slide.nextSibling, selected: current };
  }

  function replayPageAction(direction) {
    const active = getDeck();
    if (!active || active.blocked || active.undoing) return;
    lastText = null;
    if (active.id) {
      replaySaved(direction).catch(error => inform(error.message));
      return;
    }
    const undoing = direction === 'undo';
    const entry = (undoing ? history : future).pop();
    if (!entry) return;
    const { type, slide, index, parent, next, selected, copy } = entry;
    const opposite = undoing ? future : history;
    if (type === 'text') {
      opposite.push({ type, slide, copy: slide.cloneNode(true), selected: current });
      slide.replaceChildren(...copy.childNodes);
    } else {
      const previous = pagePosition(active, slide);
      opposite.push(previous);
      if (previous.index >= 0) active.slides.splice(previous.index, 1);
      if (parent) {
        parent.insertBefore(slide, next);
        active.slides.splice(index, 0, slide);
      } else {
        slide.remove();
      }
    }
    current = selected;
    syncSlideChrome(active.document, active.slides);
    onChange();
    render({ motion: true, onlyNew: type !== 'text' });
  }

  function showPanel() {
    ui.panel = true;
    renderMode();
    savePreferences();
  }

  function keyNavigation(event) {
    if ($('editor').hidden || $('export-dialog').open || $('cli-guide').open) return;
    if (saveShortcut(event) || $('slide-view-dialog').open || event.defaultPrevented) return;
    if (layoutPicker && event.key === 'Escape') {
      const { anchor } = layoutPicker;
      closeLayoutPicker();
      anchor.focus();
      event.preventDefault();
      return;
    }
    const editable = event.target.closest?.('[contenteditable], input, textarea, select');
    if (zoomed != null && event.key === 'Escape' && !editable) {
      const index = zoomed;
      unzoom();
      cards.querySelector('.cd[data-index="' + index + '"] .zoom-control')?.focus();
      return;
    }
    if (editable) return;
    const key = event.key.toLowerCase();
    if (key === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey && !getDeck()?.author) {
      event.preventDefault();
      comments.setMode(!comments.isCommenting());
      return;
    }
    if (event.key === 'Escape' && comments.isCommenting()) {
      comments.setMode(false);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === 'z' || (event.ctrlKey && key === 'y'))) {
      const redoing = event.shiftKey || key === 'y';
      if (!(redoing ? redoPage : undoPage).disabled) {
        event.preventDefault();
        replayPageAction(redoing ? 'redo' : 'undo');
      }
      return;
    }
    if (!(zoomed != null || ui.mode === 'one') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const next = current + (event.key === 'ArrowLeft' ? -1 : 1);
    if (!getDeck()?.slides[next]) return;
    event.preventDefault();
    if (zoomed != null) toggleZoom(next);
    else choose(next);
  }

  function clearDrop() {
    dropTarget?.classList.remove('dl', 'dr');
    dropTarget = null;
  }

  cards.addEventListener('dragstart', event => {
    const card = event.target.closest?.('.hd')?.closest('.cd');
    if (!card || ui.mode !== 'grid' || zoomed != null) return;
    dragging = Number(card.dataset.index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(dragging));
    card.classList.add('drag');
    stage.classList.add('dragging');
  });
  cards.addEventListener('dragover', event => {
    if (dragging == null) return;
    const card = event.target.closest?.('.cd');
    if (!card) return;
    event.preventDefault();
    clearDrop();
    if (Number(card.dataset.index) === dragging) return;
    const bounds = card.getBoundingClientRect();
    card.classList.add(event.clientX < bounds.left + bounds.width / 2 ? 'dl' : 'dr');
    dropTarget = card;
  });
  cards.addEventListener('drop', event => {
    if (dragging == null || !dropTarget) return;
    event.preventDefault();
    let target = Number(dropTarget.dataset.index) + Number(dropTarget.classList.contains('dr'));
    if (target > dragging) target--;
    const source = dragging;
    endDrag();
    if (target !== source) pageAction(source, 'move', target);
  });
  function endDrag() {
    dragging = null;
    clearDrop();
    stage.classList.remove('dragging');
    cards.querySelectorAll('.drag').forEach(card => card.classList.remove('drag'));
  }
  cards.addEventListener('dragend', endDrag);
  $('view-grid').addEventListener('click', () => {
    unzoom();
    if (ui.mode === 'one') ui.columns = Math.max(2, ui.columns);
    ui.mode = 'grid';
    renderMode();
    savePreferences();
  });
  $('view-one').addEventListener('click', () => { unzoom(); ui.mode = 'one'; renderMode(); savePreferences(); });
  $('grow').addEventListener('click', () => { ui.columns = Math.max(1, ui.columns - 1); renderMode(); savePreferences(); });
  $('shrink').addEventListener('click', () => { ui.columns = Math.min(5, ui.columns + 1); renderMode(); savePreferences(); });
  $('open-panel').addEventListener('click', () => { ui.panel = !ui.panel; renderMode(); savePreferences(); });
  $('previous').addEventListener('click', () => choose(current - 1));
  $('next').addEventListener('click', () => choose(current + 1));
  undoPage.addEventListener('click', () => replayPageAction('undo'));
  redoPage.addEventListener('click', () => replayPageAction('redo'));
  const addFirst = $('add-first-page');
  addFirst.addEventListener('click', () => addPage(0, addFirst));
  document.addEventListener('pointerdown', event => {
    if (layoutPicker && !layoutPicker.options.contains(event.target) && !layoutPicker.anchor.contains(event.target)) closeLayoutPicker();
  });
  document.addEventListener('keydown', keyNavigation);
  const comments = createCommentLayer({ getDeck, findCard, choose, beforeChange, onChange, inform, saveNow });

  return {
    syncPanelButton,
    open(selection = 0) {
      closeLayoutPicker();
      if (pageLayouts(getDeck()).length) addFirst.setAttribute('aria-expanded', 'false');
      else addFirst.removeAttribute('aria-expanded');
      unzoom();
      measure.disconnect();
      cards.replaceChildren();
      cardBySlide.clear();
      comments.reset();
      current = Math.max(0, Math.min(selection, getDeck().slides.length - 1));
      stage.scrollTop = 0;
      clearHistory();
      render();
    },
    // The same deck was changed on disk: keep the cards, scroll position and frames, and reload only the previews of
    // pages that differ.
    reload(selection = current) {
      closeLayoutPicker();
      unzoom();
      const slides = getDeck().slides;
      const existing = [...cards.querySelectorAll('.slide-card')];
      cardBySlide.clear();
      existing.forEach((card, index) => {
        if (slides[index]) cardBySlide.set(slides[index], card);
        else {
          measure.unobserve(card.querySelector('.fr'));
          card.remove();
        }
      });
      current = Math.max(0, Math.min(selection, slides.length - 1));
      clearHistory();
      render();
      markCurrent();
    },
    goToPage(index) {
      choose(index, true);
      findCard(index)?.querySelector('.selector').focus({ preventScroll: true });
    },
    currentIndex: () => current,
    currentPreview: () => findCard(current)?.querySelector('iframe')?.contentDocument,
    editCurrentSlide(edit) {
      const active = getDeck();
      const slide = active?.slides[current];
      if (!slide || active.blocked) return;
      remember({ type: 'text', slide, copy: slide.cloneNode(true), selected: current });
      edit(active.document, slide);
      lastText = null;
      onChange();
      render();
    },
    showPanel,
    clearHistory,
    syncUndo,
    refresh: render,
    refreshPreviews: onlyNew => refreshPreviews(onlyNew),
    updatePreviews(update) {
      for (const frame of cards.querySelectorAll('iframe[srcdoc]')) {
        if (frame.contentDocument?.querySelector('section.slide')) update(frame.contentDocument, Number(frame.closest('.slide-card').dataset.index));
      }
    },
  };
}
