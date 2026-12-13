import { compareEdits, resolveConflicts } from './merge-edits.js';
import { openDocument, presentationFrame, serialize } from './document.js';
import { stripNotes } from './notes.js';
import { api } from './api.js';
import { createBoard, icon } from './board.js';
import { createResources } from './resources.js';
import { setupOutline } from './outline-ui.js';
import { setupTemplates } from './template-library.js';

const $ = id => document.getElementById(id);
const notice = $('notice');
let templates = [];
let drafts = [];
let sourceFolders;
const draftDate = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
let deck = null;
let templateBoard = null;
let openRequest = 0;
let noticeTimer;

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function button(label, action, className) {
  const control = element('button', label, className);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function inform(message, actionLabel, action) {
  notice.replaceChildren(element('span', message));
  if (action) {
    const undo = button(actionLabel, action);
    undo.prepend(icon('undo-2'));
    notice.append(undo);
  }
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 5500);
}

function show(id) {
  for (const view of ['workspace', 'editor', 'template-settings']) $(view).hidden = view !== id;
}

function confirmLeaving() {
  return !deck?.dirty || window.confirm('編集中の変更があります。資料を閉じますか？');
}

async function leaveEditor() {
  if (deck?.id && deck.dirty && !deck.saveBlocked) {
    try { await saveDraft(deck); } catch (error) { inform(error.message); }
  }
  return confirmLeaving();
}

async function goHome() {
  const active = deck;
  const request = ++openRequest;
  if (!await leaveEditor() || active !== deck || request !== openRequest) return;
  clearTimeout(deck?.saveTimer);
  deck = null;
  show('workspace');
  clearDeckLink();
  $('draft-search').value = '';
  await Promise.all([refreshDrafts(), outline.refreshList()]);
}

async function refreshDrafts() {
  const search = $('draft-search');
  search.disabled = true;
  $('drafts').setAttribute('aria-busy', 'true');
  try {
    const [managed, sources] = await Promise.all([api('/api/decks'), api('/api/source-files')]);
    sourceFolders = sources;
    drafts = [...managed, ...sources.decks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    renderDrafts();
  } finally {
    search.disabled = false;
    $('drafts').removeAttribute('aria-busy');
  }
}

// The deck name in the top bar doubles as a rename field. It shows the name without the .html extension.
function showDeckName(name, editable) {
  const field = $('deck-name');
  field.value = field.dataset.name = String(name ?? '').replace(/\.html?$/i, '');
  field.readOnly = !editable;
  field.title = editable ? 'クリックして資料名を変更' : '';
}

async function renameDeck() {
  const field = $('deck-name');
  const active = deck;
  const value = field.value.trim();
  if (templateBoard || !active || field.readOnly) return;
  if (!value || value === field.dataset.name) {
    field.value = field.dataset.name;
    return;
  }
  if (!active.id) {
    active.name = value + '.html';
    showDeckName(active.name, true);
    return;
  }
  field.readOnly = true;
  try {
    if (active.saving) await active.saving;
    if (active.dirty) await saveDraft(active);
    const saved = await api('/api/decks/' + encodeURIComponent(active.id) + '/rename', 'POST', { name: value });
    Object.assign(active, {
      id: saved.id, name: saved.name, path: saved.path, revision: saved.revision,
      source: saved.source ?? '/' + saved.name, canUndo: Boolean(saved.canUndo), canRedo: Boolean(saved.canRedo),
    });
    if (deck !== active) return;
    showDeckName(saved.name, true);
    setDeckLink(active);
    board.syncUndo();
    inform('資料名を変更しました。');
  } catch (error) {
    if (deck === active) showDeckName(active.name, true);
    inform(error.message);
  }
}

$('deck-name').addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    event.currentTarget.blur();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.currentTarget.value = event.currentTarget.dataset.name;
    event.currentTarget.blur();
  }
});
$('deck-name').addEventListener('change', () => { renameDeck(); });

function clearDeckLink() {
  const link = new URL(location.href);
  for (const key of ['deck', 'f', 'view']) link.searchParams.delete(key);
  history.replaceState(history.state, '', link);
}

function setDeckLink(active) {
  clearDeckLink();
  if (!active.id) return;
  const link = new URL(location.href);
  link.searchParams.set(active.direct ? 'f' : 'deck', active.direct ? active.path : active.id);
  history.replaceState(history.state, '', link);
}

async function openLatest(readDeck) {
  const request = ++openRequest;
  const active = deck;
  const change = active?.change;
  const current = () => request === openRequest && deck === active && active?.change === change;
  let stored;
  try { stored = await readDeck(); }
  catch (error) {
    if (current()) throw error;
    return false;
  }
  if (!current()) return false;
  loadDeck(stored.html, stored.name, stored);
  if (stored.notification) inform(stored.notification);
  return true;
}

function loadSavedDeck(id, sourcePptx = null) {
  return openLatest(async () => {
    const stored = await api('/api/decks/' + encodeURIComponent(id));
    return { ...stored, sourcePptx };
  });
}

function loadSource(value) {
  return openLatest(() => api('/api/source-file?' + new URLSearchParams({ f: value })));
}

function renderDrafts() {
  const query = $('draft-search').value.trim().toLocaleLowerCase();
  const matches = drafts.filter(draft => [draft.name, draft.folder].filter(Boolean)
    .some(label => label.toLocaleLowerCase().includes(query)));
  $('source-folder').textContent = sourceFolders?.unavailable.length
    ? '作業フォルダを開けません。利用できる場所：' + sourceFolders.projects
    : '';
  $('source-folder').hidden = !$('source-folder').textContent;
  if (!matches.length) {
    const message = query ? '一致する資料がありません。' : 'HTML・PowerPoint・PDFをここにドロップして開けます。';
    $('drafts').replaceChildren(element('p', message, 'lb list-empty'));
    return;
  }

  $('drafts').replaceChildren(...matches.map(draft => {
    const row = element('div', null, 'li draft-row');
    const open = button(draft.name, () => report(() => loadSavedDeck(draft.id)), 'draft-open');
    open.dataset.openDraft = '';
    const date = new Date(draft.updatedAt);
    const updated = element('time', draftDate.format(date), 'draft-date lb');
    updated.dateTime = date.toISOString();
    const remove = button(null, () => report(async () => {
      if (!window.confirm(draft.name + ' をマイ資料から削除しますか？')) return;
      await api('/api/decks/' + draft.id, 'DELETE');
      await refreshDrafts();
    }), 'ib');
    remove.setAttribute('aria-label', draft.name + 'を削除');
    remove.title = '資料を削除';
    remove.append(icon('trash-2'));
    const rename = button(null, () => editDraftName(row, open, draft), 'ib');
    rename.setAttribute('aria-label', draft.name + 'の名前を変更');
    rename.title = '名前を変更';
    rename.append(icon('pencil'));
    row.append(open);
    if (draft.direct) {
      open.title = draft.path;
      const details = [draft.folder || '作業フォルダ', draft.count + '枚'];
      row.append(element('span', details.join(' · '), 'lb source-details'), updated, rename);
    } else {
      row.append(updated, rename, remove);
    }
    return row;
  }));
}

// Renames a deck from the list: the name turns into a field; Enter renames the file, Esc or leaving the field keeps it.
function editDraftName(row, open, draft) {
  const current = draft.name.replace(/\.html?$/i, '');
  const field = element('input', null, 'draft-name');
  Object.assign(field, { type: 'text', value: current, maxLength: 70, spellcheck: false, autocomplete: 'off' });
  field.setAttribute('aria-label', '資料名');
  let done = false;
  const finish = async commit => {
    if (done) return;
    done = true;
    const value = field.value.trim();
    if (!commit || !value || value === current) {
      field.replaceWith(open);
      return;
    }
    field.disabled = true;
    try {
      await api('/api/decks/' + encodeURIComponent(draft.id) + '/rename', 'POST', { name: value });
      inform('資料名を変更しました。');
      await refreshDrafts();
    } catch (error) {
      field.replaceWith(open);
      inform(error.message);
    }
  };
  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  field.addEventListener('blur', () => finish(false));
  open.replaceWith(field);
  field.focus();
  field.select();
}

function loadDeck(html, name, values = {}) {
  const parsed = openDocument(html, { direct: values.direct });
  openRequest++;
  deck = {
    ...parsed,
    name,
    source: values.source ?? '/' + name,
    id: values.id,
    revision: values.revision,
    baseline: serialize(parsed.document),
    path: values.path,
    projectRoot: values.projectRoot,
    direct: Boolean(values.direct),
    canUndo: Boolean(values.canUndo),
    canRedo: Boolean(values.canRedo),
    change: 0,
    dirty: false,
    resources: createResources(templates),
    sourcePptx: values.file ? { file: values.file, originals: parsed.slides.map(slide => slide.outerHTML) } : values.sourcePptx ?? null,
  };
  setBoardContext(null);
  showDeckName(name, true);
  show('editor');
  board.open(values.selection);
  setDeckLink(deck);
  showSaveState();
}

const activeBoard = () => templateBoard ?? deck;
const board = createBoard({
  getDeck: activeBoard,
  beforeChange: () => { if (!templateBoard) flushEdits(); },
  onChange: options => templateBoard ? templateLibrary.syncDraft() : changed(options),
  replaySaved: replayDeck, inform, saveShortcut,
  saveNow: () => deck?.id && !templateBoard ? saveDraft(deck) : Promise.resolve(),
  onSelection: () => { if (templateBoard) templateLibrary.refreshSelection(); },
  onPreview: () => { if (templateBoard) templateLibrary.checkLayout(); },
});

function setBoardContext(template) {
  templateBoard = template;
  const author = Boolean(template);
  $('messages').hidden = author;
  $('template-inspector').hidden = !author;
  $('editor-panel-title').textContent = author ? 'テンプレート設定' : 'メッセージライン';
  $('export').hidden = author;
  $('stage').inert = false;
  $('reload-deck').hidden = true;
  const labels = [
    ['back', author ? 'テンプレート設定へ戻る' : '‹ マイ資料', author ? 'テンプレート設定へ戻る' : 'マイ資料へ戻る'],
    ['save', author ? 'テンプレートを保存' : 'マイ資料に保存'],
    ['reload-deck', author ? 'CLIの変更を読み込む' : '元のPowerPointを保持して開き直す'],
  ];
  for (const [id, label, title = label] of labels) {
    $(id).setAttribute('aria-label', label);
    $(id).title = id === 'save' ? title + '（⌘S / Ctrl+S）' : title;
  }
  const panelName = author ? 'テンプレート設定' : 'メッセージライン';
  Object.assign($('open-panel').dataset, { openLabel: panelName + 'を開く', closeLabel: panelName + 'を閉じる' });
  board.syncPanelButton();
  $('save').disabled = false;
  $('cli-deck').disabled = false;
}

function showSaveState() {
  if (!deck) return;
  const state = $('deck-state');
  // Saving is automatic, so the bar only speaks up when a save needs the user's attention.
  state.dataset.state = deck.saving ? 'saving' : deck.saveBlocked ? 'blocked' : deck.dirty ? 'dirty' : deck.id || deck.direct ? 'saved' : '';
  state.textContent = deck.saveBlocked ? '保存を確認してください' : '';
  $('reload-deck').hidden = !deck.path || !deck.sourcePptx;
  board.syncUndo();
}

function queueSave(active) {
  clearTimeout(active.saveTimer);
  if (!active.id || active.saveBlocked) return;
  active.saveTimer = setTimeout(() => {
    if (deck === active && active.dirty) report(() => saveDraft(active));
  }, 600);
}

function flushEdits() {
  const active = deck;
  if (active?.id && active.dirty && !active.saveBlocked) saveDraft(active).catch(error => inform(error.message));
}

function changed({ immediate = false } = {}) {
  deck.dirty = true;
  deck.change++;
  showSaveState();
  if (immediate) flushEdits();
  else queueSave(deck);
}

function saveDraft(active, manual = false) {
  clearTimeout(active.saveTimer);
  if (active.saving) {
    if (active.queued === active.change) return active.saving;
    return active.saving.then(() => saveDraft(active, manual));
  }
  if (!active.dirty && active.id) {
    if (manual) inform(active.direct ? '元のHTMLに保存しました。' : 'マイ資料に保存しました。');
    return Promise.resolve();
  }
  if (!manual && !active.dirty) return Promise.resolve();
  let snapshot = active.change;
  let document = active.document.cloneNode(true);
  active.queued = snapshot;
  const saving = Promise.resolve().then(async () => {
    let saved;
    for (let attempt = 0; ; attempt++) {
      const output = active.direct ? document : await active.resources.bundle(document, active.source, { keepTheme: true, onDisk: true });
      try {
        saved = await api(active.id ? '/api/decks/' + active.id : '/api/decks', active.id ? 'PUT' : 'POST', {
          html: serialize(output), name: active.name, revision: active.revision,
        });
        break;
      } catch (error) {
        if (error.status !== 409 || !active.id || active !== deck || attempt >= 3) throw error;
        const latest = await api('/api/decks/' + active.id);
        if (active !== deck) throw error;
        const disk = openDocument(latest.html, { direct: active.direct });
        const diskHtml = serialize(disk.document);
        snapshot = active.change;
        const merge = compareEdits(active.baseline, serialize(active.document), diskHtml);
        const choices = merge.conflicts.length ? await resolveConflicts(merge.conflicts) : new Map();
        if (!choices || active !== deck || active.change !== snapshot) throw new Error('ブラウザの編集を保持しています。保存ボタンから変更を確認できます。');
        const merged = openDocument(merge.resolve(choices), { direct: active.direct });
        Object.assign(active, merged, { revision: latest.revision, baseline: diskHtml, queued: snapshot });
        document = merged.document.cloneNode(true);
        board.reload();
      }
    }
    active.baseline = serialize(document);
    const initial = !active.id;
    Object.assign(active, saved, { saveBlocked: false });
    if (active.change === snapshot) active.dirty = false;
    if (deck === active) {
      if (document.activeElement !== $('deck-name')) showDeckName(saved.name, true);
      if (initial) {
        board.clearHistory();
        setDeckLink(active);
      }
      if (manual) inform(active.direct ? '元のHTMLに保存しました。' : 'マイ資料に保存しました。');
    }
  }).catch(error => {
    active.saveBlocked = true;
    throw error;
  }).finally(() => {
    if (active.saving !== saving) return;
    active.saving = null;
    if (deck === active) {
      $('save').disabled = false;
      showSaveState();
    }
  });
  active.saving = saving;
  if (deck === active) {
    $('save').disabled = true;
    showSaveState();
  }
  return saving;
}

async function replayDeck(direction) {
  const active = deck;
  if (!active?.id || active.undoing) return;
  active.undoing = true;
  board.syncUndo();
  try {
    if (active.dirty || active.saving) await saveDraft(active);
    if (active !== deck || !(direction === 'undo' ? active.canUndo : active.canRedo)) return;
    const restored = await api('/api/decks/' + active.id + '/' + direction, 'POST', { revision: active.revision });
    if (active === deck) {
      loadDeck(restored.html, restored.name, { ...restored, sourcePptx: active.sourcePptx, selection: board.currentIndex() });
    }
  } finally {
    active.undoing = false;
    if (active === deck) board.syncUndo();
  }
}

function saveShortcut(event) {
  if (!activeBoard() || event.defaultPrevented || event.isComposing || (!event.metaKey && !event.ctrlKey) ||
      event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return false;
  event.preventDefault();
  if (!event.repeat) $('save').click();
  return true;
}

const slideView = $('slide-view-dialog');
const slideViewFrame = $('slide-view-frame');
const slideViewStatus = $('slide-view-status');
// Changes made outside the board (Claude Code, Codex, an editor) show up without a reload, as long as the board
// has nothing unsaved and nobody is typing. Unsaved board edits are merged on the next save instead.
async function followDisk() {
  const active = deck;
  if (!active?.id || templateBoard || document.hidden || active.dirty || active.saving || active.saveBlocked) return;
  const typing = document.activeElement?.closest?.('input, textarea, [contenteditable]') ||
    document.querySelector('#slides iframe:focus') || !$('note-editor').hidden;
  if (typing) return;
  try {
    const { revision } = await api('/api/decks/' + encodeURIComponent(active.id) + '/revision');
    if (revision === active.revision || deck !== active || active.dirty || active.saving) return;
    const latest = await api('/api/decks/' + encodeURIComponent(active.id));
    if (deck !== active || active.dirty || active.saving) return;
    const parsed = openDocument(latest.html, { direct: active.direct });
    Object.assign(active, parsed, {
      revision: latest.revision, baseline: serialize(parsed.document),
      canUndo: Boolean(latest.canUndo), canRedo: Boolean(latest.canRedo), change: active.change + 1,
    });
    board.reload();
    board.syncUndo();
  } catch {
    // The file may be mid-write or gone; the next check or save reports real problems.
  }
}
setInterval(followDisk, 2000);
document.addEventListener('visibilitychange', followDisk);

let slideViewRequest = 0;

async function openSlideView() {
  const active = activeBoard();
  if (!active || active.blocked || slideView.open) return;
  const request = ++slideViewRequest;
  slideViewFrame.hidden = true;
  slideViewStatus.textContent = 'スライドを読み込んでいます…';
  slideView.showModal();
  try {
    const prepared = await active.resources.bundle(active.document, active.source, { temporary: true, preview: true });
    if (!slideView.open || request !== slideViewRequest || active !== activeBoard()) return;
    slideViewFrame.srcdoc = presentationFrame(stripNotes(prepared));
    slideViewFrame.hidden = false;
    slideViewStatus.textContent = '';
  } catch {
    if (slideView.open && request === slideViewRequest) slideViewStatus.textContent = 'スライドを表示できませんでした。';
  }
}

$('open-slide-view').addEventListener('click', openSlideView);
$('close-slide-view').addEventListener('click', () => slideView.close());
slideView.addEventListener('close', () => {
  if (slideView.open) return;
  slideViewFrame.hidden = true;
  slideViewFrame.removeAttribute('srcdoc');
});
slideViewFrame.addEventListener('load', () => {
  if (slideViewFrame.hidden || !slideView.open) return;
  slideViewFrame.contentDocument?.addEventListener('keydown', event => {
    if (saveShortcut(event) || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      slideView.close();
    }
  });
});

async function exportDeck(format) {
  const active = deck;
  const snapshot = active.change;
  const control = $('export');
  const dialog = $('export-dialog');
  const buttons = [...dialog.querySelectorAll('button')];
  const status = $('export-status');
  const title = { html: 'HTML', pptx: 'PowerPoint', pdf: 'PDF' }[format];
  if (control.disabled || !title) return;
  control.disabled = true;
  buttons.forEach(button => { button.disabled = true; });
  dialog.setAttribute('aria-busy', 'true');
  status.textContent = title + 'を作成しています…';
  try {
    let blob;
    if (format === 'pptx' && active.sourcePptx) {
      const { exportOriginalPowerPoint } = await import('./pptx-import.js');
      blob = await exportOriginalPowerPoint(active.sourcePptx, active.slides);
    }
    if (!blob) {
      const output = stripNotes(await active.resources.bundle(active.document, active.source, { temporary: format !== 'html' }));
      if (format === 'html') blob = new Blob([serialize(output)], { type: 'text/html;charset=utf-8' });
      else {
        const { exportSlides } = await import('./slide-export.js');
        blob = await exportSlides(output, active.slides.length, format, (page, total) => {
          status.textContent = title + 'を作成しています（' + page + ' / ' + total + '）…';
        });
      }
    }
    const file = URL.createObjectURL(blob);
    const download = element('a');
    download.href = file;
    download.download = active.name.replace(/\.[^.]+$/, '') + '_編集済み.' + format;
    download.click();
    setTimeout(() => URL.revokeObjectURL(file), 1000);
    if (format === 'html' && !active.id && active.change === snapshot) active.dirty = false;
    dialog.close();
    inform(title + 'を書き出しました。');
    showSaveState();
  } catch {
    status.textContent = title + 'を書き出せませんでした。もう一度お試しください。';
  } finally {
    control.disabled = false;
    buttons.forEach(button => { button.disabled = false; });
    dialog.removeAttribute('aria-busy');
  }
}

async function startWorkspace() {
  show('workspace');
  await templateLibrary.load();
  await Promise.all([refreshDrafts(), outline.refreshList()]);
  const link = new URL(location.href);
  const outlineId = link.searchParams.get('outline');
  const deckId = link.searchParams.get('deck');
  const file = link.searchParams.get('f');
  if (outlineId) {
    await outline.open(outlineId);
  } else if (file) {
    const opened = await loadSource(file);
    if (opened && link.searchParams.get('view') === '1') await openSlideView();
  } else if (deckId) {
    await loadSavedDeck(deckId);
  }
}

function report(action) {
  return Promise.resolve().then(action).catch(error => inform(error.message));
}

$('draft-search').addEventListener('input', renderDrafts);
$('draft-search').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  const value = $('draft-search').value.trim().replace(/^['"]|['"]$/g, '');
  if (/^(?:\/|~\/|file:\/\/)/.test(value)) {
    event.preventDefault();
    report(() => loadSource(value.startsWith('file:') ? decodeURIComponent(new URL(value).pathname) : value));
    return;
  }
  const matches = $('drafts').querySelectorAll('[data-open-draft]');
  if (matches.length === 1) matches[0].click();
});
$('back').addEventListener('click', () => {
  if (templateBoard) templateLibrary.returnToList();
  else report(goHome);
});
async function openFile(file) {
  if (!file || !/\.(?:html?|pptx|pdf)$/i.test(file.name) || !confirmLeaving()) return;
  if (!templateLibrary.close()) return;
  return openLatest(async () => {
    if (/\.pptx$/i.test(file.name)) {
      inform('PowerPointを読み込んでいます…');
      const { importPowerPoint } = await import('./pptx-import.js');
      const imported = await importPowerPoint(file);
      const notification = imported.failedSlides
        ? 'PowerPointを開きました。' + imported.failedSlides + 'ページで表示を確認してください。'
        : 'PowerPointを開きました。';
      return { ...imported, file, notification };
    }
    if (/\.pdf$/i.test(file.name)) {
      inform('PDFを読み込んでいます…');
      const { importPdf } = await import('./pdf-import.js');
      const imported = await importPdf(file);
      return { ...imported, notification: 'PDFを開きました。' };
    }
    if (file.size > 12 * 1024 * 1024) throw new Error('読み込めるHTMLは12 MBまでです。');
    return { html: await file.text(), name: file.name };
  });
}

$('html-file').addEventListener('change', event => {
  const [file] = event.target.files;
  event.target.value = '';
  report(() => openFile(file));
});
$('workspace').addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
$('workspace').addEventListener('drop', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  const [file] = event.dataTransfer.files;
  if (file && !/\.(?:html?|pptx|pdf)$/i.test(file.name)) {
    inform('HTML・PowerPoint・PDFのファイルを選んでください。');
    return;
  }
  report(() => openFile(file));
});

$('save').addEventListener('click', () => {
  if (templateBoard) templateLibrary.submit();
  else report(() => saveDraft(deck, true));
});
$('export').addEventListener('click', () => {
  $('export-status').textContent = '';
  $('export-dialog').showModal();
});
$('close-export').addEventListener('click', () => $('export-dialog').close());
$('export-dialog').addEventListener('cancel', event => { if ($('export').disabled) event.preventDefault(); });
for (const button of $('export-dialog').querySelectorAll('[data-export-format]')) {
  button.addEventListener('click', () => exportDeck(button.dataset.exportFormat));
}
const templateLibrary = setupTemplates({
  api, board, openDeck: loadDeck, createFromTemplate: id => outline.open(undefined, false, id), openCliGuide,
  showTemplates(visible) {
    openRequest++;
    setBoardContext(null);
    show(visible ? 'template-settings' : 'workspace');
  },
  showAuthor(draft, selection) {
    const scroll = templateBoard ? $('stage').scrollTop : 0;
    setBoardContext(draft);
    show('editor');
    board.open(selection);
    $('stage').scrollTop = scroll;
  },
  updateAuthor({ name, status, busy, canReload }) {
    showDeckName(name, false);
    $('deck-state').textContent = status;
    $('save').disabled = $('cli-deck').disabled = busy;
    $('reload-deck').hidden = !canReload;
    $('reload-deck').disabled = busy;
    board.syncUndo();
  },
  onTemplates(items) {
    templates = items;
    $('open-outline').disabled = !templates.length;
  },
});
const cliGuide = $('cli-guide');
const copyCliCommand = $('copy-cli-command');
const copyCliPath = $('copy-cli-path');
let cliPath;
let cliGuideVersion = 0;
const copyTimers = new Map();

function showCliCopied(button, copied) {
  button.querySelector('.icon-copy').hidden = copied;
  button.querySelector('.icon-check').hidden = !copied;
  button.setAttribute('aria-label', button.title + (copied ? '済み' : ''));
}

function openCliGuide(path, projectRoot) {
  cliGuideVersion++;
  cliPath = path;
  for (const button of [copyCliCommand, copyCliPath]) {
    clearTimeout(copyTimers.get(button));
    copyTimers.delete(button);
    showCliCopied(button, false);
  }
  $('cli-copy-error').textContent = '';
  $('cli-save-first').hidden = Boolean(path);
  $('cli-guide-steps').hidden = !path;
  if (path) {
    const directory = projectRoot ?? (path.slice(0, path.lastIndexOf('/')) || '/');
    const escaped = directory.replaceAll("'", "'\\''");
    $('cli-command').textContent = "cd '" + escaped + "'";
    $('cli-file').textContent = path.slice(directory === '/' ? 1 : directory.length + 1);
  }
  cliGuide.showModal();
}

function openOutlineDeck(html, name, source, folder) {
  return openLatest(async () => {
    const { document } = openDocument(html);
    const output = await createResources(templates).bundle(document, source, { keepTheme: true, onDisk: true });
    const savedHtml = serialize(output);
    // A folder picked in the outline dialog gets a regular HTML file there, edited in place like any original file.
    if (folder) return api('/api/source-files', 'POST', { folder, name, html: savedHtml });
    const saved = await api('/api/decks', 'POST', { html: savedHtml, name });
    return { ...saved, html: savedHtml };
  });
}

const outline = setupOutline({
  api, getTemplates: () => templates, openDeck: openOutlineDeck, dateFormat: draftDate, inform, openCliGuide, onOpen: () => { openRequest++; },
});
async function openDeckCli() {
  const active = deck;
  if (!active) return;
  if (!active.id) {
    openCliGuide(active.path, active.projectRoot);
    return;
  }
  if (active.dirty || active.saving) await saveDraft(active);
  if (active !== deck || templateBoard || cliGuide.open) return;
  openCliGuide(active.path, active.projectRoot);
}
$('cli-deck').addEventListener('click', () => {
  if (templateBoard) templateLibrary.editWithCli();
  else report(openDeckCli);
});
$('close-cli-guide').addEventListener('click', () => cliGuide.close());
async function copyCliText(button, text) {
  const version = cliGuideVersion;
  $('cli-copy-error').textContent = '';
  try {
    await navigator.clipboard.writeText(text);
    if (!cliGuide.open || cliGuideVersion !== version) return;
    clearTimeout(copyTimers.get(button));
    showCliCopied(button, true);
    copyTimers.set(button, setTimeout(() => {
      showCliCopied(button, false);
      copyTimers.delete(button);
    }, 1600));
  } catch {
    if (cliGuide.open && cliGuideVersion === version) $('cli-copy-error').textContent = 'コピーできませんでした。';
  }
}
copyCliCommand.addEventListener('click', () => copyCliText(copyCliCommand, $('cli-command').textContent));
copyCliPath.addEventListener('click', () => { if (cliPath) copyCliText(copyCliPath, cliPath); });
$('reload-deck').addEventListener('click', () => report(async () => {
  if (templateBoard) return templateLibrary.reloadFromCli();
  const active = deck;
  if (!active?.id || !active.sourcePptx) return;
  if (active.saving) await active.saving;
  if (active === deck && confirmLeaving()) await loadSavedDeck(active.id, active.sourcePptx);
}));
document.addEventListener('pointerdown', () => { document.documentElement.dataset.pointer = ''; }, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') delete document.documentElement.dataset.pointer;
}, true);
window.addEventListener('beforeunload', event => {
  if (!deck?.dirty) return;
  event.preventDefault();
  event.returnValue = '';
});
report(startWorkspace);
