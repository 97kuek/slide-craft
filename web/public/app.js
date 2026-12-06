import { openDocument, serialize, slideFields } from './document.js';
import { createBoard, icon } from './board.js';
import { createResources } from './resources.js';
import { setupSkills } from './skills-ui.js';

const $ = id => document.getElementById(id);
const notice = $('notice');
let templates = [];
let drafts = [];
const draftDate = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
let deck = null;
let proposal = null;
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

async function api(path, method = 'GET', body) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'content-type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '通信に失敗しました。');
  return data;
}

function show(id) {
  for (const view of ['login', 'workspace', 'editor']) $(view).hidden = view !== id;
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
  if (!await leaveEditor()) return;
  clearTimeout(deck?.saveTimer);
  deck = null;
  show('workspace');
  $('draft-search').value = '';
  await refreshDrafts();
}

async function refreshDrafts() {
  const search = $('draft-search');
  search.disabled = true;
  $('drafts').setAttribute('aria-busy', 'true');
  try {
    drafts = await api('/api/decks');
    renderDrafts();
  } finally {
    search.disabled = false;
    $('drafts').removeAttribute('aria-busy');
  }
}

function renderDrafts() {
  const query = $('draft-search').value.trim().toLocaleLowerCase();
  const matches = drafts.filter(draft => draft.name.toLocaleLowerCase().includes(query));
  if (!matches.length) {
    const message = query ? '一致する資料がありません。' : '保存した資料がここに表示されます。';
    $('drafts').replaceChildren(element('p', message, 'lb list-empty'));
    return;
  }

  $('drafts').replaceChildren(...matches.map(draft => {
    const row = element('div', null, 'li draft-row');
    const open = button(draft.name, () => report(async () => {
      const stored = await api('/api/decks/' + draft.id);
      loadDeck(stored.html, stored.name, stored);
    }), 'draft-open');
    open.dataset.openDraft = '';
    const date = new Date(draft.updatedAt.replace(' ', 'T') + 'Z');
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
    row.append(open, updated, remove);
    return row;
  }));
}

function renderTemplates() {
  $('templates').replaceChildren(...templates.map(template => {
    const card = element('article', null, 'template');
    const actions = element('div');
    const open = (path, name) => report(async () => {
      const response = await fetch(path);
      if (!response.ok) throw new Error('テンプレートを開けませんでした。');
      loadDeck(await response.text(), name, { source: path });
      $('template-dialog').close();
    });
    actions.append(button('新規作成', () => open(template.starter, '新しい資料.html'), 'btn'));
    if (template.example) actions.append(button('サンプルを開く', () => open(template.example, 'サンプル.html'), 'btn'));
    card.append(element('h3', template.name), element('p', template.description), actions);
    return card;
  }));
}

function loadDeck(html, name, values = {}) {
  const parsed = openDocument(html);
  deck = {
    ...parsed,
    name,
    source: values.source ?? '/' + name,
    id: values.id,
    revision: values.revision,
    change: 0,
    dirty: false,
    resources: createResources(templates),
  };
  $('deck-name').textContent = name;
  $('instruction').value = '';
  show('editor');
  board.open();
  showSaveState();
}

const board = createBoard({ getDeck: () => deck, onChange: changed, inform });

function showSaveState() {
  if (!deck) return;
  const state = $('deck-state');
  state.textContent = deck.saving ? '保存中…' : deck.saveBlocked ? '保存を確認してください' :
    deck.dirty ? '未保存の変更' : deck.id ? 'マイ資料に保存済み' : 'ブラウザで編集中';
}

function queueSave(active) {
  clearTimeout(active.saveTimer);
  if (!active.id || active.saveBlocked) return;
  active.saveTimer = setTimeout(() => {
    if (deck === active && active.dirty) report(() => saveDraft(active));
  }, 900);
}

function changed() {
  deck.dirty = true;
  deck.change++;
  $('proposal').hidden = true;
  proposal = null;
  showSaveState();
  queueSave(deck);
}

async function saveDraft(active, manual = false) {
  clearTimeout(active.saveTimer);
  if (active.saving) {
    await active.saving;
    if (!active.dirty) return;
    clearTimeout(active.saveTimer);
  }
  if (!manual && !active.dirty) return;
  const snapshot = active.change;
  active.saving = (async () => {
    const output = await active.resources.bundle(active.document, active.source, { keepTheme: true });
    const path = active.id ? '/api/decks/' + active.id : '/api/decks';
    const saved = await api(path, active.id ? 'PUT' : 'POST', {
      html: serialize(output), name: active.name, revision: active.revision,
    });
    active.id = saved.id;
    active.revision = saved.revision;
    active.saveBlocked = false;
    if (active.change === snapshot) active.dirty = false;
    else queueSave(active);
    if (manual) inform('マイ資料に保存しました。');
  })();
  $('save').disabled = true;
  showSaveState();
  try {
    await active.saving;
  } catch (error) {
    active.saveBlocked = true;
    throw error;
  } finally {
    active.saving = null;
    $('save').disabled = false;
    showSaveState();
  }
}

async function exportDeck() {
  const active = deck;
  const snapshot = active.change;
  const control = $('export');
  control.disabled = true;
  try {
    const output = await active.resources.bundle(active.document, active.source);
    const file = URL.createObjectURL(new Blob([serialize(output)], { type: 'text/html;charset=utf-8' }));
    const download = element('a');
    download.href = file;
    download.download = active.name.replace(/\.[^.]+$/, '') + '_編集済み.html';
    download.click();
    setTimeout(() => URL.revokeObjectURL(file), 1000);
    if (!active.id && active.change === snapshot) active.dirty = false;
    inform('HTMLを書き出しました。');
    showSaveState();
  } finally {
    control.disabled = false;
  }
}

async function requestProposal() {
  const active = deck;
  const slide = board.currentIndex();
  const snapshot = deck.change;
  const fields = slideFields(deck.slides[slide]).map(field => ({
    id: field.id, label: field.label, value: field.read(),
  }));
  if (fields.length > 24 || fields.some(field => field.value.length > 2000)) {
    inform('AIに渡せるのは24欄まで、1欄につき2,000文字までです。');
    return;
  }

  $('ai-submit').disabled = true;
  $('proposal').hidden = true;
  const instruction = $('instruction').value.trim();
  const skillId = $('active-skill').value;
  if (!instruction) {
    $('ai-submit').disabled = false;
    return;
  }
  $('ai-submit').textContent = '修正案を作成中…';
  try {
    const response = await api('/api/ai', 'POST', { fields, instruction, skillId: skillId || undefined });
    if (active !== deck || slide !== board.currentIndex() || snapshot !== deck.change || skillId !== $('active-skill').value) {
      inform('スライドが変わりました。必要な場合はAIにもう一度依頼してください。');
      return;
    }
    proposal = { ...response, slide, snapshot };
    const area = $('proposal');
    area.hidden = false;
    if (!proposal.edits.length) {
      area.textContent = '変更案はありません。';
      return;
    }
    const before = new Map(fields.map(field => [field.id, field]));
    const list = element('ul');
    for (const edit of proposal.edits) {
      const field = before.get(edit.id);
      if (!field) continue;
      const entry = element('li');
      entry.append(element('strong', field.label), element('div', '現在  ' + field.value), element('div', '提案  ' + edit.value));
      list.append(entry);
    }
    area.replaceChildren(list, button('提案を適用', applyProposal, 'primary'), button('閉じる', () => {
      area.hidden = true;
      proposal = null;
    }, 'quiet'));
  } finally {
    $('ai-submit').disabled = false;
    $('ai-submit').textContent = 'AIに修正を依頼';
  }
}

function applyProposal() {
  if (!proposal || proposal.snapshot !== deck.change || proposal.slide !== board.currentIndex()) return;
  const fields = new Map(slideFields(deck.slides[board.currentIndex()]).map(field => [field.id, field]));
  for (const edit of proposal.edits) fields.get(edit.id)?.write(edit.value);
  changed();
  $('ai-dialog').close();
  board.refresh();
}

async function startWorkspace(email) {
  $('email').textContent = email;
  $('email').title = email;
  $('account').hidden = false;
  show('workspace');
  const response = await fetch('/slide-kit/templates.json');
  if (!response.ok) throw new Error('テンプレートを読み込めませんでした。');
  templates = await response.json();
  renderTemplates();
  await refreshDrafts();
}

async function signIn() {
  const session = await api('/api/session');
  if (session.email) return startWorkspace(session.email);
  const script = element('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.addEventListener('error', () => {
    $('google-button').textContent = 'Googleログインを読み込めませんでした。再読み込みしてください。';
  });
  script.addEventListener('load', () => {
    window.google.accounts.id.initialize({
      client_id: session.clientId,
      nonce: session.nonce,
      use_fedcm_for_button: true,
      callback: ({ credential }) => report(async () => {
        const account = await api('/api/login', 'POST', { credential });
        await startWorkspace(account.email);
      }),
    });
    window.google.accounts.id.renderButton($('google-button'), {
      theme: 'outline', size: 'large', text: 'continue_with', locale: 'ja',
    });
  });
  document.head.append(script);
}

function report(action) {
  return Promise.resolve().then(action).catch(error => inform(error.message));
}

$('draft-search').addEventListener('input', renderDrafts);
$('draft-search').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  const matches = $('drafts').querySelectorAll('[data-open-draft]');
  if (matches.length === 1) matches[0].click();
});
$('open-templates').addEventListener('click', () => $('template-dialog').showModal());
$('close-templates').addEventListener('click', () => $('template-dialog').close());
$('back').addEventListener('click', () => report(goHome));
$('logout').addEventListener('click', () => report(async () => {
  if (!await leaveEditor()) return;
  await api('/api/logout', 'POST');
  window.google?.accounts.id.disableAutoSelect();
  deck = null;
  location.reload();
}));
$('html-file').addEventListener('change', event => report(async () => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file || !confirmLeaving()) return;
  if (file.size > 12 * 1024 * 1024) throw new Error('読み込めるHTMLは12 MBまでです。');
  loadDeck(await file.text(), file.name);
}));
$('asset-folder').addEventListener('change', event => {
  deck.resources.addFiles(event.target.files);
  event.target.value = '';
  changed();
  board.refreshPreviews();
});
$('save').addEventListener('click', () => report(() => saveDraft(deck, true)));
$('export').addEventListener('click', () => report(exportDeck));
async function refreshSkillChoices(keepSelection = false) {
  const select = $('active-skill');
  const current = keepSelection ? select.value : '';
  select.replaceChildren(new Option('スキルを使わない', ''));
  const skills = await api('/api/skills');
  select.append(...skills.map(skill => new Option(skill.name, skill.id)));
  if (skills.some(skill => skill.id === current)) select.value = current;
}

setupSkills(api);
$('skills-dialog').addEventListener('close', () => {
  if ($('ai-dialog').open) report(() => refreshSkillChoices(true));
});
$('active-skill').addEventListener('change', () => {
  $('proposal').hidden = true;
  proposal = null;
});
$('open-ai').addEventListener('click', () => {
  const index = board.currentIndex();
  $('ai-target').textContent = (index + 1) + 'ページ目';
  $('proposal').hidden = true;
  proposal = null;
  $('ai-dialog').showModal();
  report(refreshSkillChoices);
});
$('close-ai').addEventListener('click', () => $('ai-dialog').close());
$('ai-form').addEventListener('submit', event => {
  event.preventDefault();
  requestProposal().catch(error => {
    const outcome = $('proposal');
    outcome.hidden = false;
    outcome.textContent = error.message;
  });
});
window.addEventListener('beforeunload', event => {
  if (!deck?.dirty) return;
  event.preventDefault();
  event.returnValue = '';
});
signIn().catch(error => { $('google-button').replaceChildren(element('p', error.message)); });
