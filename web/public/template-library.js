import { icon } from './board.js';
import { openDocument, prepareTemplateSlides, serialize } from './document.js';
import { createResources, dataUrl } from './resources.js';
import { insertTemplatePart, starterTemplate } from './template-components.js';
import { readTemplateTheme, setTemplateTheme } from './template-theme.js';

const $ = id => document.getElementById(id);
const path = '/api/templates';
const limit = 12 * 1024 * 1024;

async function textFrom(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('テンプレートを開けませんでした。');
  return response.text();
}

export function setupTemplates({ api, onTemplates, openDeck, showTemplates, openCliGuide, showAuthor, updateAuthor, board }) {
  const screen = $('template-settings');
  const heading = $('template-settings-title');
  const close = $('close-template-settings');
  const form = $('template-form');
  const registration = $('template-register');
  const inspector = $('template-inspector');
  const library = $('template-library');
  const status = $('template-status');
  const editStatus = $('template-edit-status');
  const assetPicker = $('template-assets');
  const assetName = $('template-assets-name');
  const code = $('template-html');
  const drawer = $('template-code-drawer');
  const part = $('template-part');
  const imagePicker = $('template-image');
  const addPart = $('add-template-part');
  const themeFields = [...form.querySelectorAll('[data-template-theme]')];
  const fields = [$('template-name'), $('template-description'), code];
  const controls = [...form.querySelectorAll('button'), close, $('new-template'), $('template-file'),
    $('register-template'), assetPicker, imagePicker];
  const read = () => Object.fromEntries(fields.map(field => [field.id.slice('template-'.length), field.value]));
  let builtIn = [];
  let current = null;
  let baseline = null;
  let busy = false;
  let stage = 'list';
  let sourceName = '';
  let sourceFiles = [];
  let draft = null;
  let htmlTimer;
  let pendingHtml = false;

  function isDirty() {
    if (stage === 'list' || !baseline) return false;
    const values = read();
    return sourceFiles.length > 0 || Object.keys(baseline).some(key => values[key] !== baseline[key]);
  }

  function refreshState() {
    if (!draft) return;
    const blocked = busy || pendingHtml;
    draft.blocked = blocked;
    $('stage').inert = blocked;
    addPart.disabled = part.disabled = blocked || !draft.slides.length;
    for (const field of themeFields) field.disabled = blocked || !draft.slides.length;
    updateAuthor({
      name: fields[0].value.trim() || 'テンプレートを作成',
      status: busy ? '保存中…' : isDirty() ? '未保存の変更' : current ? '保存済み' : '',
      busy,
      canReload: Boolean(current?.sourceFile),
    });
  }

  function canLeave() {
    return !busy && (!isDirty() || window.confirm('保存していないテンプレートの変更を破棄しますか？'));
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    fields.forEach(field => { field.readOnly = true; });
    const message = stage === 'author' ? editStatus : status;
    message.textContent = '';
    refreshState();
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
      fields.forEach(field => { field.readOnly = false; });
      refreshState();
    }
  }

  function setStage(next) {
    stage = next;
    const author = stage === 'author';
    const registering = stage === 'register';
    registration.hidden = !registering;
    library.hidden = registering;
    form.hidden = !author && !registering;
    $('template-theme').hidden = !author;
    $('template-insert-panel').hidden = !author;
    heading.textContent = registering ? 'テンプレートHTMLを登録' : 'テンプレート設定';
    close.title = registering ? 'テンプレート設定へ戻る' : 'マイ資料へ戻る';
    close.setAttribute('aria-label', close.title);
    if (author) inspector.append(form);
    else {
      registration.prepend(form);
      drawer.open = false;
    }
  }

  function openDraft(parsed, selection) {
    const assets = templateResources();
    draft = { ...parsed, ...assets, change: 0, author: true };
    pendingHtml = false;
    const values = readTemplateTheme(draft.document);
    for (const field of themeFields) {
      const value = values[field.dataset.templateTheme];
      if (field.type === 'radio') field.checked = field.value === value;
      else field.value = value;
      if (field.type === 'range') updateRange(field);
    }
    showAuthor(draft, selection);
    refreshState();
  }

  function edit(record, importedName = '', selection = 0) {
    const parsed = importedName ? null : openDocument(record.html);
    clearTimeout(htmlTimer);
    current = record.id ? record : null;
    sourceName = importedName;
    sourceFiles = [];
    assetName.textContent = '';
    editStatus.textContent = '';
    $('delete-template').hidden = !current;
    fields.forEach(field => { field.value = record[field.id.slice('template-'.length)] ?? ''; });
    setStage(importedName ? 'register' : 'author');
    baseline = importedName ? { name: '', description: '', html: '' } : read();
    if (parsed) openDraft(parsed, selection);
    fields[0].focus({ preventScroll: true });
  }

  function showList() {
    clearTimeout(htmlTimer);
    draft = null;
    pendingHtml = false;
    setStage('list');
    status.textContent = '';
  }

  function returnToList() {
    if (!canLeave()) return;
    showList();
    showTemplates(true);
    $('new-template').focus();
  }

  function render(items) {
    onTemplates(items);
    $('templates').replaceChildren(...items.map(item => {
      const row = document.createElement('article');
      row.className = 'template-row';
      const info = document.createElement('div');
      const name = document.createElement('h3');
      name.textContent = item.name;
      info.append(name);
      if (item.description) {
        const description = document.createElement('p');
        description.textContent = item.description;
        info.append(description);
      }
      const actions = document.createElement('div');
      actions.className = 'template-actions';
      const control = (label, glyph, action, compact = false) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = compact ? 'icon-control template-create' : 'quiet action-link';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.append(icon(glyph));
        if (!compact) button.append(label);
        button.addEventListener('click', () => run(action));
        return button;
      };
      async function create(example) {
        const source = example ? item.example : item.starter;
        let html = await textFrom(source);
        if (screen.hidden || stage !== 'list') return;
        if (!example) {
          const { document, slides } = openDocument(html);
          prepareTemplateSlides(document, slides);
          html = serialize(document);
        }
        showList();
        openDeck(html, (example ? 'サンプル' : '新しい資料') + '.html', { source });
      }
      if (item.example) actions.append(control('サンプル', 'arrow-right', () => create(true)));
      if (item.personal) actions.append(control('編集', 'file-pen-line', async () => edit(await api(path + '/' + item.id))));
      actions.append(control(item.name + 'で新規作成', 'plus', () => create(false), true));
      row.append(info, actions);
      return row;
    }));
  }

  async function refresh() {
    const personal = await api(path);
    render([...builtIn, ...personal.map(item => ({
      ...item, personal: true, starter: path + '/' + item.id + '/html', theme: '', stylesheets: [], assets: [],
    }))]);
  }

  function closeView() {
    if (screen.hidden && stage !== 'author') return true;
    if (!canLeave()) return false;
    showList();
    showTemplates(false);
    return true;
  }

  $('open-template-settings').addEventListener('click', () => {
    showList();
    showTemplates(true);
    heading.focus();
  });
  close.addEventListener('click', () => {
    if (stage === 'register') return returnToList();
    if (closeView()) $('open-template-settings').focus();
  });
  window.addEventListener('beforeunload', event => {
    if (!isDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  $('new-template').addEventListener('click', () => edit({ html: starterTemplate() }));
  $('template-file').addEventListener('change', event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    run(async () => {
      if (file.size > limit) throw new Error('登録できるHTMLは12 MBまでです。');
      edit({ name: file.name.replace(/\.html?$/i, '').slice(0, 80), html: await file.text() }, file.name);
    });
  });
  assetPicker.addEventListener('change', () => {
    const files = [...assetPicker.files];
    assetPicker.value = '';
    if (!files.length) return;
    sourceFiles = files;
    assetName.textContent = files[0].webkitRelativePath.split('/')[0];
    status.textContent = editStatus.textContent = '';
    if (draft) {
      Object.assign(draft, templateResources());
      draft.change++;
      board.refreshPreviews();
      refreshState();
    }
  });

  function templateResources() {
    const resources = createResources(builtIn);
    resources.addFiles(sourceFiles, { stripFolder: true });
    const sources = sourceName ? sourceFiles.filter(file => file.name === sourceName) :
      sourceFiles.filter(file => /\.html?$/i.test(file.name));
    const nested = sources.length === 1 ? sources[0].webkitRelativePath : '';
    const source = nested ? '/' + nested.slice(nested.indexOf('/') + 1) : '/' + (sourceName || 'template.html');
    return { resources, source };
  }

  function syncDraft() {
    draft.change++;
    code.value = serialize(draft.document);
    refreshState();
  }

  code.addEventListener('input', () => {
    if (!draft) return;
    clearTimeout(htmlTimer);
    pendingHtml = true;
    refreshState();
    htmlTimer = setTimeout(() => {
      try {
        const parsed = openDocument(code.value);
        openDraft(parsed, board.currentIndex());
        editStatus.textContent = '';
      } catch (error) {
        editStatus.textContent = error.message;
      }
    }, 180);
  });
  for (const field of fields.slice(0, 2)) field.addEventListener('input', refreshState);
  function updateRange(field) {
    const unit = field.dataset.templateTheme === 'textSize' ? '%' : ' px';
    const value = field.value + unit;
    field.labels[0].querySelector('output').value = value;
    field.setAttribute('aria-valuetext', value);
  }

  for (const field of themeFields) {
    field.addEventListener(field.type === 'radio' ? 'change' : 'input', () => {
      const style = setTemplateTheme(draft.document, { [field.dataset.templateTheme]: field.value });
      if (field.type === 'range') updateRange(field);
      syncDraft();
      if (field.type === 'radio') {
        board.refreshPreviews();
      } else {
        board.updatePreviews(document => {
          const previous = document.head.querySelector('style[data-slide-craft-theme]');
          if (previous) previous.textContent = style.textContent;
          else document.head.append(style.cloneNode(true));
        });
      }
    });
  }

  function add(kind, image) {
    board.editCurrentSlide((document, slide) => insertTemplatePart(document, slide, kind, image));
  }
  addPart.addEventListener('click', () => {
    if (part.value === 'image-file') imagePicker.click();
    else add(part.value);
  });
  imagePicker.addEventListener('change', () => {
    const [file] = imagePicker.files;
    imagePicker.value = '';
    if (!file) return;
    const opening = draft;
    const selected = board.currentIndex();
    if (!/^image\/(?:png|jpeg|gif|webp|svg\+xml|avif)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
      editStatus.textContent = '8 MB以下のPNG、JPEG、GIF、WebP、SVG、AVIFを選んでください。';
      return;
    }
    dataUrl(file).then(url => {
      if (draft === opening && board.currentIndex() === selected) add('image', { url, name: file.name.replace(/\.[^.]+$/, '') });
    }).catch(error => { if (draft === opening) editStatus.textContent = error.message; });
  });

  async function saveTemplate() {
    const body = read();
    if (!current || current.html !== body.html || sourceFiles.length) {
      const { document } = openDocument(body.html);
      const { resources, source } = templateResources();
      body.html = serialize(await resources.bundle(document, source, { keepTheme: true, strict: true }));
    }
    const saved = await api(current ? path + '/' + current.id : path, current ? 'PUT' : 'POST',
      { ...body, revision: current?.revision });
    current = saved;
    sourceFiles = [];
    sourceName = '';
    assetName.textContent = '';
    fields.forEach(field => { field.value = saved[field.id.slice('template-'.length)]; });
    baseline = read();
    $('delete-template').hidden = false;
    if (draft) openDraft(openDocument(saved.html), board.currentIndex());
    await refresh();
    return saved;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      await saveTemplate();
      showList();
      showTemplates(true);
      status.textContent = 'テンプレートを保存しました。';
    });
  });
  function validateForm() {
    if (form.checkValidity()) return true;
    if (stage === 'author') board.showPanel();
    form.reportValidity();
    return false;
  }

  function editWithCli() {
    if (busy || !validateForm()) return;
    run(async () => {
      const saved = current?.sourceFile && !isDirty() ? current : await saveTemplate();
      openCliGuide(saved.path);
    });
  }

  function reloadFromCli() {
    if (!current || !canLeave()) return;
    run(async () => {
      edit(await api(path + '/' + current.id), '', board.currentIndex());
      editStatus.textContent = 'CLIの変更を読み込みました。';
    });
  }

  $('delete-template').addEventListener('click', () => {
    if (!current || !window.confirm(current.name + ' を削除しますか？')) return;
    run(async () => {
      await api(path + '/' + current.id, 'DELETE');
      showList();
      showTemplates(true);
      await refresh();
      status.textContent = 'テンプレートを削除しました。';
    });
  });

  return {
    close: closeView,
    returnToList,
    editWithCli,
    reloadFromCli,
    syncDraft,
    submit() { if (!busy && validateForm()) form.requestSubmit(); },
    async load() {
      const response = await fetch('/slide-kit/templates.json');
      if (!response.ok) throw new Error('テンプレートを読み込めませんでした。');
      builtIn = await response.json();
      render(builtIn);
      try { await refresh(); }
      catch (error) { status.textContent = error.message; }
    },
  };
}
