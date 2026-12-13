import { pageIssues } from './template-checks.js';
import { icon } from './board.js';
import { openDocument, serialize } from './document.js';
import { createResources, dataUrl } from './resources.js';
import { insertTemplatePart, starterTemplate } from './template-components.js';
import { commonPartValues, hasCommonOverride, pruneCommonPartAssets, refreshChromeFrame, setCommonPart, syncSlideChrome } from './slide-chrome.js';
import { readTemplateTheme, setTemplateTheme } from './template-theme.js';

const $ = id => document.getElementById(id);
const path = '/api/templates';
const limit = 12 * 1024 * 1024;

async function textFrom(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('テンプレートを開けませんでした。');
  return response.text();
}

export function setupTemplates({ api, onTemplates, openDeck, createFromTemplate, showTemplates, openCliGuide, showAuthor, updateAuthor, board }) {
  const screen = $('template-settings');
  const heading = $('template-settings-title');
  const close = $('close-template-settings');
  const form = $('template-form');
  for (const select of form.querySelectorAll('select')) {
    const control = document.createElement('span');
    control.className = 'select-control compact-select';
    select.before(control);
    control.append(select, icon('chevron-down'));
  }
  const registration = $('template-register');
  const inspector = $('template-inspector');
  const library = $('template-library');
  const status = $('template-status');
  const editStatus = $('template-edit-status');
  const assetPicker = $('template-assets');
  const assetName = $('template-assets-name');
  // The template's HTML, kept as the third field next to the name and description. The CLI edits it; the board has no editor for it.
  const code = { id: 'template-html', value: '', readOnly: false };
  const part = $('template-part');
  const imagePicker = $('template-image');
  const addPart = $('add-template-part');
  const iconChoice = $('template-icon');
  const placement = $('template-placement');
  const movablePart = $('template-movable-part');
  const slot = $('template-slot');
  const movePart = $('move-template-part');
  const layoutWarning = $('template-layout-warning');
  const themeFields = [...form.querySelectorAll('[data-template-theme]')];
  const commonScope = $('template-common-scope');
  const commonFields = [...form.querySelectorAll('[data-common-key]')];
  const commonReset = [...form.querySelectorAll('[data-common-reset]')];
  const logoFile = $('template-logo-file');
  const fields = [$('template-name'), $('template-description'), code];
  const controls = [...form.querySelectorAll('button'), close, $('new-template'), $('template-file'),
    $('register-template'), assetPicker, imagePicker];
  const read = () => Object.fromEntries(fields.map(field => [field.id.slice('template-'.length), field.value]));
  let builtIn = [];
  let labels = {};
  const labeled = item => labels[item.id] ? { ...item, ...labels[item.id] } : item;
  let current = null;
  let baseline = null;
  let busy = false;
  let stage = 'list';
  let sourceName = '';
  let sourceFiles = [];
  let draft = null;
  const selectedSlide = () => draft?.slides[board.currentIndex()];

  function isDirty() {
    if (stage === 'list' || !baseline) return false;
    const values = read();
    return sourceFiles.length > 0 || Object.keys(baseline).some(key => values[key] !== baseline[key]);
  }

  function refreshState() {
    if (!draft) return;
    const blocked = busy;
    draft.blocked = blocked;
    $('stage').inert = blocked;
    addPart.disabled = part.disabled = movePart.disabled = blocked || !draft.slides.length;
    for (const field of [...themeFields, ...commonFields, commonScope, logoFile, ...commonReset]) {
      field.disabled = blocked || !draft.slides.length;
    }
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
    $('template-theme').hidden = $('template-common-parts').hidden = !author;
    // The name and description are asked when a template is created and changed from the list, not while editing it.
    $('template-details').hidden = author;
    $('template-insert-panel').hidden = !author;
    heading.textContent = registering ? 'テンプレートHTMLを登録' : 'テンプレート設定';
    close.title = registering ? 'テンプレート設定へ戻る' : 'マイ資料へ戻る';
    close.setAttribute('aria-label', close.title);
    if (author) inspector.append(form);
    else registration.prepend(form);
  }

  function openDraft(parsed, selection) {
    const assets = templateResources();
    draft = { ...parsed, ...assets, change: 0, author: true };
    $('template-layout-compatibility').hidden = Boolean(draft.document.head.querySelector('meta[name="slide-craft-layout"][content="variables-v1"]'));
    const values = readTemplateTheme(draft.document);
    for (const field of themeFields) {
      const value = values[field.dataset.templateTheme];
      if (field.type === 'radio') field.checked = field.value === value;
      else if (field.value !== String(value)) field.value = value;
      if (field.type === 'range') updateRange(field);
    }
    showAuthor(draft, selection);
    refreshSelection();
    refreshState();
  }

  function edit(record, importedName = '', selection = 0) {
    const parsed = importedName ? null : openDocument(record.html);
    current = record.id ? record : null;
    sourceName = importedName;
    sourceFiles = [];
    commonScope.value = 'all';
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
    draft = null;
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
        if (!example) return createFromTemplate(item.id);
        const source = item.example;
        const html = await textFrom(source);
        if (screen.hidden || stage !== 'list') return;
        showList();
        openDeck(html, 'サンプル.html', { source });
      }
      if (item.example) actions.append(control('サンプル', 'arrow-right', () => create(true)));
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'icon-control template-rename';
      rename.title = '名前と説明を変更';
      rename.setAttribute('aria-label', item.name + 'の名前と説明を変更');
      rename.append(icon('pencil'));
      rename.addEventListener('click', () => editLabel(row, info, item));
      actions.append(rename);
      if (item.personal) actions.append(control('編集', 'file-pen-line', async () => edit(await api(path + '/' + item.id))));
      actions.append(control(item.name + 'で新規作成', 'plus', () => create(false), true));
      row.append(info, actions);
      return row;
    }));
  }

  // The name and description turn into fields; Enter saves both, Esc or leaving them keeps the old ones.
  function editLabel(row, info, item, create) {
    const box = document.createElement('div');
    box.className = 'template-label';
    const name = document.createElement('input');
    Object.assign(name, { type: 'text', value: item.name, maxLength: 80, autocomplete: 'off', placeholder: 'テンプレート名' });
    name.setAttribute('aria-label', 'テンプレート名');
    const description = document.createElement('input');
    Object.assign(description, { type: 'text', value: item.description ?? '', maxLength: 180, autocomplete: 'off', placeholder: '説明' });
    description.setAttribute('aria-label', '説明');
    box.append(name, description);
    let done = false;
    const finish = async commit => {
      if (done) return;
      done = true;
      const values = { name: name.value.trim(), description: description.value.trim() };
      if (create) return create(commit && values.name ? values : null);
      if (!commit || !values.name || (values.name === item.name && values.description === (item.description ?? ''))) {
        box.replaceWith(info);
        return;
      }
      box.inert = true;
      try {
        const saved = await api('/api/template-labels/' + item.id, 'PUT', values);
        if (!item.personal) labels = { ...labels, [item.id]: { name: saved.name, description: saved.description } };
        await refresh();
        status.textContent = 'テンプレート名と説明を変更しました。';
      } catch (error) {
        box.replaceWith(info);
        status.textContent = error.message;
      }
    };
    box.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    box.addEventListener('focusout', event => { if (!box.contains(event.relatedTarget)) finish(false); });
    info.replaceWith(box);
    name.focus();
    name.select();
  }

  async function refresh() {
    const personal = await api(path);
    render([...builtIn.map(labeled), ...personal.map(item => ({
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
  $('new-template').addEventListener('click', () => {
    const open = $('templates').querySelector('.template-new');
    if (open) return open.querySelector('input').focus();
    const row = document.createElement('article');
    row.className = 'template-row template-new';
    const info = document.createElement('div');
    row.append(info);
    $('templates').prepend(row);
    editLabel(row, info, { name: '', description: '' }, values => {
      row.remove();
      if (values) edit({ html: starterTemplate(), ...values });
    });
  });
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
    checkLayout();
    refreshState();
  }

  for (const field of fields.slice(0, 2)) field.addEventListener('input', refreshState);
  function updateRange(field) {
    const unit = field.dataset.templateTheme === 'textSize' ? '%' : ' px';
    const value = field.value + unit;
    field.closest('label').querySelector('output').value = value;
    field.setAttribute('aria-valuetext', value);
    const span = Number(field.max) - Number(field.min);
    field.style.setProperty('--fill', (span ? (Number(field.value) - Number(field.min)) / span * 100 : 0) + '%');
  }

  for (const field of themeFields) {
    field.addEventListener(field.type === 'radio' ? 'change' : 'input', () => {
      const style = setTemplateTheme(draft.document, { [field.dataset.templateTheme]: field.value });
      if (field.type === 'range') updateRange(field);
      syncSlideChrome(draft.document, draft.slides);
      syncDraft();
      if (field.type === 'radio') {
        board.refreshPreviews();
      } else {
        board.updatePreviews((document, index) => {
          const previous = document.head.querySelector('style[data-slide-craft-theme]');
          if (previous) previous.textContent = style.textContent;
          else document.head.append(style.cloneNode(true));
          refreshChromeFrame(draft.document, draft.slides[index], document);
        });
      }
      checkLayout();
    });
  }

  let layoutFrame;
  function checkLayout() {
    cancelAnimationFrame(layoutFrame);
    const target = draft;
    layoutFrame = requestAnimationFrame(() => {
      if (!target || target !== draft || stage !== 'author') return;
      const results = [];
      board.updatePreviews((document, index) => {
        const slide = document.querySelector('section.slide');
        const card = document.defaultView.frameElement.closest('.slide-card');
        if (!card || !slide) return;
        card.classList.toggle('measure-template', card.hidden);
        try {
          const issues = pageIssues(slide);
          if (issues.length) results.push({ index, text: (index + 1) + '枚目　' + issues.join('・') });
        } finally { card.classList.remove('measure-template'); }
      });
      const signature = JSON.stringify(results);
      if (layoutWarning.dataset.results === signature) return;
      layoutWarning.dataset.results = signature;
      layoutWarning.replaceChildren(...results.map(({ index, text }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.addEventListener('click', () => board.goToPage(index));
        return button;
      }));
    });
  }

  function refreshPlacement(slide) {
    const slots = [...(slide?.querySelectorAll('[data-slide-craft-slot]') ?? [])];
    const parts = [...(slide?.querySelectorAll('[data-slide-craft-part]') ?? [])];
    placement.hidden = slots.length < 2 || !parts.length;
    for (const [select, entries, key] of [[slot, slots, 'slideCraftSlot'], [movablePart, parts, 'slideCraftPart']]) {
      const currentValue = select.value;
      select.replaceChildren(...entries.map((node, index) => new Option(node.dataset[key], index)));
      if (entries[Number(currentValue)]) select.value = currentValue || '0';
    }
  }

  movePart.addEventListener('click', () => {
    const slide = selectedSlide();
    const node = slide?.querySelectorAll('[data-slide-craft-part]')[Number(movablePart.value)];
    const target = slide?.querySelectorAll('[data-slide-craft-slot]')[Number(slot.value)];
    if (!node || !target || node.parentElement === target || node.contains(target)) return;
    board.editCurrentSlide(() => target.append(node));
  });

  function refreshSelection() {
    if (!draft) return;
    const scope = commonScope.value;
    const slide = selectedSlide();
    const values = commonPartValues(draft.document, scope, slide);
    refreshPlacement(slide);
    checkLayout();
    $('template-number-policy').hidden = scope !== 'all' || !values.number.enabled;
    $('template-logo-options').hidden = !values.logo.enabled || !values.logo.asset;
    $('template-bar-options').hidden = values.bar.kind === 'none';
    $('template-footer-text').hidden = !values.footer.enabled;
    form.querySelector('[data-common-group="bar"][data-common-key="size"]').max = values.bar.kind === 'line' ? 8 : 36;
    for (const field of commonFields) {
      const value = values[field.dataset.commonGroup][field.dataset.commonKey];
      if (field.type === 'checkbox') field.checked = value;
      else if (field.value !== String(value)) field.value = value;
      if (field.type === 'range') updateRange(field);
    }
    for (const button of commonReset) {
      button.hidden = !hasCommonOverride(draft.document, scope, slide, button.dataset.commonReset);
      button.title = scope === 'all' ? '初期設定に戻す' : '上位の設定に戻す';
      button.setAttribute('aria-label', button.title);
    }
  }

  function changeCommon(group, values, asset) {
    if (!draft || draft.blocked) return;
    setCommonPart(draft.document, commonScope.value, selectedSlide(), group, values, asset);
    syncSlideChrome(draft.document, draft.slides);
    syncDraft();
    board.updatePreviews((document, index) => refreshChromeFrame(draft.document, draft.slides[index], document));
    refreshSelection();
  }

  commonScope.addEventListener('change', refreshSelection);
  for (const field of commonFields) {
    const continuous = ['range', 'text', 'color'].includes(field.type);
    field.addEventListener(continuous ? 'input' : 'change', () => {
      if (field.type === 'number' && (!field.value || !field.validity.valid)) return;
      const value = field.type === 'checkbox' ? field.checked :
        ['number', 'range'].includes(field.type) ? Number(field.value) : field.value;
      changeCommon(field.dataset.commonGroup, { [field.dataset.commonKey]: value });
    });
  }
  for (const button of commonReset) {
    button.addEventListener('click', () => {
      changeCommon(button.dataset.commonReset, null);
      button.closest('.common-panel').querySelector('input, select').focus();
    });
  }
  logoFile.addEventListener('change', async () => {
    const [file] = logoFile.files;
    logoFile.value = '';
    if (!file) return;
    const target = draft;
    const scope = commonScope.value;
    const slide = selectedSlide();
    try {
      if (!/^image\/(?:png|jpeg|svg\+xml|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) {
        throw new Error('2 MB以下のPNG、JPEG、SVG、WebPを選んでください。');
      }
      const url = await dataUrl(file);
      if (target === draft && scope === commonScope.value && (scope !== 'page' || slide === selectedSlide())) {
        changeCommon('logo', { asset: crypto.randomUUID(), enabled: true }, { url, name: file.name.replace(/\.[^.]+$/, '') });
      }
    } catch (error) {
      if (draft === target) editStatus.textContent = error.message;
    }
  });

  function add(kind, image) {
    board.editCurrentSlide((document, slide) => insertTemplatePart(document, slide, kind, image));
  }
  part.addEventListener('change', () => { $('template-icon-choice').hidden = part.value !== 'icon'; });
  addPart.addEventListener('click', async () => {
    if (part.value === 'image-file') {
      imagePicker.click();
      return;
    }
    if (part.value !== 'icon') {
      add(part.value);
      return;
    }
    const target = draft;
    const slide = selectedSlide();
    const icon = iconChoice.selectedOptions[0];
    try {
      const response = await fetch('/icons/' + encodeURIComponent(icon.value) + '.svg');
      if (!response.ok) throw new Error('アイコンを読み込めませんでした。');
      const image = await dataUrl(await response.blob());
      if (draft === target && slide === selectedSlide()) add('icon', { url: image, name: icon.textContent });
    } catch (error) {
      if (draft === target) editStatus.textContent = error.message;
    }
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
      const { document, slides } = openDocument(body.html);
      pruneCommonPartAssets(document);
      syncSlideChrome(document, slides);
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
    refreshSelection,
    checkLayout,
    submit() { if (!busy && validateForm()) form.requestSubmit(); },
    async load() {
      const response = await fetch('/slide-kit/templates.json');
      if (!response.ok) throw new Error('テンプレートを読み込めませんでした。');
      builtIn = await response.json();
      try { labels = await api('/api/template-labels'); }
      catch { labels = {}; }
      render(builtIn.map(labeled));
      try { await refresh(); }
      catch (error) { status.textContent = error.message; }
    },
  };
}
