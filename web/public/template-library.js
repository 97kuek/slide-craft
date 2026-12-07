import { icon } from './board.js';
import { openDocument, previewFrame, rememberPageLayout, repeatableSlide, serialize } from './document.js';
import { createResources, dataUrl } from './resources.js';
import { insertTemplatePart } from './template-components.js';
import { readTemplateTheme, setTemplateTheme } from './template-theme.js';

const $ = id => document.getElementById(id);
const path = '/api/templates';
const limit = 12 * 1024 * 1024;
const starterHtml = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <title>新しい資料</title>
  <style>
    body { margin: 0; }
    .slide { box-sizing: border-box; width: 1280px; height: 720px; padding: 64px; background: #fff; color: #211d33; font: 20px system-ui, sans-serif; }
    .ttl, .big, .st { font-size: 42px; font-weight: bold; }
    .lead { margin-top: 16px; font-size: 24px; }
    .body { margin-top: 32px; }
  </style>
</head>
<body>
  <main class="deck">
    <section class="slide">
      <div class="ttl"></div>
      <div class="lead"></div>
      <div class="body"><div class="sb-ph"></div></div>
    </section>
  </main>
</body>
</html>
`;

async function textFrom(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('テンプレートを開けませんでした。');
  return response.text();
}

export function setupTemplates({ api, onTemplates, openDeck, onOpen, openCliGuide }) {
  const dialog = $('template-settings');
  const close = $('close-template-settings');
  const form = $('template-form');
  const library = $('template-library');
  const status = $('template-status');
  const assetPicker = $('template-assets');
  const assetName = $('template-assets-name');
  const code = $('template-html');
  const editor = $('template-editor');
  const preview = $('template-preview');
  const previewStatus = $('template-preview-status');
  const previewViewport = $('template-preview-viewport');
  const previousPage = $('template-prev');
  const nextPage = $('template-next');
  const part = $('template-part');
  const imagePicker = $('template-image');
  const addPart = $('add-template-part');
  const cli = $('template-cli');
  const cliRefresh = $('template-cli-refresh');
  const themeFields = [...form.querySelectorAll('[data-template-theme]')];
  const fields = [$('template-name'), $('template-description'), code];
  const controls = [...form.querySelectorAll('button'), close, $('new-template'), $('template-file'),
    assetPicker, part, imagePicker, ...themeFields];
  const read = () => Object.fromEntries(fields.map(field => [field.id.slice('template-'.length), field.value]));
  let builtIn = [];
  let current = null;
  let baseline = null;
  let busy = false;
  let stage;
  let sourceName = '';
  let sourceFiles = [];
  let activePage = 0;
  let slideCount = 0;
  let previewRequest = 0;
  let previewTimer;

  new ResizeObserver(([{ contentRect }]) => {
    previewViewport.style.setProperty('--template-scale', (contentRect.width / 1280).toString());
  }).observe(previewViewport);

  function setPageControls() {
    previousPage.disabled = busy || activePage === 0;
    nextPage.disabled = busy || activePage >= slideCount - 1;
    $('template-page-count').value = slideCount ? (activePage + 1) + ' / ' + slideCount : '';
    addPart.disabled = part.disabled = busy || !slideCount;
    for (const field of themeFields) field.disabled = busy || !slideCount;
  }

  function setStage(next) {
    stage = next;
    const author = stage === 'author';
    editor.hidden = !author;
    code.disabled = !author;
    dialog.toggleAttribute('data-template-author', author);
    $('template-asset-controls').hidden = stage === 'details';
    cli.hidden = !author;
    cliRefresh.hidden = !author || !current?.sourceFile;
    $('save-template-label').textContent = stage === 'details' ? 'プレビューを開く' : 'テンプレートを保存';
    if (author) schedulePreview();
    else {
      clearTimeout(previewTimer);
      previewRequest++;
      preview.removeAttribute('srcdoc');
    }
  }

  function isDirty() {
    if (form.hidden || !baseline) return false;
    const values = read();
    return sourceFiles.length > 0 || Object.keys(baseline).some(key => values[key] !== baseline[key]);
  }

  function canLeave() {
    return !busy && (!isDirty() || window.confirm('保存していないテンプレートの変更を破棄しますか？'));
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    fields.forEach(field => { field.readOnly = true; });
    status.textContent = '';
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
      fields.forEach(field => { field.readOnly = false; });
      setPageControls();
    }
  }

  function edit(record, importedName = '') {
    current = record.id ? record : null;
    sourceName = importedName;
    activePage = slideCount = 0;
    previewStatus.textContent = '';
    sourceFiles = [];
    assetName.textContent = '';
    form.hidden = false;
    library.hidden = true;
    $('template-form-title').textContent = current ? 'テンプレートを編集' : 'テンプレートを作成';
    $('delete-template').hidden = !current;
    fields.forEach(field => { field.value = record[field.id.slice('template-'.length)] ?? ''; });
    baseline = importedName ? { name: '', description: '', html: '' } : read();
    setStage(current ? 'author' : importedName ? 'register' : 'details');
    fields[0].focus();
  }

  function showList() {
    setStage('list');
    form.hidden = true;
    library.hidden = false;
    status.textContent = '';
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
        if (!dialog.open) return;
        if (!example) {
          const { document, slides } = openDocument(html);
          rememberPageLayout(document, repeatableSlide(slides));
          html = serialize(document);
        }
        openDeck(html, (example ? 'サンプル' : '新しい資料') + '.html', { source });
        dialog.close();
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

  $('open-template-settings').addEventListener('click', () => {
    onOpen();
    showList();
    dialog.showModal();
  });
  close.addEventListener('click', () => { if (canLeave()) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (!canLeave()) event.preventDefault(); });
  dialog.addEventListener('close', () => { clearTimeout(previewTimer); previewRequest++; });
  window.addEventListener('beforeunload', event => {
    if (!dialog.open || !isDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  $('new-template').addEventListener('click', () => edit({ html: starterHtml }));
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
    status.textContent = '';
    schedulePreview();
  });

  function bundleTemplate(document, options) {
    const resources = createResources(builtIn);
    resources.addFiles(sourceFiles, { stripFolder: true });
    const sources = sourceName ? sourceFiles.filter(file => file.name === sourceName) :
      sourceFiles.filter(file => /\.html?$/i.test(file.name));
    const nested = sources.length === 1 ? sources[0].webkitRelativePath : '';
    const source = nested ? '/' + nested.slice(nested.indexOf('/') + 1) : '/' + (sourceName || 'template.html');
    return resources.bundle(document, source, options);
  }

  function schedulePreview(delay = 0) {
    if (!dialog.open || stage !== 'author') return;
    clearTimeout(previewTimer);
    const request = ++previewRequest;
    previewTimer = setTimeout(async () => {
      try {
        const { document, slides } = openDocument(code.value);
        if (!slides.length) throw new Error('プレビューに表示するページを追加してください。');
        const output = await bundleTemplate(document, { temporary: true, preview: true });
        if (request !== previewRequest) return;
        slideCount = slides.length;
        activePage = Math.max(0, Math.min(activePage, slideCount - 1));
        preview.srcdoc = previewFrame(output, activePage, { editing: false });
        previewStatus.textContent = '';
        const values = readTemplateTheme(document);
        for (const field of themeFields) field.value = values[field.dataset.templateTheme];
      } catch (error) {
        if (request !== previewRequest) return;
        slideCount = 0;
        previewStatus.textContent = error.message;
      }
      setPageControls();
    }, delay);
  }

  code.addEventListener('input', () => schedulePreview(180));
  previousPage.addEventListener('click', () => { activePage--; setPageControls(); schedulePreview(); });
  nextPage.addEventListener('click', () => { activePage++; setPageControls(); schedulePreview(); });
  for (const field of themeFields) {
    field.addEventListener('change', () => {
      try {
        code.value = setTemplateTheme(code.value, { [field.dataset.templateTheme]: field.value });
        schedulePreview();
      } catch (error) { previewStatus.textContent = error.message; }
    });
  }

  function add(kind, image) {
    try {
      const inserted = insertTemplatePart(code.value, activePage, kind, image);
      if (!inserted) return;
      code.value = inserted.html;
      activePage = inserted.index;
      schedulePreview();
    } catch (error) { previewStatus.textContent = error.message; }
  }
  addPart.addEventListener('click', () => {
    if (part.value === 'image-file') imagePicker.click();
    else add(part.value);
  });
  imagePicker.addEventListener('change', () => {
    const [file] = imagePicker.files;
    imagePicker.value = '';
    if (!file) return;
    run(async () => {
      if (!/^image\/(?:png|jpeg|gif|webp|svg\+xml|avif)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
        throw new Error('8 MB以下のPNG、JPEG、GIF、WebP、SVG、AVIFを選んでください。');
      }
      add('image', { url: await dataUrl(file), name: file.name.replace(/\.[^.]+$/, '') });
    });
  });

  $('cancel-template').addEventListener('click', () => {
    if (canLeave()) {
      showList();
      $('new-template').focus();
    }
  });
  async function saveTemplate() {
    const body = read();
    if (!current || current.html !== body.html || sourceFiles.length) {
      const { document } = openDocument(body.html);
      body.html = serialize(await bundleTemplate(document, { keepTheme: true, strict: true }));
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
    $('template-form-title').textContent = 'テンプレートを編集';
    cliRefresh.hidden = stage !== 'author';
    await refresh();
    return saved;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (stage === 'details') {
      setStage('author');
      code.focus();
      return;
    }
    run(async () => {
      await saveTemplate();
      showList();
      status.textContent = 'テンプレートを保存しました。';
    });
  });
  cli.addEventListener('click', () => {
    if (!form.reportValidity()) return;
    run(async () => {
      const saved = current?.sourceFile && !isDirty() ? current : await saveTemplate();
      openCliGuide(saved.path);
    });
  });
  cliRefresh.addEventListener('click', () => {
    if (!current || !canLeave()) return;
    run(async () => {
      edit(await api(path + '/' + current.id));
      status.textContent = 'CLIの変更を読み込みました。';
    });
  });
  $('delete-template').addEventListener('click', () => {
    if (!current || !window.confirm(current.name + ' を削除しますか？')) return;
    run(async () => {
      await api(path + '/' + current.id, 'DELETE');
      showList();
      await refresh();
      status.textContent = 'テンプレートを削除しました。';
    });
  });

  return {
    close: () => dialog.close(),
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
