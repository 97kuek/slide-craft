import { icon } from './board.js';
import { openDocument, rememberPageLayout, repeatableSlide, serialize } from './document.js';
import { createResources } from './resources.js';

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
    .slide { box-sizing: border-box; width: 1280px; height: 720px; padding: 64px; }
    .ttl { font-size: 42px; font-weight: bold; }
    .lead { margin-top: 16px; font-size: 24px; }
    .body { margin-top: 32px; }
  </style>
</head>
<body>
  <main class="deck">
    <section class="slide">
      <div class="ttl">タイトル</div>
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

export function setupTemplates({ api, onTemplates, openDeck, onOpen }) {
  const dialog = $('template-settings');
  const close = $('close-template-settings');
  const form = $('template-form');
  const library = $('template-library');
  const status = $('template-status');
  const assetPicker = $('template-assets');
  const assetName = $('template-assets-name');
  const fields = [$('template-name'), $('template-description'), $('template-html')];
  const controls = [...form.querySelectorAll('button'), close, $('new-template'), $('template-file'), assetPicker];
  const read = () => Object.fromEntries(fields.map(field => [field.id.slice('template-'.length), field.value]));
  let builtIn = [];
  let current = null;
  let baseline = null;
  let busy = false;
  let sourceName = '';
  let sourceFiles = [];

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
    }
  }

  function edit(record, importedName = '') {
    current = record.id ? record : null;
    sourceName = importedName;
    sourceFiles = [];
    assetName.textContent = '';
    form.hidden = false;
    library.hidden = true;
    $('template-form-title').textContent = current ? 'テンプレートを編集' : 'テンプレートを作成';
    $('delete-template').hidden = !current;
    fields.forEach(field => { field.value = record[field.id.slice('template-'.length)] ?? ''; });
    baseline = importedName ? { name: '', description: '', html: '' } : read();
    fields[0].focus();
  }

  function showList() {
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
  });

  async function bundleTemplate(html) {
    const resources = createResources(builtIn);
    resources.addFiles(sourceFiles, { stripFolder: true });
    const sources = sourceName ? sourceFiles.filter(file => file.name === sourceName) :
      sourceFiles.filter(file => /\.html?$/i.test(file.name));
    const nested = sources.length === 1 ? sources[0].webkitRelativePath : '';
    const source = nested ? '/' + nested.slice(nested.indexOf('/') + 1) : '/' + (sourceName || 'template.html');
    const { document } = openDocument(html);
    return serialize(await resources.bundle(document, source, { keepTheme: true, strict: true }));
  }

  $('cancel-template').addEventListener('click', () => {
    if (canLeave()) {
      showList();
      $('new-template').focus();
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const body = read();
      if (!current || current.html !== body.html || sourceFiles.length) body.html = await bundleTemplate(body.html);
      await api(current ? path + '/' + current.id : path, current ? 'PUT' : 'POST', { ...body, revision: current?.revision });
      showList();
      await refresh();
      status.textContent = 'テンプレートを保存しました。';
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
