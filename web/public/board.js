import { applyPageAction, previewFrame, slideFields } from './document.js';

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

export function createBoard({ getDeck, onChange, inform }) {
  const ui = preferences();
  const cards = $('slides');
  const stage = $('stage');
  const messages = $('messages');
  let current = 0;
  let version = 0;
  let zoomed = null;
  let backdrop;
  let placeholder;
  let dragging = null;
  let dropTarget = null;
  let undo = null;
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
    const selector = card.querySelector('.selector');
    selector.setAttribute('aria-label', (index + 1) + 'ページ目' + (title ? ' ' + title : ''));
    selector.querySelector('.selector-title').textContent = ' ' + (memo(slide) ? '社内メモ' : cover(slide) ? '表紙' : section(slide) ? '章扉' : '本文');
  }

  function createCard(slide, index) {
    const card = document.createElement('article');
    card.className = 'cd slide-card';
    card.dataset.index = index;
    const bar = document.createElement('header');
    const handle = control('grip-vertical', 'ページを並べ替え（上下キーでも移動）', () => {}, 'hd');
    handle.draggable = true;
    handle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      pageAction(index, event.key === 'ArrowUp' ? 'up' : 'down');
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
    select.addEventListener('click', () => choose(index));
    const spacer = document.createElement('span');
    spacer.className = 'x';
    const zoom = control('maximize-2', 'スライドを拡大', () => toggleZoom(index));
    zoom.classList.add('zoom-control');
    zoom.append(icon('minimize-2'));
    const duplicate = control('copy', 'ページを複製', () => pageAction(index, 'duplicate'));
    const remove = control('trash-2', 'ページを削除', () => pageAction(index, 'remove'));
    remove.disabled = getDeck().slides.length === 1;
    bar.append(handle, select, spacer, zoom, duplicate, remove);

    const viewport = document.createElement('div');
    viewport.className = 'fr';
    const frame = document.createElement('iframe');
    frame.title = (index + 1) + 'ページ目のプレビュー';
    // The parent edits the preview DOM. Uploaded script execution stays disabled.
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.referrerPolicy = 'no-referrer';
    frame.loading = 'lazy';
    frame.addEventListener('load', () => setupFrame(frame, index));
    viewport.append(frame);
    viewport.addEventListener('click', () => choose(index));
    const add = control('plus', 'この後ろにページを追加', () => pageAction(index, 'add'), 'ins');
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
    return cards.querySelector('.cd[data-index="' + index + '"]');
  }

  function frameField(frame, id) {
    return frame?.contentDocument?.querySelector('[data-storyboard-field="' + id + '"]');
  }

  function setFrameField(element, id, value) {
    if (!element) return;
    if (id === 'title' && element.querySelector('.sec')) {
      const sectionLabel = element.querySelector('.sec');
      const opener = element.ownerDocument.createTextNode(value);
      element.replaceChildren(sectionLabel, opener);
    } else {
      element.textContent = value;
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
    if (!slide) return;
    const field = slideFields(slide).find(item => item.id === id);
    if (!field || field.read() === value.trim()) return;
    field.write(value);
    const card = findCard(index);
    if (card) cardLabel(card, slide, index);
    const row = messages.querySelector('[data-message-for="' + index + '"]');
    const cell = row?.querySelector('[data-field="' + id + '"]');
    if (cell && cell !== source) cell.textContent = value;
    if (row && section(slide) && id === 'title') {
      row.textContent = [slide.querySelector('.no')?.textContent.trim(), value].filter(Boolean).join('　');
    }
    const visible = frameField(card?.querySelector('iframe'), id);
    if (visible && visible !== source) setFrameField(visible, id, value);
    onChange();
  }

  function setupFrame(frame, index) {
    const doc = frame.contentDocument;
    if (!doc?.querySelector('section.slide')) return;
    doc.addEventListener('pointerdown', () => choose(index));
    doc.addEventListener('focusin', () => choose(index));
    for (const field of doc.querySelectorAll('[data-storyboard-field]')) {
      const id = field.dataset.storyboardField;
      if (field.matches('svg text,svg tspan')) {
        field.addEventListener('click', () => editSvg(field, index, id));
        continue;
      }
      field.contentEditable = 'plaintext-only';
      field.spellcheck = false;
      field.querySelectorAll('.sec').forEach(label => { label.contentEditable = 'false'; });
      field.addEventListener('input', () => updateField(index, id, readFrameField(field, id), field));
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
  }

  function editSvg(field, index, id) {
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
      if (commit) updateField(index, id, input.value, input);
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

  async function refreshPreviews() {
    const active = getDeck();
    const request = ++version;
    if (!active) return;
    const change = active.change;
    try {
      const prepared = await active.resources.bundle(active.document, active.source, { temporary: true });
      if (active !== getDeck() || request !== version) return;
      if (change !== active.change) return refreshPreviews();
      const frames = [...cards.querySelectorAll('iframe')];
      for (const [index, frame] of frames.entries()) frame.srcdoc = previewFrame(prepared, index);
    } catch {
      if (active === getDeck() && request === version) inform('一部の素材をプレビューできませんでした。');
    }
  }

  function render() {
    unzoom();
    measure.disconnect();
    cards.replaceChildren(...getDeck().slides.map(createCard));
    renderMessages();
    renderMode();
    refreshPreviews();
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
    $('density').hidden = single;
    $('grow').disabled = ui.columns <= 1;
    $('shrink').disabled = ui.columns >= 5;
    $('page-navigation').hidden = !single;
    $('message-panel').hidden = !ui.panel;
    $('open-panel').hidden = ui.panel;
    markCurrent();
  }

  function markCurrent() {
    const length = getDeck().slides.length;
    for (const card of cards.children) {
      if (!card.classList.contains('cd')) continue;
      const active = Number(card.dataset.index) === current;
      card.hidden = ui.mode === 'one' && !active;
      card.classList.toggle('cur', active);
      card.querySelector('.selector').setAttribute('aria-pressed', String(active));
    }
    for (const row of messages.children) row.classList.toggle('cur', Number(row.dataset.messageFor) === current);
    $('previous').disabled = current === 0;
    $('next').disabled = current === length - 1;
    $('page-number').textContent = (current + 1) + ' / ' + length;
  }

  function choose(index, scroll = false) {
    if (!getDeck()?.slides[index]) return;
    current = index;
    markCurrent();
    if (scroll) cards.querySelector('.cd[data-index="' + index + '"]')?.scrollIntoView({ block: 'nearest' });
  }

  function unzoom() {
    if (zoomed == null) return;
    const card = cards.querySelector('.cd[data-index="' + zoomed + '"]');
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
    const card = cards.querySelector('.cd[data-index="' + index + '"]');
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
    if (!active) return;
    const before = active.slides[index];
    if (!before) return;
    if (((action === 'up' && index === 0) || (action === 'down' && index === active.slides.length - 1)) ||
        (action === 'remove' && active.slides.length === 1)) return;
    const next = active.slides[index + 1];
    const prev = active.slides[index - 1];
    unzoom();
    undo = null;
    current = applyPageAction(active, index, action, target);
    onChange();
    render();
    if (action !== 'remove') return;
    undo = () => {
      if (getDeck() !== active || before.parentElement) return;
      if (next?.parentElement) next.before(before);
      else if (prev?.parentElement) prev.after(before);
      else return;
      active.slides.splice(index, 0, before);
      current = index;
      undo = null;
      onChange();
      render();
    };
    inform((index + 1) + 'ページ目を削除しました。', '元に戻す', () => undo?.());
  }

  function keyNavigation(event) {
    if ($('editor').hidden || $('ai-dialog').open) return;
    const editable = event.target.closest?.('[contenteditable], input, textarea');
    if (zoomed != null && event.key === 'Escape' && !editable) {
      const index = zoomed;
      unzoom();
      cards.querySelector('.cd[data-index="' + index + '"] .zoom-control')?.focus();
      return;
    }
    if (editable) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && undo) {
      event.preventDefault();
      undo();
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
    if (target !== dragging) pageAction(dragging, 'move', target);
    endDrag();
  });
  function endDrag() {
    dragging = null;
    clearDrop();
    stage.classList.remove('dragging');
    cards.querySelectorAll('.drag').forEach(card => card.classList.remove('drag'));
  }
  cards.addEventListener('dragend', endDrag);
  $('view-grid').addEventListener('click', () => { unzoom(); ui.mode = 'grid'; renderMode(); savePreferences(); });
  $('view-one').addEventListener('click', () => { unzoom(); ui.mode = 'one'; renderMode(); savePreferences(); });
  $('grow').addEventListener('click', () => { ui.columns = Math.max(1, ui.columns - 1); renderMode(); savePreferences(); });
  $('shrink').addEventListener('click', () => { ui.columns = Math.min(5, ui.columns + 1); renderMode(); savePreferences(); });
  $('open-panel').addEventListener('click', () => { ui.panel = true; renderMode(); savePreferences(); });
  $('close-panel').addEventListener('click', () => { ui.panel = false; renderMode(); savePreferences(); });
  $('previous').addEventListener('click', () => choose(current - 1));
  $('next').addEventListener('click', () => choose(current + 1));
  document.addEventListener('keydown', keyNavigation);

  return {
    open() {
      current = 0;
      stage.scrollTop = 0;
      undo = null;
      render();
    },
    currentIndex: () => current,
    refresh: render,
    refreshPreviews,
  };
}
