import { createPage, openDocument, prepareTemplateSlides, repeatableSlide, serialize, slideFields } from './document.js';
import { syncSlideChrome } from './slide-chrome.js';
import { icon } from './board.js';

const $ = id => document.getElementById(id);

function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function outlineDocument(starter, pages, title) {
  const parsed = openDocument(starter);
  const { document } = parsed;
  const slides = prepareTemplateSlides(document, parsed.slides);
  const sample = repeatableSlide(slides);
  document.title = title;
  const cover = slides.find(slide => slide.matches('.cover, .title-slide'));
  if (cover) slideFields(cover).find(field => field.id === 'title')?.write(title);
  if (!pages.length) {
    if (!cover && slides[0]) slideFields(slides[0]).find(field => field.id === 'title')?.write(title);
  } else {
    const newSlides = pages.map(page => createPage(document, sample, {
      title: page.title.trim(), message: page.message.trim(), evidence: page.evidence.trim(),
    }));
    if (sample) sample.replaceWith(...newSlides);
    else slides.at(-1).after(...newSlides);
  }
  syncSlideChrome(document, [...document.querySelectorAll('section.slide')].filter(slide => !slide.parentElement.closest('section.slide')));
  return serialize(document);
}

export function setupOutline({ api, getTemplates, openDeck, dateFormat, inform, openCliGuide, onOpen }) {
  const dialog = $('outline-dialog');
  const openButton = $('outline-open-board');
  const close = $('close-outline');
  const input = $('outline-input');
  const name = $('outline-name');
  const addPage = $('add-outline-page');
  const cli = $('cli-outline');
  const draft = $('outline-pages');
  const history = $('outline-history');
  const status = $('outline-status');
  const saveStatus = $('outline-save-status');
  const retry = $('retry-outline-save');
  const undoPage = $('undo-outline-page');
  const templateChoice = $('outline-template');
  const folderChoice = $('outline-folder');
  const folderMemory = 'storyboard-outline-folder';
  let folders = [];
  const list = $('outline-drafts');
  const draftPath = '/api/outline-drafts';
  let active;
  let loading = false;
  let loadError;
  let requestedId;
  let listRequest = 0;

  const unsaved = session => !!session && session.version !== session.saved;
  const hasContent = session => session && (session.title.trim() || session.turns.length || session.pages.length || session.input.trim());

  async function refreshList() {
    const request = ++listRequest;
    try {
      const records = await api(draftPath);
      if (request !== listRequest) return;
      list.replaceChildren(...records.map(record => {
        const row = element('div', '', 'li draft-row');
        const button = element('button', record.name, 'draft-open');
        button.type = 'button';
        button.title = record.name;
        button.addEventListener('click', () => open(record.id));
        const updated = new Date(record.updatedAt);
        const time = element('time', dateFormat.format(updated), 'draft-date lb');
        time.dateTime = updated.toISOString();
        const remove = element('button', undefined, 'ib');
        remove.type = 'button';
        remove.title = '骨子を削除';
        remove.setAttribute('aria-label', record.name + 'を削除');
        remove.append(icon('trash-2'));
        remove.addEventListener('click', async () => {
          if (!window.confirm(record.name + ' を削除しますか？')) return;
          try {
            if (active?.id === record.id) {
              await saveNow(active);
              active = null;
            }
            await api(draftPath + '/' + record.id, 'DELETE');
            await refreshList();
          } catch (error) {
            inform(error.message);
          }
        });
        row.append(button, time, remove);
        return row;
      }));
      list.closest('.outline-list').hidden = !records.length;
    } catch {
      if (request !== listRequest) return;
      list.closest('.outline-list').hidden = false;
      const button = element('button', '骨子の一覧を再読み込み', 'quiet');
      button.type = 'button';
      button.addEventListener('click', refreshList);
      list.replaceChildren(button);
    }
  }

  function newSession(id, record) {
    return {
      id, ...record,
      turns: record?.turns ?? [], pages: record?.pages ?? [], input: record?.input ?? '',
      title: record?.title ?? '', template: record?.template ?? '', revision: record?.revision ?? 0,
      version: 0, saved: 0,
    };
  }

  function syncOutlineLink() {
    const link = new URL(location.href);
    if (dialog.open && active?.path) link.searchParams.set('outline', active.id);
    else link.searchParams.delete('outline');
    if (link.href !== location.href) window.history.replaceState(window.history.state, '', link);
  }

  function showSaveStatus() {
    const problem = loadError || active?.problem;
    const message = loading ? '読み込み中…' : active?.openingBoard ? '資料を作成中…' : problem?.message ||
      (unsaved(active) ? '保存中…' : active?.revision && hasContent(active) ? '保存済み' : '');
    if (saveStatus.textContent !== message) saveStatus.textContent = message;
    retry.hidden = loading || !problem;
    retry.textContent = problem?.status === 409 ? '保存済みを開く' : '再試行';
  }

  function saveNow(session = active) {
    if (!session?.revision) return Promise.resolve();
    clearTimeout(session.timer);
    if (session.saving) return session.saving;
    if (!unsaved(session)) return Promise.resolve();
    session.problem = null;
    if (active === session) showSaveStatus();
    session.saving = (async () => {
      while (unsaved(session)) {
        const version = session.version;
        const { revision, title, turns, pages, input, template } = session;
        const body = { revision, title, turns, pages, input, template };
        const keepalive = new TextEncoder().encode(JSON.stringify(body)).length < 60 * 1024;
        const result = await api(draftPath + '/' + session.id, 'PUT', body, { keepalive });
        session.revision = result.revision;
        session.path = result.path;
        session.saved = version;
      }
    })().catch(error => {
      session.problem = error;
      throw error;
    }).finally(() => {
      session.saving = null;
      if (active === session) {
        showSaveStatus();
        refreshControls();
        syncOutlineLink();
      }
    });
    return session.saving;
  }

  function queueSave(session) {
    session.version++;
    showSaveStatus();
    clearTimeout(session.timer);
    session.timer = setTimeout(() => { saveNow(session).catch(() => {}); }, 350);
  }

  async function open(id, discard = false, templateId) {
    if (loading || active?.openingBoard) return;
    onOpen();
    $('outline-title').textContent = templateId ? '資料を作成' : '骨子をつくる';
    const previous = active;
    requestedId = id;
    loadError = null;
    loading = true;
    if (!dialog.open) dialog.showModal();
    showSaveStatus();
    refreshControls();
    try {
      await loadFolders();
      if (!discard && previous && previous.id !== id) await saveNow(previous);
      if (!id) {
        active = newSession(crypto.randomUUID(), { template: templateId });
      } else if (!discard && previous?.id === id && unsaved(previous)) {
        active = previous;
      } else {
        const record = await api(draftPath + '/' + encodeURIComponent(id));
        if (!record) throw new Error('保存した骨子が見つかりません。');
        active = newSession(id, record);
      }
    } catch (error) {
      active = unsaved(previous) ? previous : null;
      if (!active) loadError = error;
    } finally {
      loading = false;
      render();
      if (active && dialog.open) name.focus();
    }
    if (previous && previous.id !== active?.id && previous.revision) refreshList();
    return active?.id === id;
  }

  function refreshControls() {
    const locked = loading || !active || active.openingBoard;
    const saved = Boolean(active?.revision);
    const pages = active?.pages ?? [];
    const title = active?.title.trim() || pages[0]?.title.trim();
    openButton.disabled = locked || !title || pages.some(page => !page.title.trim() || !page.message.trim());
    close.disabled = Boolean(active?.openingBoard);
    name.required = !saved;
    dialog.toggleAttribute('data-saved-outline', saved);
    $('outline-saved-notes').hidden = $('outline-saved-pages').hidden = !saved;
    addPage.disabled = locked || pages.length >= 100;
    $('reset-outline').hidden = !saved;
    $('reset-outline').disabled = locked;
    cli.hidden = !saved;
    cli.disabled = locked;
    undoPage.hidden = !active?.deletedPage;
    undoPage.disabled = locked;
    // Show the choice even with one template, so the person can see which template the deck will use.
    $('outline-template-choice').hidden = getTemplates().length === 0;
    draft.inert = !!locked;
    input.readOnly = name.readOnly = !!locked;
    templateChoice.disabled = locked;
    folderChoice.disabled = locked || folderChoice.dataset.picking === 'true';
  }

  // Where the deck is created: the board's own storage (''), or a folder the person picked in Finder.
  function renderFolders(selected = localStorage.getItem(folderMemory) ?? '') {
    const usable = folders.filter(folder => folder.available);
    folderChoice.replaceChildren(new Option('マイ資料', ''),
      ...usable.map(folder => new Option(folder.label, folder.key)), new Option('フォルダを選ぶ…', 'pick'));
    folderChoice.value = usable.some(folder => folder.key === selected) ? selected : '';
    folderChoice.dataset.current = folderChoice.value;
  }

  async function loadFolders() {
    try { folders = (await api('/api/folders')).folders ?? []; }
    catch { folders = []; }
    renderFolders();
  }

  function renderHistory(session) {
    const turns = session?.turns ?? [];
    $('outline-history-panel').hidden = turns.length === 0;
    history.replaceChildren(...turns.map(turn => {
      const message = element('article', '', 'conversation-turn ' + turn.role);
      message.append(element('strong', turn.role === 'user' ? 'あなた' : 'AI'), element('p', turn.content));
      return message;
    }));
    history.scrollTop = history.scrollHeight;
  }

  function renderPages(session) {
    const fields = [['title','タイトル',100], ['message','メッセージ',240], ['evidence','中身の案',260]];
    draft.replaceChildren(...(session?.pages ?? []).map((page, index) => {
      const card = element('section', '', 'outline-page');
      const number = element('h4', index + 1, 'outline-page-number');
      number.setAttribute('aria-label', (index + 1) + 'ページ目');
      const content = element('div', '', 'outline-page-fields');
      const actions = element('div', undefined, 'outline-page-actions');
      for (const [action, glyph, label, disabled] of [
        ['up', 'chevron-up', 'を上へ移動', index === 0],
        ['down', 'chevron-down', 'を下へ移動', index === session.pages.length - 1],
        ['remove', 'trash-2', 'を削除', false],
      ]) {
        const control = element('button', undefined, 'icon-control');
        control.type = 'button';
        control.title = (index + 1) + 'ページ目' + label;
        control.setAttribute('aria-label', control.title);
        control.dataset.action = action;
        control.disabled = disabled;
        control.append(icon(glyph));
        control.addEventListener('click', () => changePage(session, index, action));
        actions.append(control);
      }
      card.append(number, content, actions);
      for (const [key, label, limit] of fields) {
        const wrapper = element('label', label);
        wrapper.className = 'outline-' + key;
        const field = element('textarea');
        field.rows = key === 'title' ? 1 : 2;
        field.maxLength = limit;
        field.value = page[key];
        field.addEventListener('input', () => {
          page[key] = field.value;
          refreshControls();
          queueSave(session);
        });
        wrapper.append(field);
        content.append(wrapper);
      }
      return card;
    }));
  }

  function changePage(session, index, action) {
    if (active !== session || draft.inert) return;
    const [page] = session.pages.splice(index, 1);
    let position = index;
    if (action === 'remove') {
      session.deletedPage = { page, index };
    } else {
      delete session.deletedPage;
      position = index + (action === 'up' ? -1 : 1);
      session.pages.splice(position, 0, page);
    }
    renderPages(session);
    refreshControls();
    queueSave(session);
    const nextCard = draft.children[Math.min(position, session.pages.length - 1)];
    const control = nextCard?.querySelector('[data-action="' + action + '"]:enabled');
    (control ?? nextCard?.querySelector('textarea') ?? undoPage).focus();
  }

  function render() {
    const session = active;
    const templates = getTemplates();
    templateChoice.replaceChildren(...templates.map(template => new Option(template.name, template.id)));
    if (session) {
      if (!templates.some(template => template.id === session.template)) session.template = templates[0]?.id ?? '';
      templateChoice.value = session.template;
    }
    name.value = session?.title ?? '';
    input.value = session?.input ?? '';
    status.textContent = '';
    renderHistory(session);
    renderPages(session);
    refreshControls();
    showSaveStatus();
    syncOutlineLink();
  }

  async function openBoard() {
    if (openButton.disabled) return;
    const session = active;
    const template = getTemplates().find(item => item.id === session.template);
    if (!template) { status.textContent = 'テンプレートを選んでください。'; return; }
    session.openingBoard = true;
    refreshControls();
    showSaveStatus();
    try {
      await saveNow(session);
      const response = await fetch(template.starter);
      if (!response.ok) throw new Error('テンプレートを読み込めませんでした。');
      const title = session.title.trim() || session.pages[0].title.trim();
      const filename = title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 90).trim() || '資料';
      if (!dialog.open) return;
      const html = outlineDocument(await response.text(), session.pages, title);
      await openDeck(html, filename + '.html', template.starter, folderChoice.value || null);
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      session.openingBoard = false;
      refreshControls();
      showSaveStatus();
    }
  }

  $('open-outline').addEventListener('click', () => open());
  $('reset-outline').addEventListener('click', () => open());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (active?.openingBoard) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    syncOutlineLink();
    saveNow().catch(() => {}).then(refreshList);
  });
  $('outline-form').addEventListener('submit', event => {
    event.preventDefault();
    openBoard();
  });
  cli.addEventListener('click', async () => {
    const session = active;
    if (!session) return;
    try {
      await saveNow(session);
      if (active === session && dialog.open) openCliGuide(session.path);
    } catch (error) {
      status.textContent = error.message;
    }
  });
  undoPage.addEventListener('click', () => {
    if (!active?.deletedPage || undoPage.disabled) return;
    const { page, index } = active.deletedPage;
    delete active.deletedPage;
    active.pages.splice(index, 0, page);
    renderPages(active);
    refreshControls();
    queueSave(active);
    draft.children[index]?.querySelector('textarea')?.focus();
  });
  addPage.addEventListener('click', () => {
    const session = active;
    if (!session || addPage.disabled) return;
    session.pages.push({ title: '', message: '', evidence: '' });
    renderPages(session);
    refreshControls();
    queueSave(session);
    draft.lastElementChild?.querySelector('textarea')?.focus();
  });
  name.addEventListener('input', () => {
    active.title = name.value;
    refreshControls();
    if (active.revision) queueSave(active);
  });
  input.addEventListener('input', () => {
    active.input = input.value;
    refreshControls();
    queueSave(active);
  });
  folderChoice.addEventListener('change', async () => {
    const previous = folderChoice.dataset.current ?? '';
    if (folderChoice.value !== 'pick') {
      localStorage.setItem(folderMemory, folderChoice.value);
      folderChoice.dataset.current = folderChoice.value;
      return;
    }
    folderChoice.dataset.picking = 'true';
    refreshControls();
    status.textContent = 'Finderの画面で保存先のフォルダを選んでください。';
    try {
      const result = await api('/api/folders/pick', 'POST', {});
      folders = result.folders ?? folders;
      if (result.key) localStorage.setItem(folderMemory, result.key);
      renderFolders(result.key ?? previous);
      status.textContent = '';
    } catch (error) {
      renderFolders(previous);
      status.textContent = error.message;
    } finally {
      delete folderChoice.dataset.picking;
      refreshControls();
    }
  });
  templateChoice.addEventListener('change', () => {
    active.template = templateChoice.value;
    if (active.revision) queueSave(active);
  });
  retry.addEventListener('click', () => {
    if (loadError) return open(requestedId);
    if (active?.problem?.status === 409) {
      if (!unsaved(active) || window.confirm('この画面の未保存の変更を破棄して、保存済みの骨子を開きますか？')) open(active.id, true);
    } else {
      saveNow().catch(() => {});
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveNow().catch(() => {});
  });
  window.addEventListener('beforeunload', event => {
    if (!unsaved(active)) return;
    saveNow().catch(() => {});
    event.preventDefault();
    event.returnValue = '';
  });
  return { refreshList, open };
}
